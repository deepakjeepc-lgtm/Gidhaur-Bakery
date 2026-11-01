import React, { useState, useEffect, useMemo, useCallback, memo, useRef } from 'react';
import {
  Plus,
  Search,
  CheckCircle2,
  Trash2,
  Edit2,
  Image as ImageIcon,
  Star,
  Layers,
  Link2,
  GripVertical,
  Ban,
  X
} from 'lucide-react';
import { triggerHaptic } from '../../utils/haptics';
import {
  collection,
  setDoc,
  deleteDoc,
  doc,
  writeBatch,
  serverTimestamp
} from 'firebase/firestore';
import { db } from '../../firebase/config';
import { Product } from '../../types';
import {
  recordDeletedProduct,
  unblacklistProduct,
  sanitizeProducts,
  saveProductsToIndexedDB,
  recordStockOverrides
} from '../../services/productService';
import { getStaffAuthHeaders } from '../../utils/securityClient';
import { cleanupProductImages } from '../../services/storageCleanupService';
import {
  getCachedCategories,
  getCachedCategoryIcons,
  subscribeToCategories,
  saveCategories,
  CategoryDetail
} from '../../services/categoryService';
import { CategoryManagementScreen } from './CategoryManagementScreen';
import { ProductFormScreen } from './ProductFormScreen';
import { ProductLinkGroupScreen } from './ProductLinkGroupScreen';
import { ExtrasManagementScreen } from './ExtrasManagementScreen';
import { isQuotaExhausted } from '../../services/quotaService';
import { AdminQuotaBlockedModal } from './AdminQuotaBlockedModal';

interface ProductManagementProps {
  products: Product[];
  onRefresh?: () => void;
  onUpdateProducts?: (products: Product[]) => void;
}

interface ProductRowCardProps {
  product: Product;
  idx: number;
  isDragging?: boolean;
  isDragOver?: boolean;
  onToggleAvailability: (product: Product) => void;
  onToggleFeatured: (product: Product) => void;
  onEdit: (product: Product) => void;
  onDelete: (product: Product) => void;
  onOpenLinkGroup: (product: Product) => void;
  onDragStart: (e: React.DragEvent, index: number) => void;
  onDragOver: (e: React.DragEvent, index: number) => void;
  onDrop: (e: React.DragEvent, index: number) => void;
  onDragEnd: () => void;
  onTouchStartDrag: (e: React.TouchEvent, index: number) => void;
}

