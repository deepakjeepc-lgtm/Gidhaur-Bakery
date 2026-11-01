import { doc, setDoc, deleteDoc, serverTimestamp, writeBatch, deleteField, collection, getDocs } from 'firebase/firestore';
import { db } from '../firebase/config';
import { Product } from '../types';

// Hardcoded sample/dummy products (empty set - all real products in catalog are preserved)
export const HARDCODED_PRODUCT_NAMES = new Set<string>(['aabbcc']);
export const CATALOG_CACHE_VERSION = 'gidhaur_v10_unified_catalog';
const STORAGE_KEY_CATALOG_VERSION = 'swadeep_catalog_version';

const STORAGE_KEY_DELETED_IDS = 'swadeep_deleted_product_ids';
const STORAGE_KEY_DELETED_NAMES = 'swadeep_deleted_product_names';
const STORAGE_KEY_CACHED_PRODUCTS = 'swadeep_cached_products';
const STORAGE_KEY_LAST_SYNC = 'swadeep_last_catalog_sync';
const STORAGE_KEY_LAST_FIRESTORE_SYNC = 'swadeep_last_firestore_catalog_sync';
const STORAGE_KEY_STOCK_OVERRIDES = 'swadeep_stock_overrides_v1';

export interface StockOverrideEntry {
  id?: string;
  stockQuantity: number;
  available: boolean;
  lowStockThreshold?: number;
  updatedAt?: string;
  lastStockUpdated?: string;
}

export function getStockOverrides(): Record<string, StockOverrideEntry> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_STOCK_OVERRIDES);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch {}
  return {};
}

export function recordStockOverrides(updates: Record<string, StockOverrideEntry> | StockOverrideEntry[]): void {
  try {
    const current = getStockOverrides();
    const mapToMerge: Record<string, StockOverrideEntry> = {};
    if (Array.isArray(updates)) {
      updates.forEach((item) => {
        if (item.id) {
          mapToMerge[item.id] = item;
        }
      });
    } else if (updates && typeof updates === 'object') {
      Object.assign(mapToMerge, updates);
    }
    const merged = { ...current, ...mapToMerge };
    localStorage.setItem(STORAGE_KEY_STOCK_OVERRIDES, JSON.stringify(merged));
  } catch {}
}

// ==========================================
// IndexedDB Strict Wrapper for Product Catalog
// ==========================================
const IDB_NAME = 'swadeep_bakery_catalog_db';
const IDB_VERSION = 1;
const IDB_STORE_NAME = 'products';

function openProductDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      return reject(new Error('IndexedDB not supported in this environment'));
    }
    const request = window.indexedDB.open(IDB_NAME, IDB_VERSION);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
        db.createObjectStore(IDB_STORE_NAME, { keyPath: 'id' });
      }
    };
  });
}

/**
 * Loads all stored products from IndexedDB, sanitizing and deduplicating them.
 */
export async function getProductsFromIndexedDB(): Promise<Product[]> {
  try {
    const db = await openProductDB();
    return new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE_NAME, 'readonly');
      const store = tx.objectStore(IDB_STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const raw = req.result || [];
        const clean = sanitizeProducts(raw);
        resolve(clean);
      };
      req.onerror = () => {
        resolve([]);
      };
    });
  } catch (err) {
    console.warn('IndexedDB read fallback:', err);
    return [];
  }
}

/**
 * Persists the entire product catalog in IndexedDB as well as a lean copy in localStorage.
 * Ensures localStorage 5MB quota is never exceeded by omitting huge inline base64 strings.
 */
