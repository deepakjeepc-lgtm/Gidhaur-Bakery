import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Film,
  Image as ImageIcon,
  Upload,
  Trash2,
  Volume2,
  VolumeX,
  Link2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ArrowUp,
  ArrowDown,
  Sparkles,
  ExternalLink,
  Save,
  RotateCcw,
  RefreshCw,
} from 'lucide-react';
import { doc } from 'firebase/firestore';
import { db } from '../../firebase/config';
import { BannerSettings, Product } from '../../types';
import {
  subscribeToBannerSettings,
  saveBannerSettings,
  getCachedBannerSettings,
} from '../../services/bannerService';
import { guardedSetDoc } from '../../services/firestoreWriteGuard';
import { deleteStorageImage } from '../../services/storageService';
import { formatBytes } from '../../utils/image';
import { triggerHaptic } from '../../utils/haptics';
import {
  ParsedHeroMediaItem,
  HeroServerState,
  HERO_FIRESTORE_DOC_ID,
  sanitizeForFirestore,
  parseHeroMediaItems,
  serializeHeroMediaItemToBanner,
  isHeroAudioEnabledFromSettings,
  saveRawHeroBlobToIDB,
  getRawHeroBlobFromIDB,
  deleteRawHeroBlobFromIDB,
  saveMediaChunksToFirestore,
  loadMediaFromFirestoreChunks,
  deleteMediaChunksFromFirestore,
  fetchHeroStateFromFirestore,
  getCachedHeroServerState,
  setCachedHeroServerState,
} from '../StorefrontHeroSection';

interface HeroManagementViewProps {
  products: Product[];
}

const MAX_VIDEOS = 10;
const MAX_PHOTOS = 10;
const MAX_VIDEO_DURATION_SECONDS = 12;

/**
 * Extracts exact video duration AND a lightweight first-frame poster Data URL
 * (at t = 0.05s) so low-bandwidth mobile devices display frame 1 in 0ms while
 * the original high-resolution byte-range video stream initializes.
 */
function extractVideoMetadataAndPoster(
  file: File
): Promise<{ duration: number; posterDataUrl?: string }> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    let resolved = false;
    const cleanup = () => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {}
    };

    const finish = (duration: number, posterDataUrl?: string) => {
      if (resolved) return;
      resolved = true;
      window.clearTimeout(timer);
      cleanup();
      resolve({ duration, posterDataUrl });
    };

    const timer = window.setTimeout(() => {
      if (!resolved) {
        resolved = true;
        cleanup();
        reject(new Error('Could not read video metadata in time.'));
      }
    }, 8000);

    video.onloadedmetadata = () => {
      const duration = Number(video.duration) || 0;
      // If duration is over limit, return immediately without extracting poster
      if (duration > MAX_VIDEO_DURATION_SECONDS + 0.4) {
        finish(duration, undefined);
        return;
      }

      // Seek to 0.05s to capture a crisp first-frame poster for instant mobile rendering
      try {
        video.currentTime = Math.min(0.05, Math.max(0, duration * 0.02));
      } catch {
        finish(duration, undefined);
      }
    };

    video.onseeked = () => {
      const duration = Number(video.duration) || 0;
      try {
        const vw = video.videoWidth || 640;
        const vh = video.videoHeight || 360;
        const targetW = 640;
        const targetH = Math.max(1, Math.round((vh * targetW) / vw));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, targetW, targetH);
          const poster = canvas.toDataURL('image/webp', 0.72);
          finish(duration, poster.startsWith('data:image/') ? poster : undefined);
          return;
        }
      } catch {}
      finish(duration, undefined);
    };

    video.onerror = () => {
      if (!resolved) {
        resolved = true;
        window.clearTimeout(timer);
        cleanup();
        reject(new Error(`Unable to decode video file "${file.name}".`));
      }
    };

    video.src = objectUrl;
  });
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

/**
 * High-Speed Parallel Lossless Uploader (100% Original Quality, Zero Compression):
 * - Runs Server Binary Stream (`/api/upload-hero-media`), IndexedDB caching, and Cloud Firestore
 *   chunk persistence concurrently in parallel (`Promise.all`) for maximum speed.
 * - Preserves 100% byte-for-byte original quality for both Photos (PNG/JPEG/WebP) and Videos (MP4/MOV).
 */