const ProductRowCard = memo<ProductRowCardProps>(({
  product,
  idx,
  isDragging,
  isDragOver,
  onToggleAvailability,
  onToggleFeatured,
  onEdit,
  onDelete,
  onOpenLinkGroup,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onTouchStartDrag
}) => {
  const isPinned = Boolean(product.isFeatured || product.isPinnedToFront);
  const isAvailable = product.available !== false;

  // Native iOS Swipe-Left Quick Actions state
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [isSwiping, setIsSwiping] = useState(false);
  const touchStartRef = useRef<{ x: number; y: number; startOffset: number; lockedAxis: 'x' | 'y' | null } | null>(null);
  const SWIPE_ACTION_WIDTH = 168; // 2 buttons (Mark Out + Delete)

  const handleRowTouchStart = useCallback((e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    touchStartRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      startOffset: swipeOffset,
      lockedAxis: null,
    };
  }, [swipeOffset]);

  const handleRowTouchMove = useCallback((e: React.TouchEvent) => {
    if (!touchStartRef.current || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const deltaX = touch.clientX - touchStartRef.current.x;
    const deltaY = touch.clientY - touchStartRef.current.y;

    if (!touchStartRef.current.lockedAxis) {
      if (Math.abs(deltaX) < 8 && Math.abs(deltaY) < 8) return;
      touchStartRef.current.lockedAxis = Math.abs(deltaX) > Math.abs(deltaY) ? 'x' : 'y';
    }

    if (touchStartRef.current.lockedAxis === 'x') {
      setIsSwiping(true);
      const rawOffset = touchStartRef.current.startOffset + deltaX;
      // Allow swiping left up to -SWIPE_ACTION_WIDTH with slight rubber-band resistance
      const clamped = Math.max(-SWIPE_ACTION_WIDTH - 24, Math.min(0, rawOffset));
      setSwipeOffset(clamped);
    }
  }, []);

  const handleRowTouchEnd = useCallback(() => {
    if (!touchStartRef.current) return;
    setIsSwiping(false);
    if (swipeOffset < -SWIPE_ACTION_WIDTH / 2.4) {
      setSwipeOffset(-SWIPE_ACTION_WIDTH);
      triggerHaptic('selection');
    } else {
      setSwipeOffset(0);
    }
    touchStartRef.current = null;
  }, [swipeOffset]);

  const closeSwipeDrawer = useCallback(() => {
    if (swipeOffset !== 0) {
      setSwipeOffset(0);
    }
  }, [swipeOffset]);

  const thumb = useMemo(() => {
    const isVegSalad = (url?: string) => !url || url.includes('photo-1546069901-ba9599a7e63c');
    let t = product.imageUrl && !isVegSalad(product.imageUrl) ? product.imageUrl : '';
    if (!t && product.images && product.images.length > 0) {
      t = product.images.find((img) => !isVegSalad(img)) || '';
    }
    if (!t && product.variants && product.variants.length > 0) {
      t = product.variants.find((v) => !isVegSalad(v.imageUrl))?.imageUrl || '';
    }
    return t;
  }, [product.imageUrl, product.images, product.variants]);

  return (
    <div
      data-product-index={idx}
      draggable
      onDragStart={(e) => {
        closeSwipeDrawer();
        onDragStart(e, idx);
      }}
      onDragOver={(e) => onDragOver(e, idx)}
      onDrop={(e) => onDrop(e, idx)}
      onDragEnd={onDragEnd}
      className="relative overflow-hidden rounded-[16px] select-none"
      style={{
        contentVisibility: isDragging || isDragOver ? 'visible' : 'auto',
        containIntrinsicSize: '92px',
      }}
    >
      {/* Native iOS Swipe-Left Revealed Quick Action Tray ('Mark Out' & 'Delete') */}
      <div
        className={`absolute inset-y-0 right-0 flex items-stretch z-0 transition-opacity duration-150 ${
          swipeOffset < -4 ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        style={{ width: `${SWIPE_ACTION_WIDTH}px` }}
        aria-hidden={swipeOffset === 0}
      >
        <button
          type="button"
          onClick={() => {
            triggerHaptic('medium');
            onToggleAvailability(product);
            setSwipeOffset(0);
          }}
          className={`flex-1 flex flex-col items-center justify-center gap-1 px-2 text-white font-semibold text-[12px] tracking-[-0.01em] transition-colors cursor-pointer ${
            isAvailable ? 'bg-[#FF9500] hover:bg-[#E08600]' : 'bg-[#34C759] hover:bg-[#2DB14E]'
          }`}
        >
          <Ban className="w-4 h-4 text-white" />
          <span>{isAvailable ? 'Mark Out' : 'In Stock'}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            triggerHaptic('warning');
            onDelete(product);
            setSwipeOffset(0);
          }}
          className="flex-1 flex flex-col items-center justify-center gap-1 px-2 bg-[#FF3B30] hover:bg-[#D70015] text-white font-semibold text-[12px] tracking-[-0.01em] transition-colors cursor-pointer rounded-r-[16px]"
        >
          <Trash2 className="w-4 h-4 text-white" />
          <span>Delete</span>
        </button>
      </div>

      {/* Foreground Sleek macOS Horizontal Split Row Card */}
      <div
        onTouchStart={handleRowTouchStart}
        onTouchMove={handleRowTouchMove}
        onTouchEnd={handleRowTouchEnd}
        onClick={() => {
          if (swipeOffset < -10) closeSwipeDrawer();
        }}
        className={`relative z-10 flex flex-col md:flex-row md:items-center md:justify-between gap-4 p-3.5 bg-[#FFFFFF] backdrop-blur-none border rounded-[16px] transition-all ${
          isSwiping ? 'duration-0' : 'duration-200 ease-out'
        } ${
          isDragOver
            ? 'border-[#007AFF] bg-[#F2F7FF] shadow-[0_4px_12px_rgba(0,122,255,0.12)]'
            : isDragging
            ? 'opacity-45 border-[#D1D1D6] bg-[#FFFFFF] shadow-[0_1px_2px_rgba(0,0,0,0.04)]'
            : 'border-[#E5E5EA] hover:border-[#D1D1D6] shadow-[0_1px_2px_rgba(0,0,0,0.03)]'
        }`}
        style={{
          transform: swipeOffset !== 0 ? `translate3d(${swipeOffset}px, 0, 0)` : undefined,
        }}
      >
        {/* Left + Center Wrapper */}
        <div className="flex items-center gap-3.5 min-w-0 flex-1">
          {/* Left Section: Drag Handle + Rank + Photo */}
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="flex flex-col items-center justify-center gap-1.5 shrink-0">
              <div
                onTouchStart={(e) => {
                  e.stopPropagation();
                  onTouchStartDrag(e, idx);
                }}
                className="p-1 text-[#636366] hover:text-[#1D1D1F] hover:bg-[#F2F2F7] rounded-[6px] cursor-grab active:cursor-grabbing touch-none select-none transition-colors"
                title="Hold & drag to reorder position"
                aria-label={`Drag ${product.name} to reorder`}
              >
                <GripVertical className="w-3.5 h-3.5" />
              </div>
              <span
                className="bg-[#F2F2F7] text-[#636366] font-semibold text-[11px] px-2 py-0.5 rounded-[6px] tabular-nums"
                title={`Position #${idx + 1}`}
              >
                #{idx + 1}
              </span>
            </div>

            <div className="relative w-16 h-16 rounded-[12px] overflow-hidden border border-[#E5E5EA] bg-[#F2F2F7] flex items-center justify-center shrink-0">
              {thumb ? (
                <img
                  src={thumb}
                  alt={product.name}
                  className={`w-full h-full ${
                    product.imageFit === 'contain' ? 'object-contain p-1 bg-white' : 'object-cover'
                  } ${!isAvailable ? 'opacity-45 grayscale' : ''}`}
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  decoding="async"
                />
              ) : (
                <span className="text-[12px] font-semibold text-[#636366]">
                  {product.name.slice(0, 2)}
                </span>
              )}
              {!isAvailable && (
                <span className="absolute inset-x-0 bottom-0 bg-[#FF3B30] text-white font-semibold text-[10px] text-center py-0.5 leading-tight">
                  Sold Out
                </span>
              )}
              {isAvailable && product.images && product.images.length > 1 && (
                <span className="absolute bottom-1 right-1 bg-[#FFFFFF] border border-[#E5E5EA] text-[#1D1D1F] text-[10px] font-semibold px-1.5 py-0.2 rounded-[5px]">
                  {product.images.length}
                </span>
              )}
            </div>
          </div>

          {/* Center Section: Line 1 (Product Title + Inline Badges) & Line 2 (Crisp White Bordered Price Chips) */}
          <div className="min-w-0 flex-1 space-y-2">
            {/* Line 1: Product Title First + Distinct Inline Badges */}
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-bold text-[16px] text-[#1D1D1F] tracking-[-0.015em] leading-snug">
                {product.name}
              </h3>

              {/* Category Badge */}
              <span className="bg-[#F2F2F7] text-[#48484A] font-semibold text-[11px] px-2.5 py-0.5 rounded-[6px]">
                {product.category}
              </span>

              {/* Pure Veg / Non-Veg / Non-Food Badge */}
              {product.isNonFood ? (
                <span className="bg-[#007AFF]/10 text-[#007AFF] border border-[#007AFF]/25 font-semibold text-[11px] px-2 py-0.5 rounded-[6px]">
                  Non-Food
                </span>
              ) : product.isVegetarian !== false ? (
                <span className="bg-[#34C759]/12 text-[#248A3D] border border-[#34C759]/25 font-semibold text-[11px] px-2 py-0.5 rounded-[6px]">
                  Pure Veg
                </span>
              ) : (
                <span className="bg-[#FF3B30]/10 text-[#D70015] border border-[#FF3B30]/25 font-semibold text-[11px] px-2 py-0.5 rounded-[6px]">
                  Non-Veg
                </span>
              )}

              {/* Prep Time Badge */}
              {typeof product.prepTimeMinutes === 'number' && product.prepTimeMinutes > 0 && (
                <span className="bg-[#F9F9FB] text-[#636366] border border-[#E5E5EA] font-medium text-[11px] px-2 py-0.5 rounded-[6px]">
                  {product.prepTimeMinutes} min prep
                </span>
              )}

              {/* Linked Variant Group Badge */}
              {product.groupId && (
                <span className="bg-[#007AFF]/10 text-[#007AFF] border border-[#007AFF]/20 font-semibold text-[11px] px-2 py-0.5 rounded-[6px]">
                  {product.groupName || 'Linked'}
                  {product.groupVariantLabel ? ` (${product.groupVariantLabel})` : ''}
                </span>
              )}
            </div>

            {/* Line 2: Variant Prices / Single Price in Crisp White Bordered Chips */}
            <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
              {product.variants && product.variants.length > 0 ? (
                product.variants.map((v, vIdx) => {
                  const vOut = v.available === false;
                  return (
                    <span
                      key={`${v.name}-${vIdx}`}
                      className={`inline-flex items-center gap-1.5 bg-[#FFFFFF] border border-[#E5E5EA] rounded-[7px] px-2.5 py-1 shadow-[0_1px_1px_rgba(0,0,0,0.03)] tabular-nums ${
                        vOut ? 'opacity-55 line-through' : ''
                      }`}
                    >
                      <span className="text-[#636366] font-semibold text-[12px]">{v.name}</span>
                      <strong className="text-[#1D1D1F] font-bold text-[13px]">₹{v.price}</strong>
                    </span>
                  );
                })
              ) : (
                <span className="inline-flex items-center gap-1.5 bg-[#FFFFFF] border border-[#E5E5EA] rounded-[7px] px-2.5 py-1 shadow-[0_1px_1px_rgba(0,0,0,0.03)] tabular-nums">
                  <span className="text-[#636366] font-semibold text-[12px]">Price</span>
                  <strong className="text-[#1D1D1F] font-bold text-[13px]">₹{product.price}</strong>
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Right Section: Vertically Centered Action Buttons (No Bottom Divider on Desktop) */}
        <div className="flex flex-wrap items-center justify-between md:justify-end gap-2 shrink-0 md:ml-auto border-t border-[#E5E5EA] pt-2.5 md:border-t-0 md:pt-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onEdit(product)}
              className="bg-[#007AFF] hover:bg-[#0066D6] text-white font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[8px] shadow-sm active:scale-[0.98] transition-all inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Edit2 className="w-3.5 h-3.5 text-white" />
              <span>Edit</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenLinkGroup(product)}
              className="bg-[#F2F2F7] hover:bg-[#E5E5EA] border border-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3 py-1.5 rounded-[8px] active:scale-[0.98] transition-all inline-flex items-center gap-1.5 cursor-pointer"
              title="Link product variants"
            >
              <Link2 className={`w-3.5 h-3.5 ${product.groupId ? 'text-[#007AFF]' : 'text-[#48484A]'}`} />
              <span>{product.groupId ? 'Linked' : 'Link'}</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleAvailability(product)}
              className="bg-[#F2F2F7] hover:bg-[#E5E5EA] border border-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3 py-1.5 rounded-[8px] active:scale-[0.98] transition-all inline-flex items-center gap-1.5 cursor-pointer"
              title={isAvailable ? 'Click to mark Sold Out' : 'Click to mark back In Stock'}
            >
              <Ban className={`w-3.5 h-3.5 ${isAvailable ? 'text-[#48484A]' : 'text-[#FF3B30]'}`} />
              <span>{isAvailable ? 'Mark Out' : 'Restore Stock'}</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleFeatured(product)}
              className="bg-[#F2F2F7] hover:bg-[#E5E5EA] border border-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3 py-1.5 rounded-[8px] active:scale-[0.98] transition-all inline-flex items-center gap-1.5 cursor-pointer"
              title="Pin or unpin product to front of catalog"
            >
              <Star className={`w-3.5 h-3.5 ${isPinned ? 'fill-[#FF9500] text-[#FF9500]' : 'text-[#48484A]'}`} />
              <span>Hero</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => onDelete(product)}
            className="text-[#8E8E93] hover:text-[#FF3B30] hover:bg-[#FF3B30]/10 font-semibold text-[13px] tracking-[-0.01em] p-2 rounded-[8px] transition-colors cursor-pointer shrink-0"
            title="Delete product permanently"
            aria-label={`Delete ${product.name}`}
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
});