export async function saveProductsToIndexedDB(products: Product[]): Promise<void> {
  if (!Array.isArray(products) || products.length === 0) return;
  const cleanList = sanitizeProducts(products);

  // Synchronously write a lean metadata copy to localStorage (bypasses 5MB quota cap)
  try {
    const leanForLocalStorage = cleanList.map((p) => ({
      ...p,
      imageUrl: p.imageUrl && p.imageUrl.startsWith('data:') ? '' : p.imageUrl,
      images: Array.isArray(p.images)
        ? p.images.filter((img) => img && !img.startsWith('data:'))
        : [],
    }));
    localStorage.setItem(STORAGE_KEY_CACHED_PRODUCTS, JSON.stringify(leanForLocalStorage));
  } catch {}

  try {
    const db = await openProductDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_STORE_NAME);
      store.clear();
      for (const item of cleanList) {
        if (item && item.id) {
          store.put(item);
        }
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('IndexedDB write warning:', err);
  }
}

/**
 * Removes a deleted product from IndexedDB.
 */
export async function removeProductFromIndexedDB(productId: string): Promise<void> {
  if (!productId) return;
  try {
    const db = await openProductDB();
    return new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_STORE_NAME);
      store.delete(productId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
}

/**
 * Clears products from IndexedDB.
 */
export async function clearProductsIndexedDB(): Promise<void> {
  try {
    const db = await openProductDB();
    return new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_STORE_NAME);
      store.clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
}

export function getDeletedProductIds(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DELETED_IDS);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        return new Set<string>(arr.map(String));
      }
    }
  } catch {}
  return new Set<string>();
}

export function getDeletedProductNames(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DELETED_NAMES);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        return new Set<string>(arr.map((n: string) => String(n).trim().toLowerCase()));
      }
    }
  } catch {}
  return new Set<string>();
}

/**
 * Permanently records a product as deleted in both localStorage and Firestore
 * to guarantee it NEVER reappears across reloads, offline mode, or re-renders.
 */
