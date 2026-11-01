import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { doc } from 'firebase/firestore';
import { db } from '../firebase/config';
import { BannerSettings, Product, PromotionalBanner } from '../types';
import { subscribeToBannerSettings, getCachedBannerSettings } from '../services/bannerService';
import { guardedGetDoc } from '../services/firestoreReadGuard';
import { guardedSetDoc, guardedDeleteDoc } from '../services/firestoreWriteGuard';
import { triggerHaptic } from '../utils/haptics';

export interface HeroMediaMeta {
  mediaType: 'video' | 'photo';
  mimeType: string;
  fileSize: number;
  durationSeconds?: number;
  chunkCount?: number;
  posterDataUrl?: string;
  targetType: 'product' | 'category' | 'none';
  targetProductId?: string;
  targetCategory?: string;
  audioEnabled?: boolean;
}

export interface ParsedHeroMediaItem {
  id: string;
  title: string;
  mediaUrl: string;
  mediaType: 'video' | 'photo';
  mimeType: string;
  fileSize: number;
  durationSeconds?: number;
  chunkCount?: number;
  posterDataUrl?: string;
  targetType: 'product' | 'category' | 'none';
  targetProductId?: string;
  targetCategory?: string;
  isActive: boolean;
  order: number;
  createdAt?: string;
}

export interface HeroServerState {
  isEnabled: boolean;
  audioEnabled: boolean;
  items: ParsedHeroMediaItem[];
  updatedAt?: string;
}

export const HERO_BADGE_MARKER = 'HERO_MEDIA_V1';
export const HERO_FIRESTORE_DOC_ID = 'hero_section_v2';
const HERO_LOCAL_CACHE_KEY = 'swadeep_hero_section_v2_cache';
const HERO_IDB_NAME = 'swadeep_hero_raw_media_db';
const HERO_IDB_STORE = 'raw_blobs';

// Firestore document size limit is 1MB; 720KB base64 chunks maximize speed while staying safely under 1MB
const FIRESTORE_CHUNK_SIZE = 720 * 1024;
// Initial byte-range size (320KB) to warm up video MOOV atom & initial keyframes on low-bandwidth mobile devices
const INITIAL_VIDEO_RANGE_BYTES = 320 * 1024;
// Subsequent progressive byte-range slice size (768KB) for background streaming
const PROGRESSIVE_RANGE_SLICE_BYTES = 768 * 1024;

/**
 * Recursively strips all `undefined` values from an object/array so Firestore setDoc
 * NEVER throws "Unsupported field value: undefined".
 */
export function sanitizeForFirestore<T>(val: T): T {
  if (val === undefined) return null as any;
  if (val === null) return null as any;
  if (Array.isArray(val)) {
    return val
      .map((item) => sanitizeForFirestore(item))
      .filter((item) => item !== undefined && item !== null) as any;
  }
  if (typeof val === 'object' && !(val instanceof Date)) {
    const cleaned: Record<string, any> = {};
    for (const [key, v] of Object.entries(val as Record<string, any>)) {
      if (v !== undefined) {
        cleaned[key] = sanitizeForFirestore(v);
      }
    }
    return cleaned as T;
  }
  return val;
}

function openHeroMediaIDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(HERO_IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const dbInstance = req.result;
      if (!dbInstance.objectStoreNames.contains(HERO_IDB_STORE)) {
        dbInstance.createObjectStore(HERO_IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveRawHeroBlobToIDB(id: string, blob: Blob): Promise<void> {
  try {
    const dbInstance = await openHeroMediaIDB();
    await new Promise<void>((resolve, reject) => {
      const tx = dbInstance.transaction(HERO_IDB_STORE, 'readwrite');
      tx.objectStore(HERO_IDB_STORE).put(blob, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    dbInstance.close();
  } catch (err) {
    console.warn('Could not cache raw hero media in IndexedDB:', err);
  }
}

export async function getRawHeroBlobFromIDB(id: string): Promise<Blob | null> {
  try {
    const dbInstance = await openHeroMediaIDB();
    const blob = await new Promise<Blob | null>((resolve, reject) => {
      const tx = dbInstance.transaction(HERO_IDB_STORE, 'readonly');
      const req = tx.objectStore(HERO_IDB_STORE).get(id);
      req.onsuccess = () => resolve((req.result as Blob) || null);
      req.onerror = () => reject(req.error);
    });
    dbInstance.close();
    return blob;
  } catch {
    return null;
  }
}

export async function deleteRawHeroBlobFromIDB(id: string): Promise<void> {
  try {
    const dbInstance = await openHeroMediaIDB();
    await new Promise<void>((resolve, reject) => {
      const tx = dbInstance.transaction(HERO_IDB_STORE, 'readwrite');
      tx.objectStore(HERO_IDB_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    dbInstance.close();
  } catch {}
}

/**
 * Converts a base64 Data URL string back into a binary Blob with zero quality loss
 */
export function dataUrlToMediaBlob(dataUrl: string, fallbackMime = 'application/octet-stream'): Blob {
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return new Blob([], { type: fallbackMime });
    const header = dataUrl.slice(0, commaIdx);
    const base64 = dataUrl.slice(commaIdx + 1);
    const mimeMatch = header.match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : fallbackMime;
    const bstr = atob(base64);
    let n = bstr.length;
    const u8arr = new Uint8Array(n);
    while (n--) {
      u8arr[n] = bstr.charCodeAt(n);
    }
    return new Blob([u8arr], { type: mime });
  } catch {
    return new Blob([], { type: fallbackMime });
  }
}

/**
 * High-Speed Parallel Firestore Chunk Uploader:
 * Splits an uncompressed Data URL (original lossless photo or video) into 720KB chunks
 * and uploads them concurrently in parallel waves (`Promise.all`) for maximum upload speed.
 */
export async function saveMediaChunksToFirestore(
  mediaId: string,
  dataUrl: string,
  mimeType: string,
  onProgress?: (completedChunks: number, totalChunks: number) => void
): Promise<number> {
  if (!dataUrl || typeof dataUrl !== 'string') return 0;
  const totalLength = dataUrl.length;
  const chunkCount = Math.ceil(totalLength / FIRESTORE_CHUNK_SIZE);

  // Allow up to 24 chunks (~17MB base64 / ~12.5MB raw video/photo)
  if (chunkCount > 24) {
    console.warn('Media exceeds Firestore chunk cap, relying on direct server stream.');
    return 0;
  }

  let completed = 0;
  const CONCURRENCY = 8;
  for (let start = 0; start < chunkCount; start += CONCURRENCY) {
    const end = Math.min(chunkCount, start + CONCURRENCY);
    const wavePromises: Promise<void>[] = [];

    for (let i = start; i < end; i++) {
      const slice = dataUrl.slice(i * FIRESTORE_CHUNK_SIZE, (i + 1) * FIRESTORE_CHUNK_SIZE);
      const chunkDocRef = doc(db, 'settings', `hero_blob_${mediaId}_${i}`);
      wavePromises.push(
        guardedSetDoc(
          chunkDocRef,
          {
            mediaId,
            chunkIndex: i,
            chunkCount,
            mimeType: mimeType || 'application/octet-stream',
            data: slice,
            updatedAt: new Date().toISOString(),
          },
          { merge: true },
          `HeroChunkWrite_${mediaId}_${i}`
        ).then(() => {
          completed++;
          onProgress?.(completed, chunkCount);
        })
      );
    }

    await Promise.all(wavePromises);
  }

  return chunkCount;
}

/**
 * High-Speed Parallel Firestore Chunk Loader + Self-Healing Server Byte-Range Seeder:
 * Fetches all chunks simultaneously in parallel (`Promise.all`), reconstructs the exact
 * original uncompressed binary Blob, caches it in IndexedDB, and seeds `/api/upload-hero-media`
 * in the background so the container can serve native HTTP 206 byte-range streams.
 */
export async function loadMediaFromFirestoreChunks(
  mediaId: string,
  chunkCount: number,
  mimeType: string,
  fileName?: string
): Promise<Blob | null> {
  if (!mediaId || !chunkCount || chunkCount <= 0) return null;

  // 1. Check local IndexedDB cache first (0ms after first load)
  const cachedBlob = await getRawHeroBlobFromIDB(mediaId);
  if (cachedBlob && cachedBlob.size > 0) {
    return cachedBlob;
  }

  // 2. Fetch all chunks in parallel from Firestore `settings/hero_blob_{mediaId}_*`
  try {
    const chunkPromises = Array.from({ length: chunkCount }, (_, i) => {
      const chunkRef = doc(db, 'settings', `hero_blob_${mediaId}_${i}`);
      return guardedGetDoc(chunkRef, `HeroChunkRead_${mediaId}_${i}`);
    });

    const snapshots = await Promise.all(chunkPromises);
    const parts: string[] = new Array(chunkCount);

    for (let i = 0; i < snapshots.length; i++) {
      const snap = snapshots[i];
      if (!snap.exists()) {
        return null;
      }
      parts[i] = String(snap.data()?.data || '');
    }

    const fullDataUrl = parts.join('');
    if (!fullDataUrl.startsWith('data:')) {
      return null;
    }

    const blob = dataUrlToMediaBlob(fullDataUrl, mimeType);
    if (blob.size > 0) {
      await saveRawHeroBlobToIDB(mediaId, blob);

      // Self-heal current server container in the background so future HTTP 206 byte-range requests succeed immediately
      const safeTitle = fileName || `${mediaId}.${mimeType.includes('video') ? 'mp4' : 'png'}`;
      fetch(
        `/api/upload-hero-media?fileName=${encodeURIComponent(safeTitle)}&mediaId=${encodeURIComponent(mediaId)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': mimeType || 'application/octet-stream' },
          body: blob,
        }
      ).catch(() => {});

      return blob;
    }
  } catch (err) {
    console.warn('Error loading hero media chunks from Firestore:', err);
  }
  return null;
}

/**
 * Client-Side Byte-Range Streamer & Progressive Cache Hydrator:
 * 1. Sends an initial HTTP `Range: bytes=0-327679` (320KB) request to `/hero-media/...`
 *    to verify availability and warm up the initial MOOV atom / keyframes for instant playback.
 * 2. If the server supports HTTP 206 Partial Content, immediately lets `<video>` stream natively
 *    from `/hero-media/...` while progressively fetching remaining byte-range slices in the background
 *    to populate IndexedDB for zero-latency future loops.
 */
const activeRangeHydrations = new Set<string>();

export async function probeAndStreamServerByteRanges(
  item: ParsedHeroMediaItem,
  onFullBlobHydrated?: (blobUrl: string) => void
): Promise<boolean> {
  const url = item.mediaUrl;
  if (!url || !url.startsWith('/hero-media/')) {
    return false;
  }

  try {
    // Request only the initial 320KB byte range so mobile browsers start video playback immediately
    const initialEnd = INITIAL_VIDEO_RANGE_BYTES - 1;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Range: `bytes=0-${initialEnd}`,
      },
    });

    if (!res.ok && res.status !== 206) {
      return false;
    }

    // If server returned full 200 OK (file <= 320KB), cache it directly in IDB
    if (res.status === 200) {
      const fullBlob = await res.blob();
      if (fullBlob.size > 0) {
        await saveRawHeroBlobToIDB(item.id, fullBlob);
        if (onFullBlobHydrated) {
          onFullBlobHydrated(URL.createObjectURL(fullBlob));
        }
      }
      return true;
    }

    // Server returned 206 Partial Content! Parse total size from Content-Range: bytes 0-327679/totalSize
    const contentRange = res.headers.get('Content-Range') || '';
    const totalMatch = contentRange.match(/\/(\d+)$/);
    const totalSize = totalMatch ? parseInt(totalMatch[1], 10) : 0;
    const firstChunkBuffer = await res.arrayBuffer();

    if (totalSize > 0 && firstChunkBuffer.byteLength >= totalSize) {
      // Entire file fit in the first byte-range slice!
      const completeBlob = new Blob([firstChunkBuffer], {
        type: item.mimeType || 'video/mp4',
      });
      await saveRawHeroBlobToIDB(item.id, completeBlob);
      if (onFullBlobHydrated) {
        onFullBlobHydrated(URL.createObjectURL(completeBlob));
      }
      return true;
    }

    // Progressively fetch remaining byte-ranges in the background without blocking instant playback
    if (totalSize > firstChunkBuffer.byteLength && !activeRangeHydrations.has(item.id)) {
      activeRangeHydrations.add(item.id);
      (async () => {
        try {
          const buffers: ArrayBuffer[] = [firstChunkBuffer];
          let offset = firstChunkBuffer.byteLength;

          while (offset < totalSize) {
            const sliceEnd = Math.min(
              totalSize - 1,
              offset + PROGRESSIVE_RANGE_SLICE_BYTES - 1
            );
            const sliceRes = await fetch(url, {
              method: 'GET',
              headers: {
                Range: `bytes=${offset}-${sliceEnd}`,
              },
            });

            if (sliceRes.status !== 206 && !sliceRes.ok) {
              break;
            }
            const buf = await sliceRes.arrayBuffer();
            if (buf.byteLength === 0) break;
            buffers.push(buf);
            offset += buf.byteLength;
          }

          if (offset >= totalSize) {
            const assembledBlob = new Blob(buffers, {
              type: item.mimeType || (item.mediaType === 'video' ? 'video/mp4' : 'image/png'),
            });
            await saveRawHeroBlobToIDB(item.id, assembledBlob);
          }
        } catch {
          // Background hydration is best-effort; native HTTP 206 video element streaming continues uninterrupted
        } finally {
          activeRangeHydrations.delete(item.id);
        }
      })();
    }

    return true;
  } catch {
    return false;
  }
}

/**
 * Deletes ALL chunk documents from Cloud Firestore in parallel when a hero item is deleted,
 * permanently freeing cloud storage space.
 */
export async function deleteMediaChunksFromFirestore(
  mediaId: string,
  chunkCount?: number
): Promise<void> {
  if (!mediaId) return;
  const maxChunks = chunkCount && chunkCount > 0 ? chunkCount : 8;
  const deletePromises = Array.from({ length: maxChunks }, (_, i) => {
    const chunkRef = doc(db, 'settings', `hero_blob_${mediaId}_${i}`);
    return guardedDeleteDoc(chunkRef, `HeroChunkDelete_${mediaId}_${i}`).catch(() => {});
  });
  await Promise.all(deletePromises);
}

export function getCachedHeroServerState(): HeroServerState | null {
  try {
    const raw = localStorage.getItem(HERO_LOCAL_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.items)) {
        return {
          isEnabled: parsed.isEnabled !== false,
          audioEnabled: parsed.audioEnabled === true,
          items: parsed.items.filter(
            (i: any) => i && i.id !== 'hero-media-initial-welcome'
          ),
          updatedAt: parsed.updatedAt,
        };
      }
    }
  } catch {}
  return null;
}

export function setCachedHeroServerState(state: HeroServerState): void {
  try {
    localStorage.setItem(HERO_LOCAL_CACHE_KEY, JSON.stringify(state));
  } catch {}
}

/**
 * Reads the authoritative Hero Section state directly from Firebase Firestore
 * (`settings/hero_section_v2`), ensuring 100% cross-device sync across phones & laptops.
 */
export async function fetchHeroStateFromFirestore(): Promise<HeroServerState | null> {
  try {
    const heroDocRef = doc(db, 'settings', HERO_FIRESTORE_DOC_ID);
    const snap = await guardedGetDoc(heroDocRef, 'HeroSection.fetchFromFirestore');
    if (snap.exists()) {
      const data = snap.data();
      if (data && typeof data === 'object' && Array.isArray(data.items)) {
        const cleanItems: ParsedHeroMediaItem[] = data.items
          .filter((item: any) => item && item.id !== 'hero-media-initial-welcome')
          .map((item: any, idx: number) => ({
            id: String(item.id || `hero-${idx}`),
            title: String(item.title || 'Hero Media'),
            mediaUrl: String(item.mediaUrl || ''),
            mediaType: item.mediaType === 'video' ? 'video' : 'photo',
            mimeType: String(
              item.mimeType || (item.mediaType === 'video' ? 'video/mp4' : 'image/png')
            ),
            fileSize: Number(item.fileSize) || 0,
            durationSeconds: item.durationSeconds ? Number(item.durationSeconds) : undefined,
            chunkCount: item.chunkCount ? Number(item.chunkCount) : undefined,
            posterDataUrl: item.posterDataUrl ? String(item.posterDataUrl) : undefined,
            targetType:
              item.targetType === 'product' || item.targetType === 'category'
                ? item.targetType
                : 'none',
            targetProductId: item.targetProductId ? String(item.targetProductId) : '',
            targetCategory: item.targetCategory ? String(item.targetCategory) : '',
            isActive: item.isActive !== false,
            order: Number(item.order) || idx + 1,
            createdAt: item.createdAt || new Date().toISOString(),
          }));

        const loaded: HeroServerState = {
          isEnabled: data.isEnabled !== false,
          audioEnabled: data.audioEnabled === true,
          items: cleanItems,
          updatedAt: data.updatedAt || new Date().toISOString(),
        };
        setCachedHeroServerState(loaded);
        return loaded;
      }
    }
  } catch (err) {
    console.warn('Firestore hero_section_v2 read note:', err);
  }
  return null;
}

export function isHeroAudioEnabledFromSettings(settings: BannerSettings): boolean {
  if (!settings) return false;
  const heroBanners = (settings.banners || []).filter((b) => b && b.badge === HERO_BADGE_MARKER);
  if (heroBanners.length > 0) {
    if (heroBanners[0].couponCode === 'AUDIO_ON') return true;
    if (heroBanners[0].couponCode === 'AUDIO_MUTED') return false;
  }
  if (Number(settings.autoSlideIntervalSeconds) === 6) {
    return true;
  }
  return false;
}

/**
 * Parses Hero Media items from BannerSettings.
 * STRICT ZERO MOCK RULE: If no custom items uploaded by admin, returns empty array [].
 */
export function parseHeroMediaItems(settings: BannerSettings): ParsedHeroMediaItem[] {
  if (!settings || !Array.isArray(settings.banners)) return [];
  const heroBanners = settings.banners.filter(
    (b) => b && b.badge === HERO_BADGE_MARKER && b.id !== 'hero-media-initial-welcome'
  );

  if (heroBanners.length === 0) {
    return [];
  }

  return heroBanners
    .sort((a, b) => (a.order || 0) - (b.order || 0))
    .map((b) => {
      let meta: HeroMediaMeta = {
        mediaType: 'photo',
        mimeType: 'image/png',
        fileSize: 0,
        targetType: b.targetProductId ? 'product' : b.targetCategory ? 'category' : 'none',
        targetProductId: b.targetProductId || '',
        targetCategory: b.targetCategory || '',
      };
      try {
        if (b.description && b.description.startsWith('{')) {
          const parsed = JSON.parse(b.description);
          meta = { ...meta, ...parsed };
        }
      } catch {}

      const targetType: 'product' | 'category' | 'none' =
        meta.targetType === 'product' || meta.targetType === 'category'
          ? meta.targetType
          : 'none';
      const targetProductId =
        targetType === 'product' ? String(meta.targetProductId || b.targetProductId || '') : '';
      const targetCategory =
        targetType === 'category' ? String(meta.targetCategory || b.targetCategory || '') : '';

      return {
        id: b.id,
        title: b.title || 'Hero Media',
        mediaUrl: b.imageUrl || '',
        mediaType: meta.mediaType === 'video' ? 'video' : 'photo',
        mimeType: meta.mimeType || (meta.mediaType === 'video' ? 'video/mp4' : 'image/png'),
        fileSize: Number(meta.fileSize) || 0,
        durationSeconds: meta.durationSeconds ? Number(meta.durationSeconds) : undefined,
        chunkCount: meta.chunkCount ? Number(meta.chunkCount) : undefined,
        posterDataUrl: meta.posterDataUrl ? String(meta.posterDataUrl) : undefined,
        targetType,
        targetProductId: targetProductId || undefined,
        targetCategory: targetCategory || undefined,
        isActive: b.isActive !== false,
        order: b.order || 1,
        createdAt: b.createdAt,
      };
    });
}

/**
 * Serializes a Hero Media item into a PromotionalBanner with ZERO `undefined` properties
 * so Firestore setDoc never fails!
 */
export function serializeHeroMediaItemToBanner(
  item: ParsedHeroMediaItem,
  audioEnabled: boolean
): PromotionalBanner {
  const cleanTargetType: 'product' | 'category' | 'none' =
    item.targetType === 'product' || item.targetType === 'category' ? item.targetType : 'none';

  const meta: Record<string, any> = {
    mediaType: item.mediaType,
    mimeType: item.mimeType || (item.mediaType === 'video' ? 'video/mp4' : 'image/png'),
    fileSize: item.fileSize || 0,
    targetType: cleanTargetType,
    targetProductId: cleanTargetType === 'product' ? item.targetProductId || '' : '',
    targetCategory: cleanTargetType === 'category' ? item.targetCategory || '' : '',
    audioEnabled: Boolean(audioEnabled),
  };

  if (typeof item.durationSeconds === 'number') {
    meta.durationSeconds = item.durationSeconds;
  }
  if (typeof item.chunkCount === 'number' && item.chunkCount > 0) {
    meta.chunkCount = item.chunkCount;
  }
  if (typeof item.posterDataUrl === 'string' && item.posterDataUrl) {
    meta.posterDataUrl = item.posterDataUrl;
  }

  const banner: PromotionalBanner = {
    id: item.id,
    badge: HERO_BADGE_MARKER,
    title: item.title || 'Hero Media',
    description: JSON.stringify(meta),
    couponCode: audioEnabled ? 'AUDIO_ON' : 'AUDIO_MUTED',
    targetProductId: cleanTargetType === 'product' ? item.targetProductId || '' : '',
    targetCategory: cleanTargetType === 'category' ? item.targetCategory || '' : '',
    imageUrl: item.mediaUrl || '',
    isActive: item.isActive !== false,
    order: item.order || 1,
    createdAt: item.createdAt || new Date().toISOString(),
  };

  return sanitizeForFirestore(banner);
}

interface StorefrontHeroSectionProps {
  products: Product[];
  onSelectProduct: (product: Product) => void;
  onSelectCategory: (category: string) => void;
}

export const StorefrontHeroSection: React.FC<StorefrontHeroSectionProps> = React.memo(({
  products,
  onSelectProduct,
  onSelectCategory,
}) => {
  const [serverHeroState, setServerHeroState] = useState<HeroServerState>(() => {
    const cachedHero = getCachedHeroServerState();
    if (cachedHero && cachedHero.items.length > 0) {
      return cachedHero;
    }
    const cachedSettings = getCachedBannerSettings();
    const parsedItems = parseHeroMediaItems(cachedSettings);
    return {
      isEnabled: cachedSettings.isEnabled !== false,
      audioEnabled: isHeroAudioEnabledFromSettings(cachedSettings),
      items: parsedItems,
    };
  });

  const [currentIndex, setCurrentIndex] = useState(0);
  const [resolvedUrls, setResolvedUrls] = useState<Record<string, string>>({});
  const [isInViewport, setIsInViewport] = useState(true);
  const [isCurrentMediaReady, setIsCurrentMediaReady] = useState(false);

  const sectionRef = useRef<HTMLElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const slideTimerRef = useRef<number | null>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());

  const registerObjectUrl = useCallback((id: string, objUrl: string) => {
    objectUrlsRef.current.add(objUrl);
    setResolvedUrls((prev) => {
      if (prev[id] === objUrl) return prev;
      return { ...prev, [id]: objUrl };
    });
  }, []);

  // Cleanup all created object URLs on unmount
  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      urls.forEach((u) => {
        try {
          URL.revokeObjectURL(u);
        } catch {}
      });
      urls.clear();
    };
  }, []);

  // Viewport IntersectionObserver for lazy playback pause/resume when scrolled off-screen
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setIsInViewport(entry.isIntersecting);
        }
      },
      { rootMargin: '250px 0px', threshold: 0.01 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let isCancelled = false;

    const syncFromAllSources = async () => {
      // 1. Authoritative Multi-Device Source: Firebase Firestore
      const firestoreState = await fetchHeroStateFromFirestore();
      if (!isCancelled && firestoreState) {
        setServerHeroState(firestoreState);
        if (firestoreState.items.length > 0) {
          fetch('/api/hero-media', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(firestoreState),
          }).catch(() => {});
          return;
        }
      }

      // 2. Secondary Source: Local container /api/hero-media
      try {
        const res = await fetch('/api/hero-media');
        if (res.ok) {
          const data = await res.json();
          if (!isCancelled && data && typeof data === 'object') {
            const cleanItems = (Array.isArray(data.items) ? data.items : []).filter(
              (item: any) => item && item.id !== 'hero-media-initial-welcome'
            );
            if (cleanItems.length > 0 || !firestoreState) {
              const nextState: HeroServerState = {
                isEnabled: data.isEnabled !== false,
                audioEnabled: data.audioEnabled === true,
                items: cleanItems,
                updatedAt: data.updatedAt,
              };
              setServerHeroState(nextState);
              setCachedHeroServerState(nextState);
            }
          }
        }
      } catch {}
    };

    syncFromAllSources();

    // 3. Real-time Server-Sent Events (SSE)
    let sse: EventSource | null = null;
    try {
      if (typeof window !== 'undefined' && typeof EventSource !== 'undefined') {
        sse = new EventSource('/api/sync/events');

        sse.addEventListener('hero_media_update', (e: MessageEvent) => {
          try {
            const data = JSON.parse(e.data);
            if (!isCancelled && data && typeof data === 'object') {
              const cleanItems = (Array.isArray(data.items) ? data.items : []).filter(
                (item: any) => item && item.id !== 'hero-media-initial-welcome'
              );
              const nextState: HeroServerState = {
                isEnabled: data.isEnabled !== false,
                audioEnabled: data.audioEnabled === true,
                items: cleanItems,
                updatedAt: data.updatedAt,
              };
              setServerHeroState(nextState);
              setCachedHeroServerState(nextState);
            }
          } catch {}
        });
      }
    } catch {}

    // 4. Local custom event listener for instant 0ms same-browser update
    const handleLocalUpdate = (e: Event) => {
      const customEvent = e as CustomEvent<HeroServerState>;
      if (customEvent.detail && typeof customEvent.detail === 'object') {
        const cleanItems = (
          Array.isArray(customEvent.detail.items) ? customEvent.detail.items : []
        ).filter((item: any) => item && item.id !== 'hero-media-initial-welcome');
        const nextState: HeroServerState = {
          isEnabled: customEvent.detail.isEnabled !== false,
          audioEnabled: customEvent.detail.audioEnabled === true,
          items: cleanItems,
          updatedAt: customEvent.detail.updatedAt,
        };
        setServerHeroState(nextState);
        setCachedHeroServerState(nextState);
      }
    };
    window.addEventListener('swadeep_hero_media_updated', handleLocalUpdate);

    // 5. BannerSettings fallback subscription
    const unsubscribeBanner = subscribeToBannerSettings((updated) => {
      if (isCancelled) return;
      const parsed = parseHeroMediaItems(updated);
      if (parsed.length > 0) {
        setServerHeroState((prev) => {
          if (prev.items.length > 0) return prev;
          return {
            isEnabled: updated.isEnabled !== false,
            audioEnabled: isHeroAudioEnabledFromSettings(updated),
            items: parsed,
          };
        });
      }
    });

    return () => {
      isCancelled = true;
      if (sse) sse.close();
      window.removeEventListener('swadeep_hero_media_updated', handleLocalUpdate);
      unsubscribeBanner();
    };
  }, []);

  const activeItems = useMemo(
    () =>
      serverHeroState.items.filter(
        (item) => item.isActive && (Boolean(item.mediaUrl) || Boolean(item.chunkCount))
      ),
    [serverHeroState.items]
  );

  const isAudioEnabled = serverHeroState.audioEnabled;

  // Keep currentIndex in bounds when items change
  useEffect(() => {
    if (activeItems.length === 0) {
      setCurrentIndex(0);
    } else if (currentIndex >= activeItems.length) {
      setCurrentIndex(0);
    }
  }, [activeItems.length, currentIndex]);

  const currentItem = activeItems[currentIndex] || activeItems[0];
  const nextItem =
    activeItems.length > 1 ? activeItems[(currentIndex + 1) % activeItems.length] : null;

  /**
   * Resolves a single Hero Media item using our prioritized Byte-Range + Lazy-Loading pipeline:
   * 1. Instant local IndexedDB Blob check (<5ms, 0 network cost).
   * 2. If server URL (`/hero-media/...`), probes initial 320KB byte-range (`Range: bytes=0-327679`).
   *    If server responds with 206 Partial Content, `<video>` immediately streams via native HTTP 206
   *    while remaining byte-ranges hydrate in the background!
   * 3. If server container didn't have the file (404) and `chunkCount > 0`, loads lossless chunks
   *    from Firestore in parallel and seeds the server container for future byte-range requests.
   */
  const resolveHeroItemStream = useCallback(
    async (item: ParsedHeroMediaItem) => {
      if (!item || resolvedUrls[item.id]) return;

      // 1. Check local IndexedDB cache first
      const cachedBlob = await getRawHeroBlobFromIDB(item.id);
      if (cachedBlob && cachedBlob.size > 0) {
        registerObjectUrl(item.id, URL.createObjectURL(cachedBlob));
        return;
      }

      // 2. If server URL is available, probe & stream via HTTP 206 Byte-Ranges for instant start
      if (item.mediaUrl && item.mediaUrl.startsWith('/hero-media/')) {
        const serverStreamAvailable = await probeAndStreamServerByteRanges(item, (hydratedBlobUrl) => {
          registerObjectUrl(item.id, hydratedBlobUrl);
        });
        if (serverStreamAvailable) {
          // Server is actively serving HTTP 206 byte ranges directly at `item.mediaUrl`!
          return;
        }
      }

      // 3. Fallback: Reconstruct lossless original from Firestore chunks & seed server
      if (item.chunkCount && item.chunkCount > 0) {
        const chunkBlob = await loadMediaFromFirestoreChunks(
          item.id,
          item.chunkCount,
          item.mimeType,
          item.title
        );
        if (chunkBlob && chunkBlob.size > 0) {
          registerObjectUrl(item.id, URL.createObjectURL(chunkBlob));
        }
      }
    },
    [resolvedUrls, registerObjectUrl]
  );

  // Priority 1: Immediately resolve the CURRENT slide
  useEffect(() => {
    if (!currentItem) return;
    setIsCurrentMediaReady(false);
    resolveHeroItemStream(currentItem);
  }, [currentItem, resolveHeroItemStream]);

  // Priority 2: Lazily prefetch the NEXT slide only after the current slide has started or after a short idle delay
  useEffect(() => {
    if (!nextItem || resolvedUrls[nextItem.id]) return;
    const delayMs = isCurrentMediaReady ? 200 : 1400;
    const timer = window.setTimeout(() => {
      resolveHeroItemStream(nextItem);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [nextItem, isCurrentMediaReady, resolvedUrls, resolveHeroItemStream]);

  const advanceToNextSlide = useCallback(() => {
    if (activeItems.length <= 1) return;
    setCurrentIndex((prev) => (prev + 1) % activeItems.length);
  }, [activeItems.length]);

  // Automatic slide progression for photos & safety timer for videos
  useEffect(() => {
    if (slideTimerRef.current) {
      window.clearTimeout(slideTimerRef.current);
      slideTimerRef.current = null;
    }
    if (!serverHeroState.isEnabled || !isInViewport || activeItems.length <= 1 || !currentItem) {
      return;
    }

    if (currentItem.mediaType === 'photo') {
      slideTimerRef.current = window.setTimeout(() => {
        advanceToNextSlide();
      }, 5000);
    } else {
      const maxWaitMs = Math.min(
        13000,
        Math.max(4000, ((currentItem.durationSeconds || 12) + 1) * 1000)
      );
      slideTimerRef.current = window.setTimeout(() => {
        advanceToNextSlide();
      }, maxWaitMs);
    }

    return () => {
      if (slideTimerRef.current) {
        window.clearTimeout(slideTimerRef.current);
        slideTimerRef.current = null;
      }
    };
  }, [
    serverHeroState.isEnabled,
    isInViewport,
    activeItems.length,
    currentItem,
    currentIndex,
    advanceToNextSlide,
  ]);

  // Video autoplay, viewport lazy pause/resume, & Admin audio toggle
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !currentItem || currentItem.mediaType !== 'video') return;

    if (!isInViewport) {
      vid.pause();
      return;
    }

    vid.muted = !isAudioEnabled;
    const playPromise = vid.play();
    if (playPromise !== undefined) {
      playPromise.catch(() => {
        vid.muted = true;
        vid.play().catch(() => {});

        if (isAudioEnabled) {
          const unlockAudio = () => {
            if (videoRef.current && isAudioEnabled) {
              videoRef.current.muted = false;
            }
            window.removeEventListener('touchstart', unlockAudio);
            window.removeEventListener('click', unlockAudio);
          };
          window.addEventListener('touchstart', unlockAudio, { once: true, passive: true });
          window.addEventListener('click', unlockAudio, { once: true, passive: true });
        }
      });
    }
  }, [currentItem, isAudioEnabled, isInViewport, resolvedUrls]);

  // STRICT RULE: If master toggle OFF or zero active items, return null (100% hidden)
  if (!serverHeroState.isEnabled || activeItems.length === 0 || !currentItem) {
    return null;
  }

  // Prefer resolved lossless Blob URL (from IDB) or direct HTTP 206 byte-range URL (/hero-media/...) or inline data: URL
  const effectiveSrc =
    resolvedUrls[currentItem.id] ||
    (currentItem.mediaUrl &&
    !currentItem.mediaUrl.startsWith('idb://') &&
    !currentItem.mediaUrl.startsWith('firestore-chunk://')
      ? currentItem.mediaUrl
      : '');

  // If video is still assembling its first chunk on a cold container, show its posterDataUrl if available
  if (!effectiveSrc && !currentItem.posterDataUrl) {
    return null;
  }

  const isClickable =
    (currentItem.targetType === 'product' && Boolean(currentItem.targetProductId)) ||
    (currentItem.targetType === 'category' && Boolean(currentItem.targetCategory));

  const handleHeroClick = () => {
    if (!isClickable) return;
    triggerHaptic('selection');

    if (currentItem.targetType === 'product' && currentItem.targetProductId) {
      const targetProd = products.find(
        (p) =>
          p.id === currentItem.targetProductId ||
          p.realProductId === currentItem.targetProductId
      );
      if (targetProd) {
        onSelectProduct(targetProd);
        return;
      }
    }

    if (currentItem.targetType === 'category' && currentItem.targetCategory) {
      onSelectCategory(currentItem.targetCategory);
    }
  };

  return (
    <section
      ref={sectionRef}
      aria-label="Featured Storefront Highlight"
      onClick={handleHeroClick}
      className={`bg-[#FFFFFF] border border-[#E5E5EA] rounded-2xl overflow-hidden shadow-sm my-3 aspect-video w-full relative select-none ${
        isClickable ? 'cursor-pointer active:scale-[0.995] transition-transform duration-150' : ''
      }`}
      id="storefront-hero-section"
    >
      {currentItem.mediaType === 'video' ? (
        effectiveSrc ? (
          <video
            key={`${currentItem.id}-${effectiveSrc}`}
            ref={videoRef}
            src={effectiveSrc}
            poster={currentItem.posterDataUrl}
            preload="metadata"
            autoPlay
            playsInline
            muted={!isAudioEnabled}
            loop={activeItems.length === 1}
            onCanPlay={() => setIsCurrentMediaReady(true)}
            onLoadedData={() => setIsCurrentMediaReady(true)}
            onEnded={() => {
              if (activeItems.length > 1) {
                advanceToNextSlide();
              }
            }}
            className="w-full h-full object-cover block bg-[#FFFFFF] pointer-events-none"
          />
        ) : (
          <img
            src={currentItem.posterDataUrl}
            alt={currentItem.title || 'Featured Highlight'}
            decoding="async"
            draggable={false}
            className="w-full h-full object-cover block bg-[#FFFFFF] pointer-events-none"
          />
        )
      ) : (
        <img
          key={`${currentItem.id}-${effectiveSrc}`}
          src={effectiveSrc}
          alt={currentItem.title || 'Featured Highlight'}
          loading="eager"
          fetchPriority="high"
          decoding="async"
          draggable={false}
          onLoad={() => setIsCurrentMediaReady(true)}
          className="w-full h-full object-cover block bg-[#FFFFFF] pointer-events-none"
        />
      )}
    </section>
  );
});