async function uploadHeroMediaLosslessParallel(
  file: File,
  mediaId: string,
  onProgress?: (percent: number, stage: string) => void
): Promise<{ url: string; chunkCount: number }> {
  onProgress?.(10, `Reading original lossless file: ${file.name}...`);

  // 1. Start caching raw uncompressed Blob in IndexedDB & reading lossless DataURL in parallel
  const idbTask = saveRawHeroBlobToIDB(mediaId, file).catch(() => {});
  const dataUrlTask = fileToDataUrl(file);

  // 2. Start streaming raw binary to local server `/api/upload-hero-media` concurrently
  const serverUploadTask = (async () => {
    try {
      const uploadRes = await fetch(
        `/api/upload-hero-media?fileName=${encodeURIComponent(file.name)}&mediaId=${encodeURIComponent(mediaId)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': file.type || 'application/octet-stream',
          },
          body: file,
        }
      );
      if (uploadRes.ok) {
        const data = await uploadRes.json();
        if (data && data.url) {
          return String(data.url);
        }
      }
    } catch {}
    return '';
  })();

  const rawDataUrl = await dataUrlTask;
  onProgress?.(25, `Syncing lossless original (${formatBytes(file.size)}) to Cloud Database...`);

  // 3. If original lossless file is compact (<= 450KB raw / <= 600KB base64), store inline in main Firestore doc (0 extra chunks!)
  if (rawDataUrl.length <= 600 * 1024) {
    const [serverUrl] = await Promise.all([serverUploadTask, idbTask]);
    onProgress?.(95, `Finalizing ${file.name}...`);
    return {
      url: rawDataUrl || serverUrl || `idb://${mediaId}`,
      chunkCount: 0,
    };
  }

  // 4. For larger lossless photos (e.g. 2MB+ PNG) & videos: upload all chunks in parallel waves to Cloud Firestore
  const firestoreChunksTask = saveMediaChunksToFirestore(
    mediaId,
    rawDataUrl,
    file.type || 'application/octet-stream',
    (completedChunks, totalChunks) => {
      const pct = 25 + Math.round((completedChunks / totalChunks) * 68);
      onProgress?.(
        pct,
        `Uploading lossless cloud chunks (${completedChunks}/${totalChunks}) for ${file.name}...`
      );
    }
  );

  const [serverUrl, chunkCount] = await Promise.all([
    serverUploadTask,
    firestoreChunksTask,
    idbTask,
  ]);

  onProgress?.(95, `Finalizing ${file.name}...`);

  if (chunkCount > 0) {
    return {
      url: serverUrl || `firestore-chunk://${mediaId}`,
      chunkCount,
    };
  }

  return {
    url: serverUrl || `idb://${mediaId}`,
    chunkCount: 0,
  };
}

export const HeroManagementView: React.FC<HeroManagementViewProps> = React.memo(({ products }) => {
  const [heroState, setHeroState] = useState<HeroServerState>(() => {
    const cachedHero = getCachedHeroServerState();
    if (cachedHero && cachedHero.items.length > 0) {
      return cachedHero;
    }
    const cachedSettings = getCachedBannerSettings();
    return {
      isEnabled: cachedSettings.isEnabled !== false,
      audioEnabled: isHeroAudioEnabledFromSettings(cachedSettings),
      items: parseHeroMediaItems(cachedSettings),
    };
  });

  const [savedBaseline, setSavedBaseline] = useState<HeroServerState>(() => {
    const cachedHero = getCachedHeroServerState();
    if (cachedHero && cachedHero.items.length > 0) {
      return cachedHero;
    }
    const cachedSettings = getCachedBannerSettings();
    return {
      isEnabled: cachedSettings.isEnabled !== false,
      audioEnabled: isHeroAudioEnabledFromSettings(cachedSettings),
      items: parseHeroMediaItems(cachedSettings),
    };
  });

  const [isLoadingInitial, setIsLoadingInitial] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgressPercent, setUploadProgressPercent] = useState<number>(0);
  const [uploadStatusText, setUploadStatusText] = useState<string | null>(null);
  const [deletingItemId, setDeletingItemId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );
  const [resolvedPreviewUrls, setResolvedPreviewUrls] = useState<Record<string, string>>({});

  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const mixedInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((type: 'success' | 'error', message: string) => {
    setFeedback({ type, message });
    window.setTimeout(() => {
      setFeedback((prev) => (prev?.message === message ? null : prev));
    }, 4500);
  }, []);

  // Fetch existing media list from Firestore + /api/hero-media on mount
  const fetchHeroMediaFromServer = useCallback(async (isInitial = false) => {
    if (isInitial) setIsLoadingInitial(true);
    try {
      // 1. Check authoritative Firestore document first
      const firestoreState = await fetchHeroStateFromFirestore();
      if (firestoreState) {
        setHeroState(firestoreState);
        setSavedBaseline(firestoreState);
        if (firestoreState.items.length > 0) {
          fetch('/api/hero-media', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(firestoreState),
          }).catch(() => {});
          return;
        }
      }

      // 2. Fallback to /api/hero-media
      const res = await fetch('/api/hero-media');
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data === 'object') {
          const cleanItems = (Array.isArray(data.items) ? data.items : []).filter(
            (item: any) => item && item.id !== 'hero-media-initial-welcome'
          );
          if (cleanItems.length > 0 || !firestoreState) {
            const loadedState: HeroServerState = {
              isEnabled: data.isEnabled !== false,
              audioEnabled: data.audioEnabled === true,
              items: cleanItems,
              updatedAt: data.updatedAt,
            };
            setHeroState(loadedState);
            setSavedBaseline(loadedState);
            setCachedHeroServerState(loadedState);
          }
        }
      }
    } catch (err) {
      console.warn('Could not fetch hero media state:', err);
    } finally {
      if (isInitial) setIsLoadingInitial(false);
    }
  }, []);

  useEffect(() => {
    let isCancelled = false;
    fetchHeroMediaFromServer(true);

    // Real-time multi-device sync via SSE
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
              const incomingState: HeroServerState = {
                isEnabled: data.isEnabled !== false,
                audioEnabled: data.audioEnabled === true,
                items: cleanItems,
                updatedAt: data.updatedAt,
              };
              setHeroState(incomingState);
              setSavedBaseline(incomingState);
              setCachedHeroServerState(incomingState);
            }
          } catch {}
        });
      }
    } catch {}

    // Fallback subscription to BannerSettings
    const unsubscribeBanner = subscribeToBannerSettings((updated) => {
      if (isCancelled) return;
      const parsed = parseHeroMediaItems(updated);
      if (parsed.length > 0) {
        setHeroState((prev) => {
          if (prev.items.length > 0) return prev;
          const state: HeroServerState = {
            isEnabled: updated.isEnabled !== false,
            audioEnabled: isHeroAudioEnabledFromSettings(updated),
            items: parsed,
          };
          setSavedBaseline(state);
          return state;
        });
      }
    });

    return () => {
      isCancelled = true;
      if (sse) sse.close();
      unsubscribeBanner();
    };
  }, [fetchHeroMediaFromServer]);

  // Check if there are unsaved local modifications
  const hasUnsavedChanges = useMemo(() => {
    if (heroState.isEnabled !== savedBaseline.isEnabled) return true;
    if (heroState.audioEnabled !== savedBaseline.audioEnabled) return true;
    if (heroState.items.length !== savedBaseline.items.length) return true;

    for (let i = 0; i < heroState.items.length; i++) {
      const a = heroState.items[i];
      const b = savedBaseline.items[i];
      if (!b) return true;
      if (
        a.id !== b.id ||
        a.isActive !== b.isActive ||
        a.targetType !== b.targetType ||
        (a.targetProductId || '') !== (b.targetProductId || '') ||
        (a.targetCategory || '') !== (b.targetCategory || '') ||
        a.title !== b.title
      ) {
        return true;
      }
    }
    return false;
  }, [heroState, savedBaseline]);

  const heroItems = heroState.items;
  const isMasterEnabled = heroState.isEnabled;
  const isAudioEnabled = heroState.audioEnabled;

  const videoItems = useMemo(
    () => heroItems.filter((item) => item.mediaType === 'video'),
    [heroItems]
  );
  const photoItems = useMemo(
    () => heroItems.filter((item) => item.mediaType === 'photo'),
    [heroItems]
  );

  // Resolve IndexedDB raw blobs OR parallel Firestore chunks for admin preview
  useEffect(() => {
    let isMounted = true;
    const urlsToRevoke: string[] = [];

    heroItems.forEach((item) => {
      getRawHeroBlobFromIDB(item.id).then(async (blob) => {
        if (!isMounted) return;
        if (blob && blob.size > 0) {
          const objUrl = URL.createObjectURL(blob);
          urlsToRevoke.push(objUrl);
          setResolvedPreviewUrls((prev) => ({ ...prev, [item.id]: objUrl }));
          return;
        }
        if (item.chunkCount && item.chunkCount > 0) {
          const chunkBlob = await loadMediaFromFirestoreChunks(
            item.id,
            item.chunkCount,
            item.mimeType,
            item.title
          );
          if (!isMounted || !chunkBlob) return;
          const objUrl = URL.createObjectURL(chunkBlob);
          urlsToRevoke.push(objUrl);
          setResolvedPreviewUrls((prev) => ({ ...prev, [item.id]: objUrl }));
        }
      });
    });

    return () => {
      isMounted = false;
      urlsToRevoke.forEach((u) => {
        try {
          URL.revokeObjectURL(u);
        } catch {}
      });
    };
  }, [heroItems]);

  // Products and Categories list for Hyperlink Mapping
  const selectableProducts = useMemo(() => {
    const seen = new Set<string>();
    const list: Product[] = [];
    products.forEach((p) => {
      const realId = p.realProductId || p.id;
      if (!seen.has(realId)) {
        seen.add(realId);
        list.push(p);
      }
    });
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [products]);

  const selectableCategories = useMemo(() => {
    const cats = new Set<string>(['All']);
    products.forEach((p) => {
      if (p.category && p.category.trim()) {
        cats.add(p.category.trim());
      }
    });
    return Array.from(cats);
  }, [products]);

  /**
   * Persists Hero Section state in parallel to:
   * 1. Firebase Firestore `settings/hero_section_v2`
   * 2. Local server `/api/hero-media` (SSE broadcast)
   * 3. Firebase `settings/promotional_banners` via `saveBannerSettings`
   */
  const saveHeroStateToServer = async (targetState: HeroServerState): Promise<boolean> => {
    setIsSaving(true);
    try {
      const cleanItems: ParsedHeroMediaItem[] = targetState.items.map((item, idx) => {
        const cleanType: 'product' | 'category' | 'none' =
          item.targetType === 'product' || item.targetType === 'category'
            ? item.targetType
            : 'none';

        const cleanedItem: ParsedHeroMediaItem = {
          id: item.id,
          title: item.title || 'Hero Media',
          mediaUrl: item.mediaUrl || '',
          mediaType: item.mediaType === 'video' ? 'video' : 'photo',
          mimeType: item.mimeType || (item.mediaType === 'video' ? 'video/mp4' : 'image/png'),
          fileSize: Number(item.fileSize) || 0,
          targetType: cleanType,
          targetProductId: cleanType === 'product' ? item.targetProductId || '' : '',
          targetCategory: cleanType === 'category' ? item.targetCategory || '' : '',
          isActive: item.isActive !== false,
          order: idx + 1,
          createdAt: item.createdAt || new Date().toISOString(),
        };

        if (typeof item.durationSeconds === 'number') {
          cleanedItem.durationSeconds = item.durationSeconds;
        }
        if (typeof item.chunkCount === 'number' && item.chunkCount > 0) {
          cleanedItem.chunkCount = item.chunkCount;
        }
        if (typeof item.posterDataUrl === 'string' && item.posterDataUrl) {
          cleanedItem.posterDataUrl = item.posterDataUrl;
        }

        return sanitizeForFirestore(cleanedItem);
      });

      const normalizedState: HeroServerState = sanitizeForFirestore({
        isEnabled: targetState.isEnabled !== false,
        audioEnabled: targetState.audioEnabled === true,
        items: cleanItems,
        updatedAt: new Date().toISOString(),
      });

      // 1. Optimistic local state & cache update (0ms latency)
      setHeroState(normalizedState);
      setSavedBaseline(normalizedState);
      setCachedHeroServerState(normalizedState);
      window.dispatchEvent(
        new CustomEvent('swadeep_hero_media_updated', { detail: normalizedState })
      );

      // 2. Execute Firestore + Server + BannerSettings writes in parallel (`Promise.all`) for instant completion
      const heroDocRef = doc(db, 'settings', HERO_FIRESTORE_DOC_ID);
      const normalizedBanners = cleanItems.map((item, idx) =>
        serializeHeroMediaItemToBanner(
          { ...item, order: idx + 1 },
          normalizedState.audioEnabled
        )
      );
      const updatedSettings: BannerSettings = sanitizeForFirestore({
        isEnabled: normalizedState.isEnabled,
        autoSlideIntervalSeconds: normalizedState.audioEnabled ? 6 : 5,
        banners: normalizedBanners,
      });

      await Promise.all([
        guardedSetDoc(
          heroDocRef,
          normalizedState,
          { merge: true },
          'HeroManagement.saveHeroSectionV2'
        ),
        fetch('/api/hero-media', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(normalizedState),
        }).catch(() => {}),
        saveBannerSettings(updatedSettings).catch(() => {}),
      ]);

      triggerHaptic('success');
      return true;
    } catch (err: any) {
      triggerHaptic('error');
      showToast('error', err?.message || 'Failed to save Hero Section to database.');
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  // Explicit Save Button Handler
  const handleManualSave = async () => {
    triggerHaptic('selection');
    const ok = await saveHeroStateToServer(heroState);
    if (ok) {
      showToast('success', 'Hero Section saved to cloud database! Live on all phones & devices.');
    }
  };

  // Discard Unsaved Changes
  const handleDiscardChanges = () => {
    triggerHaptic('selection');
    setHeroState(savedBaseline);
    showToast('success', 'Unsaved changes reverted.');
  };

  // Master Switch Toggle
  const handleToggleMaster = async () => {
    triggerHaptic('selection');
    const nextEnabled = !isMasterEnabled;
    const nextState: HeroServerState = { ...heroState, isEnabled: nextEnabled };
    setHeroState(nextState);
    const ok = await saveHeroStateToServer(nextState);
    if (ok) {
      showToast(
        'success',
        nextEnabled
          ? 'Hero Section is now Live on all devices.'
          : 'Hero Section is now Hidden on all devices.'
      );
    }
  };

  // Audio Switch Toggle
  const handleToggleAudio = async () => {
    triggerHaptic('selection');
    const nextAudio = !isAudioEnabled;
    const nextState: HeroServerState = { ...heroState, audioEnabled: nextAudio };
    setHeroState(nextState);
    const ok = await saveHeroStateToServer(nextState);
    if (ok) {
      showToast(
        'success',
        nextAudio
          ? 'Storefront Hero video audio set to On.'
          : 'Storefront Hero video audio set to Muted.'
      );
    }
  };

  // Fast Parallel Upload Handler (Zero Quality Loss + Instant Poster Extraction)
  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);

    let currentVideoCount = videoItems.length;
    let currentPhotoCount = photoItems.length;
    const validQueue: Array<{
      file: File;
      mediaType: 'video' | 'photo';
      durationSeconds?: number;
      posterDataUrl?: string;
      mediaId: string;
    }> = [];

    setIsUploading(true);
    setUploadProgressPercent(5);
    setUploadStatusText('Validating original media files...');

    try {
      for (const file of files) {
        const isVideo =
          file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v|ogg)$/i.test(file.name);
        const isPhoto =
          file.type.startsWith('image/') ||
          /\.(jpg|jpeg|png|webp|gif|avif|heic|svg)$/i.test(file.name);

        if (!isVideo && !isPhoto) {
          showToast('error', `Unsupported file "${file.name}". Please upload videos or photos.`);
          continue;
        }

        const mediaId = `hero-media-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;

        if (isVideo) {
          if (currentVideoCount >= MAX_VIDEOS) {
            showToast(
              'error',
              `Maximum ${MAX_VIDEOS} videos allowed. Remove a video to upload more.`
            );
            continue;
          }
          const { duration, posterDataUrl } = await extractVideoMetadataAndPoster(file);
          if (duration > MAX_VIDEO_DURATION_SECONDS + 0.4) {
            showToast(
              'error',
              `Video "${file.name}" is ${duration.toFixed(1)}s. Maximum allowed video duration is ${MAX_VIDEO_DURATION_SECONDS} seconds.`
            );
            continue;
          }
          currentVideoCount++;
          validQueue.push({
            file,
            mediaType: 'video',
            durationSeconds: Number(duration.toFixed(1)),
            posterDataUrl,
            mediaId,
          });
        } else {
          if (currentPhotoCount >= MAX_PHOTOS) {
            showToast(
              'error',
              `Maximum ${MAX_PHOTOS} photos allowed. Remove a photo to upload more.`
            );
            continue;
          }
          currentPhotoCount++;
          validQueue.push({ file, mediaType: 'photo', mediaId });
        }

        // Register instant 0ms local preview URL before network upload even begins
        const instantPreviewUrl = URL.createObjectURL(file);
        setResolvedPreviewUrls((prev) => ({ ...prev, [mediaId]: instantPreviewUrl }));
      }

      if (validQueue.length === 0) {
        setIsUploading(false);
        setUploadProgressPercent(0);
        setUploadStatusText(null);
        return;
      }

      const newlyUploaded: ParsedHeroMediaItem[] = [];
      for (let i = 0; i < validQueue.length; i++) {
        const { file, mediaType, durationSeconds, posterDataUrl, mediaId } = validQueue[i];

        const { url, chunkCount } = await uploadHeroMediaLosslessParallel(
          file,
          mediaId,
          (pct, stage) => {
            const overallPct = Math.round(((i + pct / 100) / validQueue.length) * 100);
            setUploadProgressPercent(Math.min(98, Math.max(8, overallPct)));
            setUploadStatusText(stage);
          }
        );

        // STRICT RULE: Default link is ALWAYS 'none' ("No Link")!
        newlyUploaded.push({
          id: mediaId,
          title: file.name,
          mediaUrl: url,
          mediaType,
          mimeType: file.type || (mediaType === 'video' ? 'video/mp4' : 'image/png'),
          fileSize: file.size,
          durationSeconds,
          chunkCount: chunkCount > 0 ? chunkCount : undefined,
          posterDataUrl,
          targetType: 'none',
          targetProductId: '',
          targetCategory: '',
          isActive: true,
          order: heroItems.length + newlyUploaded.length + 1,
          createdAt: new Date().toISOString(),
        });
      }

      const nextList = [...heroItems, ...newlyUploaded];
      const nextState: HeroServerState = { ...heroState, items: nextList };

      setUploadProgressPercent(99);
      setUploadStatusText('Publishing to all customer devices...');
      const savedOk = await saveHeroStateToServer(nextState);

      if (savedOk) {
        setUploadProgressPercent(100);
        triggerHaptic('success');
        showToast(
          'success',
          `Uploaded ${newlyUploaded.length} original-quality ${
            newlyUploaded.length === 1 ? 'file' : 'files'
          } (0% compression)! Live on all phones & devices.`
        );
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to upload media file.');
    } finally {
      setIsUploading(false);
      setUploadProgressPercent(0);
      setUploadStatusText(null);
      if (videoInputRef.current) videoInputRef.current.value = '';
      if (photoInputRef.current) photoInputRef.current.value = '';
      if (mixedInputRef.current) mixedInputRef.current.value = '';
    }
  };

  const handleUpdateItem = (id: string, updates: Partial<ParsedHeroMediaItem>) => {
    const nextList = heroItems.map((item) => (item.id === id ? { ...item, ...updates } : item));
    setHeroState((prev) => ({ ...prev, items: nextList }));
  };

  const handleMoveItem = (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= heroItems.length) return;
    triggerHaptic('selection');
    const copy = [...heroItems];
    const [moved] = copy.splice(index, 1);
    copy.splice(targetIndex, 0, moved);
    setHeroState((prev) => ({ ...prev, items: copy }));
  };

  /**
   * Complete Cloud + Server + Local Storage Deletion:
   * Removes the item from Hero Section AND permanently deletes all associated cloud chunks,
   * server disk files, Firebase Storage objects, and IndexedDB blobs to free 100% of storage space.
   */
  const handleDeleteItem = async (item: ParsedHeroMediaItem) => {
    triggerHaptic('medium');
    setDeletingItemId(item.id);

    try {
      const nextList = heroItems.filter((h) => h.id !== item.id);
      const nextState: HeroServerState = { ...heroState, items: nextList };

      // Revoke in-memory object URL if present
      if (resolvedPreviewUrls[item.id]) {
        try {
          URL.revokeObjectURL(resolvedPreviewUrls[item.id]);
        } catch {}
        setResolvedPreviewUrls((prev) => {
          const copy = { ...prev };
          delete copy[item.id];
          return copy;
        });
      }

      // Execute all Cloud + Server + Local deletions concurrently in parallel
      await Promise.all([
        // 1. Update main Firestore document & BannerSettings (removes item metadata/inline data)
        saveHeroStateToServer(nextState),
        // 2. Delete all Firestore chunk documents (`settings/hero_blob_{id}_0..N`) to free Cloud DB space
        deleteMediaChunksFromFirestore(item.id, item.chunkCount || 8),
        // 3. Delete physical file from server disk (`public/hero-media/` and `dist/hero-media/`)
        fetch(`/api/hero-media/${encodeURIComponent(item.id)}`, { method: 'DELETE' }).catch(
          () => {}
        ),
        // 4. Delete from local IndexedDB
        deleteRawHeroBlobFromIDB(item.id),
        // 5. Delete from Firebase Cloud Storage if applicable
        item.mediaUrl && item.mediaUrl.includes('firebasestorage.googleapis.com')
          ? deleteStorageImage(item.mediaUrl).catch(() => {})
          : Promise.resolve(),
      ]);

      const sizeNote = item.fileSize > 0 ? ` (${formatBytes(item.fileSize)} freed)` : '';
      showToast(
        'success',
        `Removed "${item.title}" from Hero Section & permanently freed Cloud storage${sizeNote}.`
      );
    } finally {
      setDeletingItemId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Header & Master Controls Card */}
      <div className="bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-[22px] font-bold text-[#1D1D1F] tracking-[-0.015em]">
                Storefront Hero Section
              </h2>
              <span
                className={`font-semibold text-[12px] px-2.5 py-0.5 rounded-[6px] border ${
                  isMasterEnabled && heroItems.length > 0
                    ? 'bg-[#34C759]/10 text-[#248A3D] border-[#34C759]/25'
                    : 'bg-[#F2F2F7] text-[#48484A] border-[#E5E5EA]'
                }`}
              >
                {!isMasterEnabled
                  ? 'Master Switch Off'
                  : heroItems.length === 0
                  ? 'No Media Uploaded (Hidden)'
                  : 'Live on All Devices'}
              </span>
              <span className="bg-[#007AFF]/10 text-[#007AFF] border border-[#007AFF]/20 font-semibold text-[12px] px-2.5 py-0.5 rounded-[6px]">
                100% Original Quality · Byte-Range Stream
              </span>
              {hasUnsavedChanges && (
                <span className="bg-[#FF9500]/10 text-[#D97706] border border-[#FF9500]/25 font-bold text-[12px] px-2.5 py-0.5 rounded-[6px] animate-pulse">
                  ● Unsaved Edits
                </span>
              )}
            </div>
            <p className="text-[13px] font-semibold text-[#48484A]">
              Upload 16:9 videos (max 12s) and photos in 100% lossless original quality with instant byte-range streaming across all mobile devices.
            </p>
          </div>

          {/* Controls: Audio Toggle, Master Toggle, & Prominent SAVE BUTTON */}
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {/* 1. Admin Audio Toggle */}
            <div className="flex items-center justify-between gap-2.5 bg-[#F2F2F7] border border-[#E5E5EA] rounded-[12px] px-3 py-2">
              <div className="flex items-center gap-1.5">
                {isAudioEnabled ? (
                  <Volume2 className="w-4 h-4 text-[#007AFF] shrink-0" />
                ) : (
                  <VolumeX className="w-4 h-4 text-[#48484A] shrink-0" />
                )}
                <div>
                  <span className="block text-[12px] font-semibold text-[#1D1D1F] leading-tight">
                    Audio
                  </span>
                  <span className="block text-[10px] font-semibold text-[#636366]">
                    {isAudioEnabled ? 'On' : 'Muted'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={isAudioEnabled}
                onClick={handleToggleAudio}
                className={`w-9 h-5 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                  isAudioEnabled ? 'bg-[#007AFF]' : 'bg-[#D1D1D6]'
                }`}
                id="hero-admin-audio-toggle"
                title="Toggle Storefront Hero Video Audio"
              >
                <span
                  className={`block w-4 h-4 rounded-full bg-[#FFFFFF] shadow-xs transition-transform ${
                    isAudioEnabled ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {/* 2. Master On/Off Toggle */}
            <div className="flex items-center justify-between gap-2.5 bg-[#F2F2F7] border border-[#E5E5EA] rounded-[12px] px-3 py-2">
              <div>
                <span className="block text-[12px] font-semibold text-[#1D1D1F] leading-tight">
                  Status
                </span>
                <span className="block text-[10px] font-semibold text-[#636366]">
                  {isMasterEnabled ? 'Active' : 'Off'}
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={isMasterEnabled}
                onClick={handleToggleMaster}
                className={`w-9 h-5 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                  isMasterEnabled ? 'bg-[#007AFF]' : 'bg-[#D1D1D6]'
                }`}
                id="hero-master-toggle"
                title="Master Toggle Hero Section on Storefront"
              >
                <span
                  className={`block w-4 h-4 rounded-full bg-[#FFFFFF] shadow-xs transition-transform ${
                    isMasterEnabled ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {/* 3. Dedicated SAVE BUTTON */}
            <button
              type="button"
              disabled={isSaving || isUploading}
              onClick={handleManualSave}
              className={`font-bold text-[13px] tracking-[-0.01em] px-4 py-2.5 rounded-[12px] shadow-sm transition-all flex items-center gap-2 cursor-pointer active:scale-[0.98] ${
                hasUnsavedChanges
                  ? 'bg-[#007AFF] hover:bg-[#0066D6] text-white shadow-[0_2px_8px_rgba(0,122,255,0.35)] ring-2 ring-[#007AFF]/30'
                  : 'bg-[#1D1D1F] hover:bg-[#2C2C2E] text-white'
              }`}
              id="hero-save-button"
              title="Save Hero Section configuration to cloud database"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : hasUnsavedChanges ? (
                <>
                  <Save className="w-4 h-4" />
                  <span>Save Changes</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4 text-[#34C759]" />
                  <span>Saved</span>
                </>
              )}
            </button>

            {/* Refresh from cloud database button */}
            <button
              type="button"
              disabled={isSaving || isUploading}
              onClick={() => fetchHeroMediaFromServer(false)}
              className="p-2.5 rounded-[12px] bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#48484A] border border-[#E5E5EA] cursor-pointer transition-colors"
              title="Sync from cloud database"
            >
              <RefreshCw className={`w-4 h-4 ${isLoadingInitial ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Feedback Banner */}
        {feedback && (
          <div
            className={`p-3 rounded-[12px] border flex items-center justify-between gap-2 text-[13px] font-semibold ${
              feedback.type === 'success'
                ? 'bg-[#34C759]/10 border-[#34C759]/30 text-[#248A3D]'
                : 'bg-[#FF3B30]/10 border-[#FF3B30]/30 text-[#D70015]'
            }`}
          >
            <div className="flex items-center gap-2">
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{feedback.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-[12px] font-semibold underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Capacity & Upload Action Bar */}
        <div className="pt-3 border-t border-[#E5E5EA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="bg-[#F2F2F7] border border-[#E5E5EA] rounded-[8px] px-3 py-1.5 flex items-center gap-2">
              <Film className="w-4 h-4 text-[#007AFF]" />
              <span className="text-[13px] font-semibold text-[#1D1D1F] tabular-nums">
                Videos: {videoItems.length} / {MAX_VIDEOS}
              </span>
              <span className="text-[12px] font-semibold text-[#48484A]">(Max 12s · Original)</span>
            </div>

            <div className="bg-[#F2F2F7] border border-[#E5E5EA] rounded-[8px] px-3 py-1.5 flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-[#34C759]" />
              <span className="text-[13px] font-semibold text-[#1D1D1F] tabular-nums">
                Photos: {photoItems.length} / {MAX_PHOTOS}
              </span>
              <span className="text-[12px] font-semibold text-[#48484A]">(Original Lossless)</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Hidden File Inputs */}
            <input
              ref={videoInputRef}
              type="file"
              accept="video/mp4,video/webm,video/quicktime,video/*"
              multiple
              className="hidden"
              onChange={(e) => handleFilesSelected(e.target.files)}
            />
            <input
              ref={photoInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/*"
              multiple
              className="hidden"
              onChange={(e) => handleFilesSelected(e.target.files)}
            />
            <input
              ref={mixedInputRef}
              type="file"
              accept="video/*,image/*"
              multiple
              className="hidden"
              onChange={(e) => handleFilesSelected(e.target.files)}
            />

            <button
              type="button"
              disabled={isUploading || videoItems.length >= MAX_VIDEOS}
              onClick={() => videoInputRef.current?.click()}
              className="bg-[#007AFF] hover:bg-[#0066D6] disabled:opacity-50 text-white font-semibold text-[13px] tracking-[-0.01em] px-4 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all flex items-center gap-1.5 cursor-pointer"
              id="hero-upload-video-btn"
            >
              {isUploading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Film className="w-4 h-4" />
              )}
              <span>Upload Videos</span>
            </button>

            <button
              type="button"
              disabled={isUploading || photoItems.length >= MAX_PHOTOS}
              onClick={() => photoInputRef.current?.click()}
              className="bg-[#F2F2F7] hover:bg-[#E5E5EA] disabled:opacity-50 text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-4 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all flex items-center gap-1.5 cursor-pointer"
              id="hero-upload-photo-btn"
            >
              {isUploading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ImageIcon className="w-4 h-4" />
              )}
              <span>Upload Photos</span>
            </button>
          </div>
        </div>

        {/* Fast Parallel Upload Progress Bar */}
        {isUploading && (
          <div className="p-3.5 bg-[#F2F2F7] border border-[#E5E5EA] rounded-[12px] space-y-2">
            <div className="flex items-center justify-between gap-2 text-[13px] font-semibold text-[#1D1D1F]">
              <div className="flex items-center gap-2 min-w-0">
                <Loader2 className="w-4 h-4 text-[#007AFF] animate-spin shrink-0" />
                <span className="truncate">{uploadStatusText || 'Uploading original file...'}</span>
              </div>
              <span className="text-[#007AFF] font-bold tabular-nums shrink-0">
                {uploadProgressPercent}%
              </span>
            </div>
            <div className="w-full h-2 bg-[#E5E5EA] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#007AFF] rounded-full transition-all duration-200"
                style={{ width: `${Math.max(5, uploadProgressPercent)}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Unsaved Changes Banner */}
      {hasUnsavedChanges && (
        <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-[14px] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-5 h-5 text-[#D97706] shrink-0" />
            <div>
              <p className="text-[13px] font-bold text-[#92400E]">
                You have unsaved changes in Hero Section
              </p>
              <p className="text-[12px] font-medium text-[#B45309]">
                Click "Save Changes" to publish your link or order changes to all customer phones.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDiscardChanges}
              className="px-3 py-1.5 rounded-[8px] bg-white border border-[#FDE68A] text-[#92400E] font-semibold text-[12px] flex items-center gap-1.5 cursor-pointer hover:bg-[#FEF3C7]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Discard</span>
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={handleManualSave}
              className="px-4 py-1.5 rounded-[8px] bg-[#007AFF] hover:bg-[#0066D6] text-white font-bold text-[12px] flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              {isSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>Save Changes</span>
            </button>
          </div>
        </div>
      )}

      {/* Media List & Hyperlink Mapping Section */}
      {heroItems.length === 0 ? (
        <div
          onClick={() => !isUploading && mixedInputRef.current?.click()}
          className="bg-[#FFFFFF] backdrop-blur-none border-2 border-dashed border-[#D1D1D6] hover:border-[#007AFF] rounded-[16px] p-10 text-center space-y-3 cursor-pointer transition-colors"
        >
          <div className="w-12 h-12 rounded-2xl bg-[#F2F2F7] border border-[#E5E5EA] flex items-center justify-center mx-auto text-[#007AFF]">
            <Upload className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-[16px] font-bold text-[#1D1D1F]">
              Upload Original 16:9 Videos or Photos
            </h3>
            <p className="text-[13px] font-semibold text-[#48484A] max-w-md mx-auto">
              Up to 10 Videos (max 12 seconds each) and 10 Photos. Preserved in 100% lossless original quality and streamed across all phones, tablets, and computers.
            </p>
          </div>
          <div className="pt-1">
            <span className="inline-flex items-center gap-1.5 bg-[#007AFF] text-white font-semibold text-[13px] px-4 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Select Media Files</span>
            </span>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {heroItems.map((item, idx) => {
            const previewSrc =
              resolvedPreviewUrls[item.id] ||
              (item.mediaUrl &&
              !item.mediaUrl.startsWith('idb://') &&
              !item.mediaUrl.startsWith('firestore-chunk://')
                ? item.mediaUrl
                : '');

            const currentTargetType: 'product' | 'category' | 'none' =
              item.targetType === 'product' || item.targetType === 'category'
                ? item.targetType
                : 'none';

            const linkedProduct =
              currentTargetType === 'product' && item.targetProductId
                ? selectableProducts.find(
                    (p) =>
                      p.id === item.targetProductId ||
                      p.realProductId === item.targetProductId
                  )
                : undefined;

            const isDeletingThis = deletingItemId === item.id;

            return (
              <div
                key={item.id}
                className={`flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 p-3.5 bg-[#FFFFFF] backdrop-blur-none border rounded-[14px] transition-all ${
                  isDeletingThis
                    ? 'opacity-50 pointer-events-none border-[#FF3B30]/30'
                    : item.isActive
                    ? 'border-[#E5E5EA] hover:border-[#D1D1D6]'
                    : 'border-[#E5E5EA] opacity-65 bg-[#F9F9FB]'
                }`}
              >
                {/* Left: Order Rank + 16:9 Crisp Preview + Media Info */}
                <div className="flex items-start sm:items-center gap-3.5 min-w-0 flex-1">
                  <div className="flex flex-col items-center gap-1 shrink-0">
                    <span className="bg-[#F2F2F7] text-[#636366] font-semibold text-[11px] px-2 py-0.5 rounded-[6px] border border-[#E5E5EA] tabular-nums">
                      #{idx + 1}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveItem(idx, 'up')}
                        className="p-1 rounded-[6px] bg-[#F2F2F7] hover:bg-[#E5E5EA] disabled:opacity-35 text-[#1D1D1F] cursor-pointer"
                        title="Move Up"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === heroItems.length - 1}
                        onClick={() => handleMoveItem(idx, 'down')}
                        className="p-1 rounded-[6px] bg-[#F2F2F7] hover:bg-[#E5E5EA] disabled:opacity-35 text-[#1D1D1F] cursor-pointer"
                        title="Move Down"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {/* 16:9 Media Thumbnail Preview */}
                  <div className="w-36 sm:w-44 aspect-video rounded-[10px] overflow-hidden border border-[#E5E5EA] bg-[#FFFFFF] shrink-0 relative">
                    {previewSrc ? (
                      item.mediaType === 'video' ? (
                        <video
                          src={previewSrc}
                          poster={item.posterDataUrl}
                          preload="metadata"
                          muted
                          loop
                          autoPlay
                          playsInline
                          className="w-full h-full object-cover block"
                        />
                      ) : (
                        <img
                          src={previewSrc}
                          alt={item.title}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover block"
                        />
                      )
                    ) : item.posterDataUrl ? (
                      <img
                        src={item.posterDataUrl}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover block"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[11px] font-semibold text-[#86868B]">
                        16:9 Media
                      </div>
                    )}
                  </div>

                  {/* Title & Badges */}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-[15px] text-[#1D1D1F] truncate max-w-[240px] sm:max-w-[320px]">
                        {item.title}
                      </span>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-[6px] border ${
                          item.mediaType === 'video'
                            ? 'bg-[#007AFF]/10 text-[#007AFF] border-[#007AFF]/20'
                            : 'bg-[#34C759]/10 text-[#248A3D] border-[#34C759]/20'
                        }`}
                      >
                        {item.mediaType === 'video'
                          ? `Video · Original${item.durationSeconds ? ` · ${item.durationSeconds}s` : ''}`
                          : 'Photo · Original Lossless'}
                      </span>
                      {item.fileSize > 0 && (
                        <span className="text-[11px] font-semibold text-[#636366] bg-[#F2F2F7] px-2 py-0.5 rounded-[6px] tabular-nums">
                          {formatBytes(item.fileSize)}
                        </span>
                      )}
                    </div>

                    {/* Active Hyperlink Summary */}
                    <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#48484A]">
                      <ExternalLink className="w-3.5 h-3.5 text-[#007AFF] shrink-0" />
                      {currentTargetType === 'product' && linkedProduct ? (
                        <span className="truncate">
                          Redirects to Product:{' '}
                          <strong className="text-[#1D1D1F]">{linkedProduct.name}</strong> (₹
                          {linkedProduct.price})
                        </span>
                      ) : currentTargetType === 'category' && item.targetCategory ? (
                        <span className="truncate">
                          Redirects to Category:{' '}
                          <strong className="text-[#1D1D1F]">{item.targetCategory}</strong>
                        </span>
                      ) : (
                        <span>No click redirect assigned (No Link)</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right: Product / Category Hyperlink Dropdowns + Active & Delete Actions */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-[#E5E5EA]">
                  {/* Link Type Selector (Default: No Link) */}
                  <div className="flex items-center gap-1.5 bg-[#F2F2F7] border border-[#E5E5EA] rounded-[8px] px-2.5 py-1.5">
                    <Link2 className="w-3.5 h-3.5 text-[#007AFF] shrink-0" />
                    <select
                      value={currentTargetType}
                      onChange={(e) => {
                        const nextType = e.target.value as 'product' | 'category' | 'none';
                        if (nextType === 'product') {
                          const firstProd = selectableProducts[0];
                          handleUpdateItem(item.id, {
                            targetType: 'product',
                            targetProductId: firstProd
                              ? firstProd.realProductId || firstProd.id
                              : '',
                            targetCategory: '',
                          });
                        } else if (nextType === 'category') {
                          handleUpdateItem(item.id, {
                            targetType: 'category',
                            targetCategory: selectableCategories[0] || 'All',
                            targetProductId: '',
                          });
                        } else {
                          handleUpdateItem(item.id, {
                            targetType: 'none',
                            targetProductId: '',
                            targetCategory: '',
                          });
                        }
                      }}
                      className="bg-transparent text-[13px] font-semibold text-[#1D1D1F] focus:outline-none cursor-pointer"
                      aria-label="Redirect Link Type"
                    >
                      <option value="none">No Link</option>
                      <option value="product">Link to Product</option>
                      <option value="category">Link to Category</option>
                    </select>
                  </div>

                  {/* Target Product or Category Dropdown */}
                  {currentTargetType === 'product' && (
                    <select
                      value={item.targetProductId || ''}
                      onChange={(e) =>
                        handleUpdateItem(item.id, {
                          targetType: 'product',
                          targetProductId: e.target.value,
                          targetCategory: '',
                        })
                      }
                      className="bg-[#FFFFFF] border border-[#D1D1D6] rounded-[8px] px-3 py-1.5 text-[13px] font-semibold text-[#1D1D1F] focus:outline-none focus:border-[#007AFF] max-w-[230px] truncate cursor-pointer"
                      aria-label="Select Linked Product"
                    >
                      {selectableProducts.map((p) => {
                        const pid = p.realProductId || p.id;
                        return (
                          <option key={pid} value={pid}>
                            {p.name} — ₹{p.price} ({p.category})
                          </option>
                        );
                      })}
                    </select>
                  )}

                  {currentTargetType === 'category' && (
                    <select
                      value={item.targetCategory || 'All'}
                      onChange={(e) =>
                        handleUpdateItem(item.id, {
                          targetType: 'category',
                          targetCategory: e.target.value,
                          targetProductId: '',
                        })
                      }
                      className="bg-[#FFFFFF] border border-[#D1D1D6] rounded-[8px] px-3 py-1.5 text-[13px] font-semibold text-[#1D1D1F] focus:outline-none focus:border-[#007AFF] max-w-[180px] truncate cursor-pointer"
                      aria-label="Select Linked Category"
                    >
                      {selectableCategories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  )}

                  {/* Active Toggle & Delete Button */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleUpdateItem(item.id, { isActive: !item.isActive })}
                      className={`px-3 py-1.5 rounded-[8px] text-[12px] font-semibold border transition-all cursor-pointer ${
                        item.isActive
                          ? 'bg-[#34C759]/10 text-[#248A3D] border-[#34C759]/25'
                          : 'bg-[#F2F2F7] text-[#48484A] border-[#E5E5EA]'
                      }`}
                    >
                      {item.isActive ? 'Active' : 'Hidden'}
                    </button>

                    <button
                      type="button"
                      disabled={isDeletingThis}
                      onClick={() => handleDeleteItem(item)}
                      className="px-2.5 py-1.5 rounded-[8px] bg-[#FF3B30]/10 hover:bg-[#FF3B30]/20 text-[#D70015] border border-[#FF3B30]/20 text-[12px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                      title="Delete Media & Free Cloud Storage"
                    >
                      {isDeletingThis ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      <span>{isDeletingThis ? 'Deleting...' : 'Delete'}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});