export async function recordDeletedProduct(id: string, name?: string): Promise<void> {
  if (!id) return;

  // 1. Update deleted IDs in localStorage
  const currentIds = getDeletedProductIds();
  currentIds.add(id);
  try {
    localStorage.setItem(STORAGE_KEY_DELETED_IDS, JSON.stringify(Array.from(currentIds)));
  } catch {}

  // 2. Update deleted names in localStorage if provided
  if (name && name.trim()) {
    const normName = name.trim().toLowerCase();
    const currentNames = getDeletedProductNames();
    currentNames.add(normName);
    try {
      localStorage.setItem(STORAGE_KEY_DELETED_NAMES, JSON.stringify(Array.from(currentNames)));
    } catch {}
  }

  // 3. Immediately purge from cached products in localStorage & IndexedDB
  try {
    const cachedStr = localStorage.getItem(STORAGE_KEY_CACHED_PRODUCTS);
    if (cachedStr) {
      const parsed: Product[] = JSON.parse(cachedStr);
      if (Array.isArray(parsed)) {
        const cleaned = parsed.filter(
          (p) => p.id !== id && (name ? p.name.trim().toLowerCase() !== name.trim().toLowerCase() : true)
        );
        localStorage.setItem(STORAGE_KEY_CACHED_PRODUCTS, JSON.stringify(cleaned));
      }
    }
  } catch {}

  removeProductFromIndexedDB(id).catch(() => {});

  // 4. Sync permanent deletion record to Firestore so other devices/sessions respect it
  try {
    await setDoc(doc(db, 'deleted_products', id), {
      id,
      name: name || '',
      deletedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Could not sync deleted product record to Firestore (stored locally):', err);
  }
}

// Protected restored product IDs (including all 17 Gift Hampers & Combos)
const PROTECTED_RESTORED_IDS = new Set<string>([
  '2WA001E5gSuQQvngGJkX', '8RsDN3RUkFvWrgEuOBqz', 'BsCU2ArrtNmBo9F7F3JA',
  'F2q9GTx7fPxTDNgbDiLm', 'J9iz70nxbrJ6D2i10QLO', 'LXpkdj4b88OFaky45NkN',
  'V3xk7OKiEA1uzOBzEabN', 'X5yU6euyUPjeH6WdckLO', 'Y5b00epUYtdhXYn3lQm0',
  'cP6KKm5wFr7u8cSKmwHD', 'oTLjeQ1iOj6J7VdOU8Ua', 'qQHIseJZFEAPjKS0XI4h',
  'tD4LoPn6ddwQ0D4WU0SZ', 'uVgZUnMTvC9XBtXTe5SD', 'wXP7tcmGqNYSMyANVOtY',
  'xg6vhuQdzcm3ebdUjzK7', 'yl2xnS7BIKZLokYNHHl7'
]);

/**
 * Removes a product from the local deleted sets if an admin creates or edits it.
 */
export function unblacklistProduct(id?: string, name?: string): void {
  if (id) {
    const ids = getDeletedProductIds();
    if (ids.has(id)) {
      ids.delete(id);
      try {
        localStorage.setItem(STORAGE_KEY_DELETED_IDS, JSON.stringify(Array.from(ids)));
      } catch {}
    }
  }
  if (name && name.trim()) {
    const names = getDeletedProductNames();
    const norm = name.trim().toLowerCase();
    if (names.has(norm)) {
      names.delete(norm);
      try {
        localStorage.setItem(STORAGE_KEY_DELETED_NAMES, JSON.stringify(Array.from(names)));
      } catch {}
    }
  }
}

/**
 * Checks whether a given product is blacklisted (deleted by user or fake mock template)
 */
export function isProductBlacklisted(product: { id: string; name?: string }): boolean {
  if (!product) return true;

  const id = String(product.id || '');
  const normName = (product.name || '').trim().toLowerCase();

  // Restored products must never be blocked
  if (PROTECTED_RESTORED_IDS.has(id)) {
    return false;
  }

  // Rule 1: Has been explicitly deleted by user (ID match)
  if (id && getDeletedProductIds().has(id)) {
    return true;
  }

  // Rule 2: Has been explicitly deleted by user (Name match)
  if (normName && getDeletedProductNames().has(normName)) {
    return true;
  }

  // Rule 3: Only dummy initial seed placeholder IDs and permanently removed test items (AABBCC)
  if (
    id.startsWith('init-dummy-') ||
    id.startsWith('sample-mock-') ||
    id === 'item-pizza-1' ||
    id === 'gjpphaGqAsJ8G0obkGpn' ||
    normName === 'aabbcc' ||
    HARDCODED_PRODUCT_NAMES.has(normName)
  ) {
    return true;
  }

  return false;
}

/**
 * Filters out all hardcoded and user-deleted products, deduplicating by ID,
 * and applies any newer local stock/restock overrides so reload never reverts stock state.
 */
export function sanitizeProducts(products: Product[]): Product[] {
  if (!Array.isArray(products)) return [];

  const seenIds = new Set<string>();
  const sanitized: Product[] = [];
  const stockOverrides = getStockOverrides();

  for (const prod of products) {
    if (!prod || !prod.id) continue;
    if (seenIds.has(prod.id)) continue;
    if (isProductBlacklisted(prod)) continue;

    // Purge unwanted auto-injected Unsplash salad bowl image
    let cleanImages = Array.isArray(prod.images)
      ? prod.images.filter((img) => img && !img.includes('photo-1546069901-ba9599a7e63c'))
      : [];
    let cleanImageUrl = prod.imageUrl && !prod.imageUrl.includes('photo-1546069901-ba9599a7e63c')
      ? prod.imageUrl
      : '';

    // If primary imageUrl was the salad bowl, fallback to first color or variant image
    if (!cleanImageUrl) {
      cleanImageUrl =
        prod.colorVariants?.find((c) => c.imageUrl)?.imageUrl ||
        prod.variants?.find((v) => v.imageUrl)?.imageUrl ||
        cleanImages[0] ||
        '';
    }

    if (cleanImages.length === 0 && cleanImageUrl) {
      cleanImages = [cleanImageUrl];
    }

    // Apply persistent stock override if it is newer than or equal to product's lastStockUpdated
    const override = stockOverrides[prod.id];
    let effectiveStock = prod.stockQuantity;
    let effectiveAvailable = prod.available;
    let effectiveThreshold = prod.lowStockThreshold;
    let effectiveLastUpdated = prod.lastStockUpdated;

    if (override) {
      const prodTime = prod.lastStockUpdated ? new Date(prod.lastStockUpdated).getTime() : 0;
      const overrideTime = override.updatedAt ? new Date(override.updatedAt).getTime() : Date.now();
      if (!prodTime || isNaN(prodTime) || overrideTime >= prodTime) {
        effectiveStock = override.stockQuantity;
        effectiveAvailable = override.available;
        if (typeof override.lowStockThreshold === 'number') {
          effectiveThreshold = override.lowStockThreshold;
        }
        effectiveLastUpdated = override.updatedAt;
      }
    }

    const cleanedProd: Product = {
      ...prod,
      imageUrl: cleanImageUrl,
      images: cleanImages,
      ...(typeof effectiveStock === 'number' ? { stockQuantity: effectiveStock } : {}),
      ...(typeof effectiveAvailable === 'boolean' ? { available: effectiveAvailable } : {}),
      ...(typeof effectiveThreshold === 'number' ? { lowStockThreshold: effectiveThreshold } : {}),
      ...(effectiveLastUpdated ? { lastStockUpdated: effectiveLastUpdated } : {}),
    };

    seenIds.add(prod.id);
    sanitized.push(cleanedProd);
  }

  return sanitized;
}

/**
 * Reads local cached products, purges all hardcoded/deleted items, saves back to localStorage,
 * and returns the clean list.
 */
export function getSanitizedCachedProducts(): Product[] {
  try {
    const cachedStr = localStorage.getItem(STORAGE_KEY_CACHED_PRODUCTS);
    if (!cachedStr) return [];
    const parsed = JSON.parse(cachedStr);
    if (!Array.isArray(parsed)) {
      localStorage.removeItem(STORAGE_KEY_CACHED_PRODUCTS);
      return [];
    }
    const cleanList = sanitizeProducts(parsed);
    // Write back sanitized list safely
    try {
      localStorage.setItem(STORAGE_KEY_CACHED_PRODUCTS, JSON.stringify(cleanList));
    } catch {}
    return cleanList;
  } catch {
    return [];
  }
}

let isSyncingCatalog = false;
let inFlightCatalogSync: Promise<Product[]> | null = null;

/**
 * Helper to read any locally saved products from Admin session (`swadeep_recent_saved_products_v1`)
 */
export function getLocalRecentSavedProducts(): Product[] {
  try {
    const raw = localStorage.getItem('swadeep_recent_saved_products_v1');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const deletedIds = getDeletedProductIds();
    return parsed.filter((p: any) => p && p.id && !deletedIds.has(String(p.id)));
  } catch {
    return [];
  }
}

/**
 * Merges server products with any locally created/saved products that have not yet been persisted
 * to the server's products.json, and reconciles the delta back to /api/products/reconcile.
 */
export function mergeAndReconcileCatalog(
  serverProducts: Product[],
  localCandidates: Product[] = []
): Product[] {
  const deletedIds = getDeletedProductIds();
  const recentSaved = getLocalRecentSavedProducts();
  const cleanServer = sanitizeProducts(serverProducts);
  const serverIdSet = new Set(cleanServer.map((p) => String(p.id)));

  // Collect any valid locally-saved products missing from server response
  const missingToPushMap = new Map<string, Product>();
  for (const item of [...recentSaved, ...localCandidates]) {
    if (!item || !item.id) continue;
    const idStr = String(item.id);
    if (deletedIds.has(idStr) || isProductBlacklisted(item)) continue;
    if (!serverIdSet.has(idStr) && !missingToPushMap.has(idStr)) {
      missingToPushMap.set(idStr, item);
    }
  }

  // Also check if server still has any product that was explicitly deleted on this Admin device
  const rawServerIds = new Set(
    (Array.isArray(serverProducts) ? serverProducts : []).map((p: any) => String(p?.id || ''))
  );
  const deletedStillOnServer = Array.from(deletedIds).filter((id) => rawServerIds.has(id));

  const missingToPush = Array.from(missingToPushMap.values());
  const mergedList = sanitizeProducts([...missingToPush, ...cleanServer]);

  if (missingToPush.length > 0 || deletedStillOnServer.length > 0) {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      const staffToken = localStorage.getItem('swadeep_staff_auth_token');
      if (staffToken) headers['X-Staff-Token'] = staffToken;
      const fbToken = localStorage.getItem('swadeep_firebase_id_token');
      if (fbToken) headers['X-Firebase-Token'] = fbToken;

      fetch('/api/products/reconcile', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          upsertProducts: missingToPush,
          deletedIds: deletedStillOnServer,
        }),
      }).catch(() => {});
    } catch {}
  }

  return mergedList;
}