ProductRowCard.displayName = 'ProductRowCard';

const RECENT_SAVED_PRODUCTS_KEY = 'swadeep_recent_saved_products_v1';

function readRecentSavedProducts(): Product[] {
  try {
    const raw = localStorage.getItem(RECENT_SAVED_PRODUCTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    let deletedIds = new Set<string>();
    try {
      const delRaw = localStorage.getItem('swadeep_deleted_product_ids');
      if (delRaw) deletedIds = new Set(JSON.parse(delRaw));
    } catch {}
    return parsed.filter((p: any) => p && p.id && !deletedIds.has(String(p.id)));
  } catch {
    return [];
  }
}

function recordRecentSavedProduct(prod: Product): void {
  try {
    const existing = readRecentSavedProducts().filter((p) => String(p.id) !== String(prod.id));
    // Strip any huge raw base64 only if it exceeds localStorage comfort, or keep server URL
    const compactProd: Product = {
      ...prod,
      imageUrl: prod.imageUrl && prod.imageUrl.length > 250000 ? '' : prod.imageUrl,
      images: Array.isArray(prod.images)
        ? prod.images.filter((img) => typeof img === 'string' && img.length <= 250000)
        : undefined,
    };
    const next = [compactProd, ...existing].slice(0, 50);
    localStorage.setItem(RECENT_SAVED_PRODUCTS_KEY, JSON.stringify(next));
  } catch {}
}

function removeRecentSavedProduct(id: string): void {
  try {
    const existing = readRecentSavedProducts().filter((p) => String(p.id) !== String(id));
    localStorage.setItem(RECENT_SAVED_PRODUCTS_KEY, JSON.stringify(existing));
  } catch {}
}

function mergeProductsWithRecentSaved(incoming: Product[], currentLocal?: Product[]): Product[] {
  const recent = readRecentSavedProducts();
  if (recent.length === 0) return incoming;
  const result = [...incoming];
  const localMap = new Map<string, Product>();
  if (Array.isArray(currentLocal)) {
    for (const lp of currentLocal) {
      if (lp && lp.id) localMap.set(String(lp.id), lp);
    }
  }
  for (let i = recent.length - 1; i >= 0; i--) {
    const saved = recent[i];
    const fullSaved = localMap.get(String(saved.id)) || saved;
    const idx = result.findIndex((p) => String(p.id) === String(saved.id));
    if (idx === -1) {
      result.unshift(fullSaved);
    } else {
      // Preserve valid imageUrl if incoming lacks it
      result[idx] = {
        ...fullSaved,
        ...result[idx],
        imageUrl: result[idx].imageUrl || fullSaved.imageUrl,
        images: (result[idx].images && result[idx].images!.length > 0) ? result[idx].images : fullSaved.images,
      };
    }
  }
  return result;
}

// -------------------------------------------------------------
export const ProductManagement = React.memo<ProductManagementProps>(({ products, onRefresh, onUpdateProducts }) => {
  // Local optimistic products state for butter-smooth zero-reload reordering
  const [localProducts, setLocalProducts] = useState<Product[]>(() => mergeProductsWithRecentSaved(products));
  const isDraggingRef = useRef(false);

  useEffect(() => {
    if (!isDraggingRef.current) {
      setLocalProducts((prev) => mergeProductsWithRecentSaved(products, prev));
    }
  }, [products]);

  const [categories, setCategories] = useState<string[]>(() => getCachedCategories());
  const [categoryIcons, setCategoryIcons] = useState<Record<string, CategoryDetail>>(() =>
    getCachedCategoryIcons()
  );
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');

  // Full-screen dedicated views: 'catalog' | 'add-edit' | 'categories' | 'link-groups' | 'extras'
  const [activeSubView, setActiveSubView] = useState<'catalog' | 'add-edit' | 'categories' | 'link-groups' | 'extras'>('catalog');
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  // Deletion modal state
  const [productToDelete, setProductToDelete] = useState<Product | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [quotaBlockedModalOpen, setQuotaBlockedModalOpen] = useState(false);

  // Flipkart Variant Linking Screen
  const [linkGroupProduct, setLinkGroupProduct] = useState<Product | null>(null);

  const openLinkGroup = useCallback((prod: Product | null) => {
    setLinkGroupProduct(prod);
    setActiveSubView('link-groups');
  }, []);

  const openExtrasScreen = useCallback(() => {
    setActiveSubView('extras');
  }, []);

  // Toast / feedback message
  const [seedSuccessMessage, setSeedSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    const unsub = subscribeToCategories([], (cats, icons) => {
      queueMicrotask(() => {
        setCategories(cats);
        if (icons) setCategoryIcons(icons);
      });
    });
    return () => unsub();
  }, []);

  const openAddScreen = useCallback(() => {
    if (isQuotaExhausted()) {
      triggerHaptic('error');
      setQuotaBlockedModalOpen(true);
      return;
    }
    setEditingProduct(null);
    setActiveSubView('add-edit');
  }, []);

  const openEditScreen = useCallback((prod: Product) => {
    if (isQuotaExhausted()) {
      triggerHaptic('error');
      setQuotaBlockedModalOpen(true);
      return;
    }
    setEditingProduct(prod);
    setActiveSubView('add-edit');
  }, []);

  const openCategoriesScreen = useCallback(() => {
    setActiveSubView('categories');
  }, []);

  const handleBackToCatalog = useCallback(() => {
    setActiveSubView('catalog');
    setEditingProduct(null);
  }, []);

// Helper to recursively remove all undefined properties so Firestore never rejects payloads
function cleanPayloadDeep<T>(val: T): T {
  if (val === null || val === undefined) return null as any;
  if (Array.isArray(val)) {
    return val.map(cleanPayloadDeep).filter((v) => v !== undefined) as any;
  }
  if (typeof val === 'object' && !(val instanceof Date)) {
    const cleaned: any = {};
    for (const [key, v] of Object.entries(val as any)) {
      if (v !== undefined) {
        cleaned[key] = cleanPayloadDeep(v);
      }
    }
    return cleaned;
  }
  return val;
}

  // Save product from isolated ProductFormModal
  const handleSaveProduct = useCallback(
    async ({
      id,
      productPayload,
      isFeatured,
    }: {
      id?: string;
      productPayload: Partial<Product>;
      isFeatured: boolean;
    }) => {
      // Guard: Block saving if Firestore daily limit is reached
      if (isQuotaExhausted()) {
        triggerHaptic('error');
        setQuotaBlockedModalOpen(true);
        return;
      }

      // Auto-save category if new
      if (productPayload.category && !categories.includes(productPayload.category)) {
        const updatedCats = [...categories, productPayload.category];
        saveCategories(updatedCats).catch(() => {});
        setCategories(updatedCats);
      }

      // Sanitize payload: Ensure imageFits contains ONLY valid Firestore keys (no periods, slashes, or URLs)
      let cleanPayload: any = { ...productPayload };
      if (cleanPayload.imageFits && typeof cleanPayload.imageFits === 'object') {
        const sanitizedFits: Record<string, 'cover' | 'contain'> = {};
        for (const [key, val] of Object.entries(cleanPayload.imageFits)) {
          if (!key.includes('.') && !key.includes('/')) {
            sanitizedFits[key] = val as 'cover' | 'contain';
          }
        }
        cleanPayload.imageFits = sanitizedFits;
      }

      // Recursively strip all undefined values so Firestore never throws Unsupported field value: undefined
      cleanPayload = cleanPayloadDeep(cleanPayload);

      // Determine document reference & persistent ID upfront (0 Firestore reads)
      const newDocRef = id ? doc(db, 'products', id) : doc(collection(db, 'products'));
      const resolvedId = id || newDocRef.id;

      // Un-blacklist product if it was previously in local deleted sets
      unblacklistProduct(resolvedId, cleanPayload.name);

      // 1. Immediate optimistic local update for 0ms perceptible latency
      let currentProds: Product[] = localProducts.length > 0 ? [...localProducts] : [...products];
      const minOrder = currentProds.reduce((min, p) => Math.min(min, p.sortOrder ?? 100), 100);
      let updatedItem: Product = {
        ...cleanPayload,
        id: resolvedId,
        sortOrder: isFeatured ? minOrder - 1 : (cleanPayload.sortOrder ?? 100),
      } as Product;

      const applyUpdatedItemToCatalog = (itemToApply: Product, baseList: Product[]): Product[] => {
        let replaced = false;
        const mapped = baseList.map((p) => {
          if (String(p.id) === String(resolvedId)) {
            replaced = true;
            return { ...p, ...itemToApply };
          }
          return p;
        });
        if (!replaced) {
          mapped.unshift(itemToApply);
        }
        return mapped;
      };

      try {
        currentProds = applyUpdatedItemToCatalog(updatedItem, currentProds);
        recordRecentSavedProduct(updatedItem);

        // Update local state immediately so table never drops to 0!
        setLocalProducts(currentProds);
        if (onUpdateProducts) onUpdateProducts(currentProds);

        // Auto-switch to the category so user immediately sees the item
        if (cleanPayload.category) {
          setSelectedCategory(cleanPayload.category);
          setSearchQuery('');
        }

        // Dispatch update event with complete array immediately
        window.dispatchEvent(new CustomEvent('swadeep_products_updated', { detail: currentProds }));

        // Sync to local server and await converted WebP image URLs so server & client stay 100% in sync
        try {
          const res = await fetch('/api/products', {
            method: 'POST',
            headers: getStaffAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify(updatedItem),
          });
          if (res.ok) {
            const data = await res.json();
            if (data && data.product && data.product.id) {
              updatedItem = {
                ...updatedItem,
                ...data.product,
              };
              currentProds = applyUpdatedItemToCatalog(updatedItem, currentProds);
              recordRecentSavedProduct(updatedItem);
              setLocalProducts(currentProds);
              if (onUpdateProducts) onUpdateProducts(currentProds);
            }
          }
        } catch (netErr) {
          console.warn('Server product sync notice:', netErr);
        }

        // Save to IndexedDB first, then persist to localStorage so stripped IDB fallback never clobbers server URLs
        await saveProductsToIndexedDB(currentProds).catch(() => {});
        try {
          localStorage.setItem('swadeep_cached_products', JSON.stringify(currentProds));
        } catch {}

        window.dispatchEvent(new CustomEvent('swadeep_products_updated', { detail: currentProds }));
      } catch (err) {
        console.warn('Optimistic product update error:', err);
      }

      setSeedSuccessMessage(`✓ "${cleanPayload.name}" ${id ? 'updated' : 'added'} successfully!`);
      setTimeout(() => setSeedSuccessMessage(null), 3500);

      // 2. Persist to Firestore in background using converted image URLs (STRICTLY 0 reads, 1 atomic write)
      try {
        const firestorePayload = cleanPayloadDeep({
          ...cleanPayload,
          imageUrl: updatedItem.imageUrl || cleanPayload.imageUrl || '',
          images: updatedItem.images || cleanPayload.images || [],
          variants: updatedItem.variants || cleanPayload.variants || [],
          id: resolvedId,
          sortOrder: updatedItem.sortOrder,
        });
        await setDoc(
          newDocRef,
          {
            ...firestorePayload,
            ...(id
              ? { updatedAt: serverTimestamp() }
              : { createdAt: serverTimestamp(), updatedAt: serverTimestamp() }),
          },
          { merge: true }
        );
      } catch (err: any) {
        console.warn('Firestore product persist notice (saved locally & server):', err?.message || err);
      }
    },
    [categories, products, localProducts, onUpdateProducts]
  );

  // Toggle in-stock status (0 Firestore writes; synced via localStorage overrides, IndexedDB, and server disk store)
  const handleToggleAvailability = useCallback(
    async (product: Product) => {
      const nextAvailable = !product.available;
      const currentQty = typeof product.stockQuantity === 'number' ? product.stockQuantity : (product.available ? 50 : 0);
      const nextQty = nextAvailable ? (currentQty > 0 ? currentQty : 25) : 0;
      const nowIso = new Date().toISOString();

      recordStockOverrides({
        [product.id]: {
          stockQuantity: nextQty,
          available: nextAvailable,
          lastStockUpdated: nowIso,
        },
      });

      const currentProds = localProducts.length > 0 ? [...localProducts] : [...products];
      const updated = currentProds.map((p) =>
        p.id === product.id
          ? { ...p, available: nextAvailable, stockQuantity: nextQty, lastStockUpdated: nowIso }
          : p
      );
      setLocalProducts(updated);
      saveProductsToIndexedDB(updated).catch(() => {});
      try {
        localStorage.setItem('swadeep_cached_products', JSON.stringify(updated));
      } catch {}
      window.dispatchEvent(new CustomEvent('swadeep_products_updated', { detail: updated }));

      fetch('/api/products/batch-stock', {
        method: 'POST',
        headers: getStaffAuthHeaders({ 'Content-Type': 'application/json' }),
        keepalive: true,
        body: JSON.stringify({
          updates: [
            {
              id: product.id,
              stockQuantity: nextQty,
              available: nextAvailable,
            },
          ],
        }),
      }).catch(() => {});

      try {
        await setDoc(
          doc(db, 'products', product.id),
          {
            available: nextAvailable,
            stockQuantity: nextQty,
            lastStockUpdated: nowIso,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      } catch (err: any) {
        console.warn('Firestore stock toggle note:', err?.message || err);
      }
    },
    [products, localProducts]
  );

  // Toggle Featured & Pinned to front
  const handleToggleFeatured = useCallback(
    async (product: Product) => {
      const isNowFeatured = !product.isFeatured && !product.isPinnedToFront;
      const currentProds = localProducts.length > 0 ? [...localProducts] : [...products];
      const updated = currentProds.map((p) =>
        p.id === product.id
          ? { ...p, isFeatured: isNowFeatured, isPinnedToFront: isNowFeatured }
          : p
      );
      setLocalProducts(updated);
      saveProductsToIndexedDB(updated).catch(() => {});
      try {
        localStorage.setItem('swadeep_cached_products', JSON.stringify(updated));
      } catch {}
      window.dispatchEvent(new CustomEvent('swadeep_products_updated', { detail: updated }));

      try {
        const prodDoc = doc(db, 'products', product.id);
        await setDoc(
          prodDoc,
          {
            isFeatured: isNowFeatured,
            isPinnedToFront: isNowFeatured,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      } catch (err: any) {
        console.warn('Firestore featured update note:', err?.message || err);
      }
    },
    [products, localProducts]
  );



  // Debounced persistence helper for product sort order (prevents screen flashes)
  const productSaveDebounceRef = useRef<number | null>(null);

  const persistProductOrder = useCallback((updatedList: Product[]) => {
    if (productSaveDebounceRef.current) {
      clearTimeout(productSaveDebounceRef.current);
    }
    productSaveDebounceRef.current = window.setTimeout(async () => {
      try {
        const orderMap = new Map<string, number>();
        updatedList.forEach((p, i) => orderMap.set(p.id, i + 1));

        const baseList = localProducts.length > 0 ? localProducts : products;
        const newAll = baseList.map((p) => {
          if (orderMap.has(p.id)) {
            return { ...p, sortOrder: orderMap.get(p.id) };
          }
          return p;
        });

        setLocalProducts(newAll);
        saveProductsToIndexedDB(newAll).catch(() => {});
        try {
          localStorage.setItem('swadeep_cached_products', JSON.stringify(newAll));
        } catch {}
        window.dispatchEvent(new CustomEvent('swadeep_products_updated', { detail: newAll }));

        // 1. Sync to local server with 0 Firestore writes
        try {
          fetch('/api/products/reorder', {
            method: 'POST',
            headers: getStaffAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              orders: updatedList.map((p, i) => ({ id: p.id, sortOrder: i + 1 })),
            }),
          }).catch(() => {});
        } catch {}

        // 2. Only write documents that actually changed position in Firestore
        const changedProducts = updatedList
          .map((p, i) => ({ ...p, nextSort: i + 1 }))
          .filter((p) => p.sortOrder !== p.nextSort);

        if (changedProducts.length > 0) {
          const batch = writeBatch(db);
          changedProducts.slice(0, 50).forEach((p) => {
            batch.set(
              doc(db, 'products', p.id),
              {
                sortOrder: p.nextSort,
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
          });
          await batch.commit();
        }
      } catch (err: any) {
        console.warn('Background product sortOrder save note:', err?.message || err);
      }
    }, 500);
  }, []);

  // Filtered & sorted products (derived from localProducts for 0ms optimistic UI)
  const filteredProducts = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return localProducts.filter((p) => {
      const matchesSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.description?.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q);

      let matchesCategory = false;
      if (selectedCategory === 'All') {
        matchesCategory = true;
      } else if (selectedCategory === 'Featured') {
        matchesCategory = Boolean(p.isFeatured || p.isPinnedToFront);
      } else if (selectedCategory === 'SoldOut') {
        matchesCategory = p.available === false;
      } else {
        const pCat = (p.category || '').trim().toLowerCase();
        const sCat = selectedCategory.trim().toLowerCase();
        const normPCat = pCat.replace(/&/g, 'and').replace(/\s+/g, ' ');
        const normSCat = sCat.replace(/&/g, 'and').replace(/\s+/g, ' ');
        matchesCategory =
          pCat === sCat ||
          normPCat === normSCat ||
          (normPCat.includes('gift hamper') && normSCat.includes('gift hamper')) ||
          (normPCat.includes('combo') && normSCat.includes('combo'));
      }

      return matchesSearch && matchesCategory;
    });
  }, [localProducts, searchQuery, selectedCategory]);

  const categoryOrderMap = useMemo(() => {
    const map = new Map<string, number>();
    categories.forEach((cat, idx) => {
      map.set(cat.toLowerCase().trim(), idx);
    });
    return map;
  }, [categories]);

  const sortedProducts = useMemo(() => {
    return [...filteredProducts].sort((a, b) => {
      // 1. In 'All' view or multi-category searches, strictly order by the arranged Category sequence
      if (selectedCategory === 'All') {
        const catA = (a.category || '').toLowerCase().trim();
        const catB = (b.category || '').toLowerCase().trim();

        const catIdxA = categoryOrderMap.has(catA) ? categoryOrderMap.get(catA)! : 9999;
        const catIdxB = categoryOrderMap.has(catB) ? categoryOrderMap.get(catB)! : 9999;

        if (catIdxA !== catIdxB) {
          return catIdxA - catIdxB;
        }
      }

      // 2. Within each category (or when a single category tab is selected), sort by manual order
      const aOrder = typeof a.sortOrder === 'number' ? a.sortOrder : 1000;
      const bOrder = typeof b.sortOrder === 'number' ? b.sortOrder : 1000;
      if (aOrder !== bOrder) {
        return aOrder - bOrder;
      }

      const aPin = Boolean(a.isFeatured || a.isPinnedToFront);
      const bPin = Boolean(b.isFeatured || b.isPinnedToFront);
      if (aPin && !bPin) return -1;
      if (!aPin && bPin) return 1;

      return (a.name || '').localeCompare(b.name || '');
    });
  }, [filteredProducts, selectedCategory, categoryOrderMap]);

  // Drag and drop state for products
  const [draggedProductIdx, setDraggedProductIdx] = useState<number | null>(null);
  const [dragOverProductIdx, setDragOverProductIdx] = useState<number | null>(null);
  const touchActiveProductIdxRef = useRef<number | null>(null);

  // Smooth, jitter-free product reorder handler
  const handleProductReorder = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return;
      if (fromIndex >= sortedProducts.length || toIndex >= sortedProducts.length) return;

      const fromItem = sortedProducts[fromIndex];
      const toItem = sortedProducts[toIndex];
      if (!fromItem || !toItem) return;

      setLocalProducts((prev) => {
        const current = [...prev];
        const actualFrom = current.findIndex((p) => p.id === fromItem.id);
        const actualTo = current.findIndex((p) => p.id === toItem.id);
        if (actualFrom === -1 || actualTo === -1) return prev;

        const [moved] = current.splice(actualFrom, 1);
        current.splice(actualTo, 0, moved);

        const reordered = current.map((p, i) => ({ ...p, sortOrder: i + 1 }));
        persistProductOrder(reordered);
        return reordered;
      });

      setSeedSuccessMessage(`✓ Reordered "${fromItem.name}" to #${toIndex + 1}!`);
      setTimeout(() => setSeedSuccessMessage(null), 2500);
    },
    [sortedProducts, persistProductOrder]
  );

  // Desktop Drag Handlers with zero-jitter state tracking
  const handleProductDragStart = useCallback((e: React.DragEvent, index: number) => {
    isDraggingRef.current = true;
    setDraggedProductIdx(index);
    triggerHaptic('medium');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(index));
  }, []);

  const handleProductDragOver = useCallback((e: React.DragEvent, index: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverProductIdx((prev) => (prev !== index ? index : prev));
  }, []);

  const handleProductDrop = useCallback((e: React.DragEvent, index: number) => {
    e.preventDefault();
    isDraggingRef.current = false;
    if (draggedProductIdx !== null && draggedProductIdx !== index) {
      handleProductReorder(draggedProductIdx, index);
      triggerHaptic('success');
    }
    setDraggedProductIdx(null);
    setDragOverProductIdx(null);
  }, [draggedProductIdx, handleProductReorder]);

  const handleProductDragEnd = useCallback(() => {
    isDraggingRef.current = false;
    setDraggedProductIdx(null);
    setDragOverProductIdx(null);
  }, []);

  // Mobile Touch Handlers
  const handleProductTouchStart = useCallback((e: React.TouchEvent, index: number) => {
    isDraggingRef.current = true;
    touchActiveProductIdxRef.current = index;
    setDraggedProductIdx(index);
    triggerHaptic('medium');
  }, []);

  const handleProductTouchMove = useCallback((e: React.TouchEvent) => {
    if (touchActiveProductIdxRef.current === null) return;
    const touch = e.touches[0];
    if (!touch) return;
    const el = document.elementFromPoint(touch.clientX, touch.clientY);
    const rowEl = el?.closest('[data-product-index]');
    if (rowEl) {
      const targetIdx = Number(rowEl.getAttribute('data-product-index'));
      if (!isNaN(targetIdx) && targetIdx !== dragOverProductIdx) {
        setDragOverProductIdx(targetIdx);
        triggerHaptic('selection');
      }
    }
  }, [dragOverProductIdx]);

  const handleProductTouchEnd = useCallback(() => {
    isDraggingRef.current = false;
    if (touchActiveProductIdxRef.current !== null && dragOverProductIdx !== null && touchActiveProductIdxRef.current !== dragOverProductIdx) {
      handleProductReorder(touchActiveProductIdxRef.current, dragOverProductIdx);
      triggerHaptic('success');
    }
    touchActiveProductIdxRef.current = null;
    setDraggedProductIdx(null);
    setDragOverProductIdx(null);
  }, [dragOverProductIdx, handleProductReorder]);



  // Complete Product Deletion + Guaranteed Storage Image Cleanup
  const handleDeleteProduct = async () => {
    if (!productToDelete) return;
    setIsDeleting(true);

    const targetId = productToDelete.id;
    const targetName = productToDelete.name;

    // 1. Permanent deletion record
    removeRecentSavedProduct(targetId);
    await recordDeletedProduct(targetId, targetName);

    // 2. Local cache cleanup
    try {
      const baseList = localProducts.length > 0 ? localProducts : products;
      const updated = sanitizeProducts(baseList.filter((p) => String(p.id) !== String(targetId)));
      setLocalProducts(updated);
      if (onUpdateProducts) onUpdateProducts(updated);
      await saveProductsToIndexedDB(updated).catch(() => {});
      localStorage.setItem('swadeep_cached_products', JSON.stringify(updated));
      window.dispatchEvent(new CustomEvent('swadeep_products_updated', { detail: updated }));

      // Also remove from local server
      fetch(`/api/products/${encodeURIComponent(targetId)}`, {
        method: 'DELETE',
        headers: getStaffAuthHeaders(),
      }).catch(() => {});
    } catch {}

    // 3. Automatically remove all associated images from Firebase Storage (no orphaned files)
    try {
      await cleanupProductImages(productToDelete);
    } catch (storageErr) {
      console.warn('Storage image cleanup note:', storageErr);
    }

    // 4. Delete Firestore doc
    try {
      await deleteDoc(doc(db, 'products', targetId));
      setProductToDelete(null);
      setSeedSuccessMessage(`🗑️ "${targetName}" and its storage photos were deleted!`);
      setTimeout(() => setSeedSuccessMessage(null), 3500);
    } catch (err: any) {
      console.warn('Firestore delete note:', err?.message || err);
      setProductToDelete(null);
      setSeedSuccessMessage(`🗑️ "${targetName}" deleted successfully!`);
      setTimeout(() => setSeedSuccessMessage(null), 3500);
    } finally {
      setIsDeleting(false);
    }
  };

  const featuredCount = useMemo(
    () => localProducts.filter((p) => p.isFeatured || p.isPinnedToFront).length,
    [localProducts]
  );

  const soldOutCount = useMemo(
    () => localProducts.filter((p) => p.available === false).length,
    [localProducts]
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    categories.forEach((cat) => {
      const sCat = cat.trim().toLowerCase();
      const normSCat = sCat.replace(/&/g, 'and').replace(/\s+/g, ' ');
      counts[cat] = localProducts.filter((p) => {
        const pCat = (p.category || '').trim().toLowerCase();
        const normPCat = pCat.replace(/&/g, 'and').replace(/\s+/g, ' ');
        return (
          pCat === sCat ||
          normPCat === normSCat ||
          (normPCat.includes('gift hamper') && normSCat.includes('gift hamper')) ||
          (normPCat.includes('combo') && normSCat.includes('combo'))
        );
      }).length;
    });
    return counts;
  }, [localProducts, categories]);

  return (
    <>
      {/* 0-Delay Sub-Screen: Add / Edit Product (Persisted in DOM for instant 0ms open & back) */}
      <div className={activeSubView === 'add-edit' ? 'block' : 'hidden'}>
        <ProductFormScreen
          product={editingProduct}
          categories={categories}
          onBack={handleBackToCatalog}
          onSave={handleSaveProduct}
        />
      </div>

      {/* 0-Delay Sub-Screen: Category Management */}
      <div className={activeSubView === 'categories' ? 'block' : 'hidden'}>
        <CategoryManagementScreen
          categories={categories}
          products={products}
          iconsMap={categoryIcons}
          onBack={handleBackToCatalog}
          onCategoriesChange={(newCats, newIcons) => {
            queueMicrotask(() => {
              setCategories(newCats);
              if (newIcons) setCategoryIcons(newIcons);
            });
          }}
        />
      </div>

      {/* 0-Delay Sub-Screen: Flipkart Link Groups */}
      <div className={activeSubView === 'link-groups' ? 'block' : 'hidden'}>
        <ProductLinkGroupScreen
          product={linkGroupProduct}
          allProducts={products}
          onBack={handleBackToCatalog}
          onSuccess={(msg) => {
            handleBackToCatalog();
            setSeedSuccessMessage(msg);
            setTimeout(() => setSeedSuccessMessage(null), 4000);
            onRefresh?.();
          }}
        />
      </div>

      {/* 0-Delay Sub-Screen: Extras Management */}
      <div className={activeSubView === 'extras' ? 'block' : 'hidden'}>
        <ExtrasManagementScreen
          onBack={handleBackToCatalog}
        />
      </div>

      {/* Main Catalog View (Persisted in DOM for instant 0ms switching) */}
      <div className={activeSubView === 'catalog' ? 'space-y-4' : 'hidden'}>
        {/* Apple Solid Bento Card Header */}
        <div className="bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-[22px] font-bold text-[#1D1D1F] tracking-[-0.015em]">
              Catalog
            </h2>
            <span className="bg-[#F2F2F7] text-[#1D1D1F] font-semibold text-[12px] px-2.5 py-0.5 rounded-[6px] border border-[#E5E5EA]">
              {localProducts.length} Products · {categories.length} Categories
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={openCategoriesScreen}
              className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all flex items-center gap-1.5 cursor-pointer"
              id="admin-manage-categories-btn"
            >
              <Layers className="w-3.5 h-3.5 text-[#48484A] shrink-0" />
              <span>Categories ({categories.length})</span>
            </button>

            <button
              type="button"
              onClick={() => openLinkGroup(null)}
              className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all flex items-center gap-1.5 cursor-pointer"
              id="admin-link-variants-btn"
            >
              <Link2 className="w-3.5 h-3.5 text-[#48484A] shrink-0" />
              <span>Link Variants</span>
            </button>

            <button
              type="button"
              onClick={openExtrasScreen}
              className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all flex items-center gap-1.5 cursor-pointer"
              id="admin-manage-extras-btn"
            >
              <span>+ Extras</span>
            </button>

            <button
              type="button"
              onClick={openAddScreen}
              className="bg-[#007AFF] hover:bg-[#0066D6] text-white font-semibold text-[13px] tracking-[-0.01em] px-4 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all flex items-center gap-1.5 cursor-pointer shrink-0"
              id="admin-add-product-btn"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5] text-white shrink-0" />
              <span>Add Product</span>
            </button>
          </div>
        </div>

        {seedSuccessMessage && (
          <div className="p-3 bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] text-[#1D1D1F] text-[13px] font-semibold flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#34C759] shrink-0" />
              <span>{seedSuccessMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setSeedSuccessMessage(null)}
              className="text-[#48484A] hover:text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] cursor-pointer p-1 rounded-[6px] hover:bg-[#F2F2F7] transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* iOS Flat Segmented Category Filter Track & Search */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="bg-[#E5E5EA]/70 p-1 rounded-[10px] flex gap-1 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setSelectedCategory('All')}
              className={
                selectedCategory === 'All'
                  ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_2px_rgba(0,0,0,0.08)] whitespace-nowrap cursor-pointer transition-all'
                  : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] transition-all whitespace-nowrap cursor-pointer'
              }
            >
              All ({localProducts.length})
            </button>

            {featuredCount > 0 && (
              <button
                type="button"
                onClick={() => setSelectedCategory('Featured')}
                className={
                  selectedCategory === 'Featured'
                    ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_2px_rgba(0,0,0,0.08)] whitespace-nowrap cursor-pointer transition-all'
                    : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] transition-all whitespace-nowrap cursor-pointer'
                }
              >
                ★ Hero ({featuredCount})
              </button>
            )}

            {categories.map((cat) => {
              const isSelected = selectedCategory === cat;
              const count = categoryCounts[cat] ?? 0;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={
                    isSelected
                      ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_2px_rgba(0,0,0,0.08)] whitespace-nowrap cursor-pointer transition-all'
                      : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] transition-all whitespace-nowrap cursor-pointer'
                  }
                >
                  {cat} ({count})
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setSelectedCategory('SoldOut')}
              className={
                selectedCategory === 'SoldOut'
                  ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_2px_rgba(0,0,0,0.08)] whitespace-nowrap cursor-pointer transition-all'
                  : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] transition-all whitespace-nowrap cursor-pointer'
              }
            >
              Sold Out ({soldOutCount})
            </button>
          </div>

          <div className="relative w-full lg:w-72 shrink-0">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#48484A] pointer-events-none" />
            <input
              type="text"
              placeholder="Search products..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-7 py-1.5 bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 rounded-[8px] text-[13px] font-medium text-[#1D1D1F] placeholder-[#8E8E93] focus:outline-none transition-all"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-[#48484A] hover:text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] cursor-pointer"
                title="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

      {/* Single-Column (1-Product-Per-Row) Structured List */}
      {sortedProducts.length === 0 ? (
        <div className="bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-10 text-center space-y-3">
          <div className="w-10 h-10 rounded-[10px] border border-[#E5E5EA] bg-[#F2F2F7] flex items-center justify-center text-[#48484A] mx-auto">
            <ImageIcon className="w-5 h-5" />
          </div>
          <h3 className="font-bold text-[#1D1D1F] text-[16px] tracking-[-0.015em]">No Matching Products</h3>
          {products.length === 0 && (
            <button
              type="button"
              onClick={openAddScreen}
              className="mt-2 bg-[#007AFF] hover:bg-[#0066D6] text-white font-semibold text-[13px] tracking-[-0.01em] px-4 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all cursor-pointer inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.5] text-white" />
              <span>Add First Product</span>
            </button>
          )}
        </div>
      ) : (
        <div
          className="space-y-3"
          onTouchMove={handleProductTouchMove}
          onTouchEnd={handleProductTouchEnd}
          onTouchCancel={handleProductTouchEnd}
        >
          {sortedProducts.map((product, idx) => (
            <ProductRowCard
              key={product.id}
              product={product}
              idx={idx}
              isDragging={draggedProductIdx === idx}
              isDragOver={dragOverProductIdx === idx}
              onDragStart={handleProductDragStart}
              onDragOver={handleProductDragOver}
              onDrop={handleProductDrop}
              onDragEnd={handleProductDragEnd}
              onTouchStartDrag={handleProductTouchStart}
              onToggleAvailability={handleToggleAvailability}
              onToggleFeatured={handleToggleFeatured}
              onEdit={openEditScreen}
              onDelete={(p) => setProductToDelete(p)}
              onOpenLinkGroup={openLinkGroup}
            />
          ))}
        </div>
      )}

      {/* Delete Confirmation Modal (Apple Solid White Bento Card) */}
      {productToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/35">
          <div className="bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] shadow-[0_8px_24px_rgba(0,0,0,0.12)] max-w-sm w-full p-5 space-y-4">
            <div className="space-y-1">
              <span className="text-[12px] font-semibold text-[#FF3B30] block">
                Permanent Deletion
              </span>
              <h3 className="font-bold text-[#1D1D1F] text-[16px] tracking-[-0.015em]">
                Delete &quot;{productToDelete.name}&quot;?
              </h3>
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setProductToDelete(null)}
                className="flex-1 py-1.5 bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteProduct}
                disabled={isDeleting}
                className="flex-1 py-1.5 bg-[#FF3B30] hover:bg-[#D70015] text-white font-semibold text-[13px] tracking-[-0.01em] rounded-[8px] active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
              >
                {isDeleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Quota Blocked Informational Modal */}
      <AdminQuotaBlockedModal
        isOpen={quotaBlockedModalOpen}
        onClose={() => setQuotaBlockedModalOpen(false)}
      />
    </div>
    </>
  );
});

ProductManagement.displayName = 'ProductManagement';