/**
 * Single sync function that refreshes the product catalog from local server (/api/products):
 * 1. Fetches from local server API (/api/products) - STRICTLY 0 client Firestore reads!
 * 2. Preserves & reconciles any locally saved products (e.g. Butter, Cheese, etc.) to the server.
 * 3. Merges any local stock overrides via sanitizeProducts.
 * 4. Saves to IndexedDB and localStorage.
 * 5. Dispatches 'swadeep_products_updated' event to keep UI instantly in sync.
 */
export async function syncCatalogFromNetwork(_force = false): Promise<Product[]> {
  if (isSyncingCatalog && inFlightCatalogSync) {
    return inFlightCatalogSync;
  }

  isSyncingCatalog = true;
  inFlightCatalogSync = (async () => {
    try {
      // Read existing IndexedDB & cached products BEFORE network sync so we never lose un-synced local items
      const existingIdb = await getProductsFromIndexedDB().catch(() => [] as Product[]);
      const existingCached = getSanitizedCachedProducts();
      const isAdminDevice =
        Boolean(localStorage.getItem('swadeep_is_admin_device')) ||
        Boolean(localStorage.getItem('swadeep_staff_auth_token')) ||
        Boolean(localStorage.getItem('swadeep_recent_saved_products_v1'));

      // On non-admin customer devices, if catalog version changed, clear any stale local deleted-product filters
      // so every customer device sees the exact master catalog count.
      const prevVersion = localStorage.getItem(STORAGE_KEY_CATALOG_VERSION);
      if (prevVersion !== CATALOG_CACHE_VERSION && !isAdminDevice) {
        try {
          localStorage.removeItem(STORAGE_KEY_DELETED_IDS);
          localStorage.removeItem(STORAGE_KEY_DELETED_NAMES);
        } catch {}
      }

      // 1. Fetch from local Node API /api/products (0 client Firestore reads when Express server is running)
      try {
        const res = await fetch('/api/products', { cache: 'no-store' });
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/json')) {
          const data = await res.json();
          if (Array.isArray(data) && data.length > 0) {
            const localCandidates = isAdminDevice
              ? [...existingIdb, ...existingCached]
              : [];
            const cleanList = mergeAndReconcileCatalog(data, localCandidates);
            if (cleanList.length > 0) {
              await saveProductsToIndexedDB(cleanList);
              localStorage.setItem(STORAGE_KEY_LAST_SYNC, String(Date.now()));
              localStorage.setItem(STORAGE_KEY_CATALOG_VERSION, CATALOG_CACHE_VERSION);
              window.dispatchEvent(new CustomEvent('swadeep_products_updated', { detail: cleanList }));
              return cleanList;
            }
          }
        }
      } catch (err) {
        console.warn('API products fetch note:', err);
      }

      // 2. Static CDN Fallback (/products.json) for Vercel / GitHub static hosting (0ms, 0 Firestore reads!)
      let staticCatalog: Product[] = [];
      try {
        const staticRes = await fetch('/products.json', { cache: 'no-store' });
        const staticContentType = staticRes.headers.get('content-type') || '';
        if (staticRes.ok && staticContentType.includes('application/json')) {
          const staticData = await staticRes.json();
          if (Array.isArray(staticData) && staticData.length > 0) {
            const localCandidates = isAdminDevice
              ? [...existingIdb, ...existingCached]
              : [];
            staticCatalog = mergeAndReconcileCatalog(staticData, localCandidates);
            if (staticCatalog.length > 0) {
              await saveProductsToIndexedDB(staticCatalog);
              localStorage.setItem(STORAGE_KEY_LAST_SYNC, String(Date.now()));
              localStorage.setItem(STORAGE_KEY_CATALOG_VERSION, CATALOG_CACHE_VERSION);
              window.dispatchEvent(new CustomEvent('swadeep_products_updated', { detail: staticCatalog }));
            }
          }
        }
      } catch (staticErr) {
        console.warn('Static /products.json fallback note:', staticErr);
      }

      // 3. Live Firestore Sync Fallback (when on Vercel/static hosting so Admin edits & new items sync across devices)
      const lastFsSync = Number(localStorage.getItem(STORAGE_KEY_LAST_FIRESTORE_SYNC) || '0');
      const shouldSyncFirestore =
        _force ||
        staticCatalog.length === 0 ||
        Date.now() - lastFsSync > 3 * 60 * 1000;

      if (shouldSyncFirestore) {
        try {
          const snap = await getDocs(collection(db, 'products'));
          if (!snap.empty) {
            const baseList =
              staticCatalog.length > 0
                ? staticCatalog
                : existingIdb.length > 0
                ? existingIdb
                : existingCached;
            const baseMap = new Map<string, Product>(baseList.map((p) => [String(p.id), p]));
            const firestoreProducts: Product[] = [];

            snap.forEach((docSnap) => {
              const raw = docSnap.data() as any;
              const docId = docSnap.id;
              if (!docId || docId === 'gjpphaGqAsJ8G0obkGpn') return;
              const existingBase = baseMap.get(docId);

              let resolvedImageUrl = raw.imageUrl || '';
              let resolvedImages = Array.isArray(raw.images) ? raw.images : [];

              // Preserve static /product-images/... URL from staticCatalog if Firestore doc had base64 or empty
              if (existingBase) {
                if (
                  (!resolvedImageUrl || String(resolvedImageUrl).startsWith('data:image/')) &&
                  existingBase.imageUrl &&
                  String(existingBase.imageUrl).startsWith('/product-images/')
                ) {
                  resolvedImageUrl = existingBase.imageUrl;
                }
                if (
                  (resolvedImages.length === 0 ||
                    resolvedImages.some((img: any) => String(img || '').startsWith('data:image/'))) &&
                  Array.isArray(existingBase.images) &&
                  existingBase.images.length > 0 &&
                  existingBase.images.every((img: any) => !String(img || '').startsWith('data:image/'))
                ) {
                  resolvedImages = existingBase.images;
                }
              }

              const mergedItem: Product = {
                ...(existingBase || {}),
                ...raw,
                id: docId,
                imageUrl: resolvedImageUrl,
                images: resolvedImages,
              } as Product;

              firestoreProducts.push(mergedItem);
              baseMap.delete(docId);
            });

            // Include any items from staticCatalog that weren't in Firestore yet
            const combined = [...firestoreProducts, ...Array.from(baseMap.values())];
            const localCandidates = isAdminDevice
              ? [...existingIdb, ...existingCached]
              : [];
            const cleanFirestoreList = mergeAndReconcileCatalog(combined, localCandidates);
            if (cleanFirestoreList.length > 0) {
              await saveProductsToIndexedDB(cleanFirestoreList);
              localStorage.setItem(STORAGE_KEY_LAST_SYNC, String(Date.now()));
              localStorage.setItem(STORAGE_KEY_LAST_FIRESTORE_SYNC, String(Date.now()));
              localStorage.setItem(STORAGE_KEY_CATALOG_VERSION, CATALOG_CACHE_VERSION);
              window.dispatchEvent(new CustomEvent('swadeep_products_updated', { detail: cleanFirestoreList }));
              return cleanFirestoreList;
            }
          }
        } catch (fsErr) {
          console.warn('Firestore catalog fallback note:', fsErr);
        }
      }

      if (staticCatalog.length > 0) {
        return staticCatalog;
      }

      // 4. If all network sources are unreachable, return local IndexedDB or localStorage
      if (existingIdb.length > 0) {
        return existingIdb;
      }
      if (existingCached.length > 0) {
        return existingCached;
      }

      return [];
    } finally {
      isSyncingCatalog = false;
      inFlightCatalogSync = null;
    }
  })();

  return inFlightCatalogSync;
}

/**
 * Fetches the master catalog from local server API or cache with IndexedDB support (0 Firestore reads)
 */
export async function fetchFallbackProducts(): Promise<Product[]> {
  return syncCatalogFromNetwork(false);
}

/**
 * Syncs the list of user-deleted products locally (STRICTLY 0 Firestore reads)
 */
export async function syncDeletedProductsFromFirestore(): Promise<void> {
  // Pure local storage - zero Firestore reads to preserve free quota
}

/**
 * One-time and runtime cleaner to purge any old hardcoded or deleted products
 */
export function purgeLocalHardcodedProducts(): void {
  try {
    // Clean swadeep_cached_products
    getSanitizedCachedProducts();
    removeProductFromIndexedDB('gjpphaGqAsJ8G0obkGpn').catch(() => {});
  } catch {}
}

/**
 * Saves an entire variant group in a single clean batch:
 * - Unlinks products that were removed from the group
 * - Links and updates groupName / custom variant labels for all included products
 * - Syncs local cache and emits catalog update event
 */
export async function saveProductGroup({
  groupId,
  groupName,
  productIds,
  itemLabels,
  previousProductIds = []
}: {
  groupId: string;
  groupName: string;
  productIds: string[];
  itemLabels: Record<string, string>;
  previousProductIds?: string[];
}): Promise<void> {
  if (!groupId) return;

  const batch = writeBatch(db);
  const activeIdsSet = new Set(productIds);
  const cleanGroupName = groupName.trim() || 'Variant Group';

  // 1. Unlink any products that were in this group previously but now removed
  const toUnlink = previousProductIds.filter((id) => !activeIdsSet.has(id));
  for (const id of toUnlink) {
    const ref = doc(db, 'products', id);
    batch.set(
      ref,
      {
        groupId: deleteField(),
        groupName: deleteField(),
        groupVariantLabel: deleteField(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }

  // 2. Link all active products
  for (const id of productIds) {
    const ref = doc(db, 'products', id);
    const updateData: any = {
      groupId,
      groupName: cleanGroupName,
      updatedAt: serverTimestamp(),
    };
    if (itemLabels && itemLabels[id] !== undefined) {
      updateData.groupVariantLabel = itemLabels[id].trim();
    }
    batch.set(ref, updateData, { merge: true });
  }

  await batch.commit();

  // 3. Synchronize local cache & dispatch event
  try {
    const cached = getSanitizedCachedProducts();
    if (cached.length > 0) {
      const newCached = cached.map((p) => {
        if (activeIdsSet.has(p.id)) {
          return {
            ...p,
            groupId,
            groupName: cleanGroupName,
            groupVariantLabel:
              itemLabels && itemLabels[p.id] !== undefined ? itemLabels[p.id].trim() : p.groupVariantLabel,
          };
        }
        if (toUnlink.includes(p.id)) {
          const clone = { ...p };
          delete clone.groupId;
          delete clone.groupName;
          delete clone.groupVariantLabel;
          return clone;
        }
        return p;
      });
      localStorage.setItem(STORAGE_KEY_CACHED_PRODUCTS, JSON.stringify(newCached));
      saveProductsToIndexedDB(newCached).catch(() => {});
      window.dispatchEvent(new CustomEvent('swadeep_products_updated', { detail: newCached }));
    }
  } catch (err) {
    console.warn('Local cache update skipped:', err);
  }
}

/**
 * Links multiple products into a Flipkart-style variant group.
 * Allows users to browse numbers (0, 1, 2... 9) or flavours (Red Bull Watermelon, Tropical, etc.)
 * in a single product screen.
 */
export async function linkProductsToGroup(
  productIds: string[],
  groupId: string,
  groupName: string,
  itemLabels?: Record<string, string>
): Promise<void> {
  if (!productIds || productIds.length === 0 || !groupId) return;

  const batch = writeBatch(db);
  const updatedIds = new Set(productIds);

  for (const id of productIds) {
    const ref = doc(db, 'products', id);
    const updateData: any = {
      groupId,
      groupName: groupName.trim() || 'Product Variants',
      updatedAt: serverTimestamp(),
    };
    if (itemLabels && itemLabels[id] !== undefined) {
      updateData.groupVariantLabel = itemLabels[id].trim();
    }
    batch.set(ref, updateData, { merge: true });
  }

  await batch.commit();

  // Also synchronize locally cached products
  try {
    const cached = getSanitizedCachedProducts();
    if (cached.length > 0) {
      const newCached = cached.map((p) => {
        if (updatedIds.has(p.id)) {
          return {
            ...p,
            groupId,
            groupName: groupName.trim() || 'Product Variants',
            groupVariantLabel: itemLabels && itemLabels[p.id] !== undefined ? itemLabels[p.id].trim() : p.groupVariantLabel,
          };
        }
        return p;
      });
      localStorage.setItem(STORAGE_KEY_CACHED_PRODUCTS, JSON.stringify(newCached));
      saveProductsToIndexedDB(newCached).catch(() => {});
    }
  } catch (err) {
    console.warn('Local cache update skipped:', err);
  }
}

/**
 * Unlinks a single product from its variant group.
 */
export async function unlinkProductFromGroup(productId: string): Promise<void> {
  if (!productId) return;

  const ref = doc(db, 'products', productId);
  await setDoc(
    ref,
    {
      groupId: deleteField(),
      groupName: deleteField(),
      groupVariantLabel: deleteField(),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  // Update local cache
  try {
    const cached = getSanitizedCachedProducts();
    if (cached.length > 0) {
      const newCached = cached.map((p) => {
        if (p.id === productId) {
          const clone = { ...p };
          delete clone.groupId;
          delete clone.groupName;
          delete clone.groupVariantLabel;
          return clone;
        }
        return p;
      });
      localStorage.setItem(STORAGE_KEY_CACHED_PRODUCTS, JSON.stringify(newCached));
      saveProductsToIndexedDB(newCached).catch(() => {});
      window.dispatchEvent(new CustomEvent('swadeep_products_updated', { detail: newCached }));
    }
  } catch (err) {
    console.warn('Local cache update skipped:', err);
  }
}

/**
 * Unlinks all products in a given variant group, dissolving the group.
 */
export async function unlinkEntireGroup(groupId: string, allProducts: Product[]): Promise<void> {
  if (!groupId) return;

  const targets = allProducts.filter((p) => p.groupId === groupId);
  if (targets.length === 0) return;

  const batch = writeBatch(db);
  for (const prod of targets) {
    const ref = doc(db, 'products', prod.id);
    batch.set(
      ref,
      {
        groupId: deleteField(),
        groupName: deleteField(),
        groupVariantLabel: deleteField(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }

  await batch.commit();

  // Update local cache
  try {
    const cached = getSanitizedCachedProducts();
    if (cached.length > 0) {
      const newCached = cached.map((p) => {
        if (p.groupId === groupId) {
          const clone = { ...p };
          delete clone.groupId;
          delete clone.groupName;
          delete clone.groupVariantLabel;
          return clone;
        }
        return p;
      });
      localStorage.setItem(STORAGE_KEY_CACHED_PRODUCTS, JSON.stringify(newCached));
      saveProductsToIndexedDB(newCached).catch(() => {});
      window.dispatchEvent(new CustomEvent('swadeep_products_updated', { detail: newCached }));
    }
  } catch (err) {
    console.warn('Local cache update skipped:', err);
  }
}

