import React, { useState, useEffect, memo } from 'react';
import {
  ArrowLeft,
  Upload,
  Sparkles,
  Leaf,
  Clock,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Check,
  Search,
  Link2,
  X,
  Ruler,
  UtensilsCrossed,
  Scale,
  Coffee,
  Boxes,
  Palette,
  Hash,
  Tag,
  Package
} from 'lucide-react';
import { Product, ProductVariant, ProductExtra } from '../../types';
import { triggerHaptic } from '../../utils/haptics';
import { uploadOptimizedImages } from '../../services/storageService';
import { findFoodImagesOnline, DetectedFoodImage } from '../../utils/foodImageFinder';
import { getCachedExtras, subscribeToExtras } from '../../services/extrasService';

interface ProductFormScreenProps {
  product: Product | null;
  categories: string[];
  onBack: () => void;
  onSave: (payload: {
    id?: string;
    productPayload: Partial<Product>;
    isFeatured: boolean;
  }) => Promise<void>;
}

export const ProductFormScreen: React.FC<ProductFormScreenProps> = memo(({
  product,
  categories,
  onBack,
  onSave
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [basePrice, setBasePrice] = useState<number | ''>('');
  const [category, setCategory] = useState(categories[0] || 'Bakery');
  const [customCategory, setCustomCategory] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [available, setAvailable] = useState(true);
  const [isVegetarian, setIsVegetarian] = useState(true);
  const [isNonFood, setIsNonFood] = useState(false);
  const [isFeatured, setIsFeatured] = useState(false);
  const [imageFit, setImageFit] = useState<'cover' | 'contain'>('cover');
  const [imageFits, setImageFits] = useState<Record<string, 'cover' | 'contain'>>({});
  const [hasPrepTime, setHasPrepTime] = useState(false);
  const [prepTimeMinutes, setPrepTimeMinutes] = useState<number | ''>(15);

  const [variantMode, setVariantMode] = useState<'single' | 'size'>('single');
  const [variants, setVariants] = useState<ProductVariant[]>([]);

  const [isCompressing, setIsCompressing] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ current: number; total: number; stage?: string } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [globalExtras, setGlobalExtras] = useState<ProductExtra[]>(() => getCachedExtras());
  const [selectedExtras, setSelectedExtras] = useState<ProductExtra[]>(() => product?.availableExtras || []);
  const [customExtraName, setCustomExtraName] = useState('');
  const [customExtraPrice, setCustomExtraPrice] = useState<number | ''>(25);

  useEffect(() => {
    const unsub = subscribeToExtras((items) => {
      setGlobalExtras(items);
    });
    return () => unsub();
  }, []);

  const [isSearchingImages, setIsSearchingImages] = useState(false);
  const [detectedImages, setDetectedImages] = useState<DetectedFoodImage[]>([]);
  const [selectedDetectedUrls, setSelectedDetectedUrls] = useState<string[]>([]);
  const [isDetectPanelOpen, setIsDetectPanelOpen] = useState(false);
  const [customSearchQuery, setCustomSearchQuery] = useState('');
  const [searchSuccessFeedback, setSearchSuccessFeedback] = useState<string | null>(null);
  const [replaceExistingOnSave, setReplaceExistingOnSave] = useState(false);

  useEffect(() => {
    if (product) {
      setName(product.name || '');
      setDescription(product.description || '');
      setBasePrice(product.price || '');
      if (categories.includes(product.category)) {
        setCategory(product.category);
        setCustomCategory('');
      } else {
        setCategory('Custom');
        setCustomCategory(product.category || '');
      }

      const seenInitKeys = new Set<string>();
      const rawProdsImages: string[] = [];
      const candidateImages = (product.images && product.images.length > 0)
        ? product.images
        : product.imageUrl
        ? [product.imageUrl]
        : [];
      for (const img of candidateImages) {
        if (!img || img.includes('photo-1546069901-ba9599a7e63c')) continue;
        const trimmed = img.trim();
        if (!trimmed) continue;
        const key = trimmed.startsWith('/product-images/')
          ? trimmed.replace(/-(?:img0|var0)(\.[a-zA-Z0-9]+)(\?.*)?$/i, '$1$2').split('?')[0]
          : trimmed.split('#')[0];
        if (!seenInitKeys.has(key)) {
          seenInitKeys.add(key);
          rawProdsImages.push(trimmed);
        }
      }
      setImages(rawProdsImages);
      setImageUrlInput('');
      setAvailable(product.available !== false);
      setIsVegetarian(product.isVegetarian !== false);
      setIsNonFood(Boolean(product.isNonFood));
      setIsFeatured(Boolean(product.isFeatured || product.isPinnedToFront));
      setImageFit(product.imageFit === 'contain' ? 'contain' : 'cover');
      const initialFits: Record<string, 'cover' | 'contain'> = {};
      rawProdsImages.forEach((img, i) => {
        const val = product.imageFits?.[String(i)] || (product.imageFits as any)?.[img] || product.imageFit || 'cover';
        initialFits[String(i)] = val === 'contain' ? 'contain' : 'cover';
      });
      setImageFits(initialFits);

      if (typeof product.prepTimeMinutes === 'number' && product.prepTimeMinutes > 0) {
        setHasPrepTime(true);
        setPrepTimeMinutes(product.prepTimeMinutes);
      } else {
        setHasPrepTime(false);
        setPrepTimeMinutes(15);
      }

      if (product.variants && product.variants.length > 0) {
        setVariantMode('size');
        setVariants(
          product.variants.map((v) => ({
            ...v,
            available: v.available !== false,
          }))
        );
      } else if (product.colorVariants && product.colorVariants.length > 0) {
        setVariantMode('size');
        setVariants(
          product.colorVariants.map((c) => ({
            name: c.name,
            price: c.price,
            imageUrl: c.imageUrl,
            imageFit: c.imageFit || 'cover',
            available: true,
          }))
        );
      } else {
        setVariantMode('single');
        setVariants([]);
      }
      setSelectedExtras(product.availableExtras || []);
    } else {
      setName('');
      setDescription('');
      setBasePrice('');
      setCategory(categories[0] || 'Bakery');
      setCustomCategory('');
      setImages([]);
      setImageUrlInput('');
      setAvailable(true);
      setIsVegetarian(true);
      setIsNonFood(false);
      setIsFeatured(false);
      setImageFit('cover');
      setImageFits({});
      setHasPrepTime(false);
      setPrepTimeMinutes(15);
      setVariantMode('single');
      setVariants([]);
      setSelectedExtras([]);
    }

    setIsCompressing(false);
    setUploadProgress(null);
    setFormError(null);
    setIsSearchingImages(false);
    setDetectedImages([]);
    setSelectedDetectedUrls([]);
    setIsDetectPanelOpen(false);
    setCustomSearchQuery('');
    setSearchSuccessFeedback(null);
  }, [product, categories]);

  const handleMultipleImageFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    const files = Array.from(e.target.files) as File[];

    try {
      setIsCompressing(true);
      setFormError(null);
      setUploadProgress({ current: 0, total: files.length, stage: 'Preparing photos...' });

      const results = await uploadOptimizedImages(files, {
        maxWidth: 800,
        maxHeight: 800,
        quality: 0.78,
        folder: 'products',
        onProgress: (current, total) => {
          setUploadProgress({
            current,
            total,
            stage: `Uploading photo ${current} of ${total}...`,
          });
        },
      });

      const newUrls = results.map((r) => r.url).filter(Boolean);
      setImages((prev) => {
        const startIdx = prev.length;
        const uniqueNewUrls = newUrls.filter((u) => !prev.includes(u));
        const combined = [...prev, ...uniqueNewUrls];
        setImageFits((prevFits) => {
          const updated = { ...prevFits };
          uniqueNewUrls.forEach((_, i) => {
            updated[String(startIdx + i)] = 'cover';
          });
          return updated;
        });
        return combined;
      });
    } catch (err: any) {
      console.error('Image upload failed:', err);
      setFormError('Failed to upload image. Please check file format.');
    } finally {
      setIsCompressing(false);
      setUploadProgress(null);
    }
  };

  const handleAddImageUrl = () => {
    if (!imageUrlInput.trim()) return;
    const trimmed = imageUrlInput.trim();
    if (images.includes(trimmed)) {
      setFormError('This image is already added');
      return;
    }
    const nextIdx = images.length;
    setImages((prev) => [...prev, trimmed]);
    setImageFits((prev) => ({ ...prev, [String(nextIdx)]: 'cover' }));
    setImageUrlInput('');
    setFormError(null);
  };

  const handleUpdateImageFit = (index: number, fit: 'cover' | 'contain') => {
    setImageFits((prev) => ({
      ...prev,
      [String(index)]: fit,
    }));
  };

  const handleRemoveImage = (index: number) => {
    setImages((prev) => {
      const filtered = prev.filter((_, i) => i !== index);
      setImageFits((prevFits) => {
        const updated: Record<string, 'cover' | 'contain'> = {};
        filtered.forEach((_, newIdx) => {
          const oldIdx = newIdx >= index ? newIdx + 1 : newIdx;
          updated[String(newIdx)] = prevFits[String(oldIdx)] || 'cover';
        });
        return updated;
      });
      return filtered;
    });
  };

  const handleSetPrimaryImage = (index: number) => {
    if (index === 0) return;
    setImages((prev) => {
      const copy = [...prev];
      const [selected] = copy.splice(index, 1);
      const updatedImages = [selected, ...copy];

      setImageFits((prevFits) => {
        const updated: Record<string, 'cover' | 'contain'> = {};
        updated['0'] = prevFits[String(index)] || 'cover';
        let newIdx = 1;
        prev.forEach((_, oldIdx) => {
          if (oldIdx !== index) {
            updated[String(newIdx)] = prevFits[String(oldIdx)] || 'cover';
            newIdx++;
          }
        });
        return updated;
      });

      return updatedImages;
    });
  };

  const handleAutoFindImages = async (customQueryOverride?: string) => {
    const searchTerm = (typeof customQueryOverride === 'string' ? customQueryOverride : customSearchQuery).trim() || name.trim();
    if (!searchTerm) {
      setFormError('Please enter a Product Name first to search relevant photos.');
      return;
    }

    try {
      setIsSearchingImages(true);
      setFormError(null);
      setSearchSuccessFeedback(null);

      const currentCat = category === 'Custom' ? customCategory : category;
      const results = await findFoodImagesOnline(searchTerm, currentCat);

      setDetectedImages(results);
      setSelectedDetectedUrls(results.map((r) => r.url));
      setIsDetectPanelOpen(true);
      setSearchSuccessFeedback(`Found ${results.length} studio photos for "${searchTerm}"!`);
    } catch (err) {
      console.error('Failed to auto-detect images:', err);
      setFormError('Could not fetch photos automatically. Try uploading manually or pasting a URL.');
    } finally {
      setIsSearchingImages(false);
    }
  };

  const handleToggleSelectDetectedImage = (url: string) => {
    setSelectedDetectedUrls((prev) =>
      prev.includes(url) ? prev.filter((u) => u !== url) : [...prev, url]
    );
  };

  const handleApplyDetectedImages = () => {
    if (selectedDetectedUrls.length === 0) {
      setFormError('Please select at least one photo to apply.');
      return;
    }
    if (replaceExistingOnSave) {
      setImages(selectedDetectedUrls);
      const newFits: Record<string, 'cover' | 'contain'> = {};
      selectedDetectedUrls.forEach((_, i) => {
        newFits[String(i)] = 'cover';
      });
      setImageFits(newFits);
    } else {
      const startIdx = images.length;
      const combined = [...images];
      const newlyAddedCount: number[] = [];
      selectedDetectedUrls.forEach((u) => {
        if (!combined.includes(u)) {
          combined.push(u);
          newlyAddedCount.push(startIdx + newlyAddedCount.length);
        }
      });
      setImages(combined);
      setImageFits((prev) => {
        const updated = { ...prev };
        newlyAddedCount.forEach((idx) => {
          updated[String(idx)] = 'cover';
        });
        return updated;
      });
    }
    setIsDetectPanelOpen(false);
    setSearchSuccessFeedback(`Applied ${selectedDetectedUrls.length} photos!`);
    setTimeout(() => setSearchSuccessFeedback(null), 3000);
  };

  const [variantPresetType, setVariantPresetType] = useState<
    'sizes' | 'plates' | 'weights' | 'portions' | 'drinks' | 'pieces' | 'colors' | 'flavours' | 'numbers' | 'custom'
  >(product?.variantPresetType || 'sizes');
  const [variantCustomLabel, setVariantCustomLabel] = useState<string>(product?.variantCustomLabel || '');
  const [showVariantsSeparately, setShowVariantsSeparately] = useState<boolean>(
    Boolean(product?.showVariantsSeparately)
  );

  const [variantUploadingIdx, setVariantUploadingIdx] = useState<number | null>(null);
  const [linkInputVariantIdx, setLinkInputVariantIdx] = useState<number | null>(null);
  const [linkInputValue, setLinkInputValue] = useState('');

  const handleVariantFileUpload = async (variantIdx: number, file: File) => {
    try {
      setVariantUploadingIdx(variantIdx);
      setFormError(null);
      const results = await uploadOptimizedImages([file], {
        maxWidth: 800,
        maxHeight: 800,
        quality: 0.78,
        folder: 'variants',
      });
      if (results[0]?.url) {
        handleUpdateVariant(variantIdx, 'imageUrl', results[0].url);
        if (!variants[variantIdx]?.imageFit) {
          handleUpdateVariant(variantIdx, 'imageFit', 'contain');
        }
      }
    } catch (err: any) {
      console.error('Variant photo upload failed:', err);
      setFormError('Failed to upload option photo. Please try again.');
    } finally {
      setVariantUploadingIdx(null);
    }
  };

  const handleAddVariant = () => {
    const defaultPrice = typeof basePrice === 'number' && basePrice > 0 ? basePrice : 99;
    setVariants((prev) => [
      ...prev,
      {
        name: `Option ${prev.length + 1}`,
        price: defaultPrice,
        imageUrl: '',
        imageFit: 'contain',
        available: true,
      },
    ]);
  };

  const handleSelectPresetSizes = (
    presetName: 'sizes' | 'plates' | 'weights' | 'portions' | 'drinks' | 'pieces' | 'colors' | 'flavours' | 'numbers'
  ) => {
    const defaultP = typeof basePrice === 'number' && basePrice > 0 ? basePrice : 120;
    setVariantPresetType(presetName);

    let presets: { name: string; mult: number }[] = [];
    let defaultLabel = 'Select Size / Option:';

    switch (presetName) {
      case 'sizes':
        defaultLabel = 'Select Size / Portion:';
        presets = [
          { name: 'Small', mult: 0.8 },
          { name: 'Medium', mult: 1.0 },
          { name: 'Large', mult: 1.35 },
        ];
        break;
      case 'plates':
        defaultLabel = 'Select Portion / Plate:';
        presets = [
          { name: 'Half Plate', mult: 0.65 },
          { name: 'Full Plate', mult: 1.0 },
        ];
        break;
      case 'weights':
        defaultLabel = 'Select Weight / Pack:';
        presets = [
          { name: '250g', mult: 0.3 },
          { name: '500g', mult: 0.55 },
          { name: '1 Kg', mult: 1.0 },
        ];
        break;
      case 'portions':
        defaultLabel = 'Select Size / Option:';
        presets = [
          { name: 'Regular', mult: 1.0 },
          { name: 'Jumbo / Special', mult: 1.4 },
        ];
        break;
      case 'drinks':
        defaultLabel = 'Select Volume / Drink:';
        presets = [
          { name: '250ml', mult: 0.5 },
          { name: '500ml', mult: 0.85 },
          { name: '750ml', mult: 1.2 },
        ];
        break;
      case 'pieces':
        defaultLabel = 'Select Quantity / Pcs:';
        presets = [
          { name: '2 Pcs', mult: 0.5 },
          { name: '4 Pcs', mult: 0.85 },
          { name: '6 Pcs', mult: 1.2 },
          { name: '10 Pcs', mult: 1.8 },
        ];
        break;
      case 'colors':
        defaultLabel = 'Select Color / Shade:';
        presets = [
          { name: 'Red', mult: 1.0 },
          { name: 'Blue', mult: 1.0 },
          { name: 'Golden', mult: 1.0 },
          { name: 'Silver', mult: 1.0 },
          { name: 'Black', mult: 1.0 },
          { name: 'Pink', mult: 1.0 },
        ];
        break;
      case 'flavours':
        defaultLabel = 'Select Flavour / Taste:';
        presets = [
          { name: 'Classic / Original', mult: 1.0 },
          { name: 'Watermelon', mult: 1.0 },
          { name: 'Berry', mult: 1.0 },
          { name: 'Tropical', mult: 1.0 },
          { name: 'Sugarfree', mult: 1.0 },
        ];
        break;
      case 'numbers':
        defaultLabel = 'Select Number / Digit:';
        presets = [
          { name: 'Number 0', mult: 1.0 },
          { name: 'Number 1', mult: 1.0 },
          { name: 'Number 2', mult: 1.0 },
          { name: 'Number 3', mult: 1.0 },
          { name: 'Number 4', mult: 1.0 },
          { name: 'Number 5', mult: 1.0 },
          { name: 'Number 6', mult: 1.0 },
          { name: 'Number 7', mult: 1.0 },
          { name: 'Number 8', mult: 1.0 },
          { name: 'Number 9', mult: 1.0 },
        ];
        break;
    }

    setVariantCustomLabel(defaultLabel);

    setVariants(
      presets.map((p) => ({
        name: p.name,
        price: Math.round(defaultP * p.mult),
        imageUrl: '',
        imageFit: 'contain',
        available: true,
      }))
    );
  };

  const handleUpdateVariant = (index: number, field: keyof ProductVariant, value: any) => {
    setVariants((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], [field]: value };
      return copy;
    });
  };

  const handleRemoveVariant = (index: number) => {
    setVariants((prev) => prev.filter((_, i) => i !== index));
  };

  const handleToggleExtra = (extra: ProductExtra) => {
    setSelectedExtras((prev) => {
      const exists = prev.some((e) => e.id === extra.id);
      if (exists) {
        return prev.filter((e) => e.id !== extra.id);
      } else {
        return [...prev, extra];
      }
    });
  };

  const handleSelectAllExtras = () => {
    setSelectedExtras([...globalExtras]);
  };

  const handleClearAllExtras = () => {
    setSelectedExtras([]);
  };

  const handleAddCustomProductExtra = () => {
    const cleanName = customExtraName.trim();
    const numPrice = Number(customExtraPrice);
    if (!cleanName || isNaN(numPrice) || numPrice < 0) return;

    const newExtra: ProductExtra = {
      id: `extra-custom-${Date.now()}`,
      name: cleanName,
      price: numPrice,
      available: true,
      category: 'Custom Extra'
    };
    setSelectedExtras((prev) => [...prev, newExtra]);
    setCustomExtraName('');
    setCustomExtraPrice(25);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('Product name is required');
      return;
    }

    const finalCategory = category === 'Custom' ? customCategory.trim() : category;
    if (!finalCategory) {
      setFormError('Category is required');
      return;
    }

    let calculatedPrice = typeof basePrice === 'number' ? basePrice : 0;

    if (variantMode === 'size' && variants.length > 0) {
      calculatedPrice = Math.min(...variants.map((v) => v.price));
    }

    if (calculatedPrice <= 0 && (!variants || variants.length === 0)) {
      setFormError('Please enter a valid price for the product or sizes');
      return;
    }

    setIsSubmitting(true);
    setFormError(null);

    const primaryCoverFit = imageFits['0'] || imageFit || 'cover';

    const cleanImageFits: Record<string, 'cover' | 'contain'> = {};
    images.forEach((_, idx) => {
      cleanImageFits[String(idx)] = imageFits[String(idx)] || imageFit || 'cover';
    });

    const productPayload: Partial<Product> = {
      name: name.trim(),
      description: description.trim(),
      price: calculatedPrice,
      category: finalCategory,
      imageUrl: images[0] || '',
      images: images,
      available,
      isVegetarian: isNonFood ? false : isVegetarian,
      isNonFood,
      isFeatured,
      isPinnedToFront: isFeatured,
      imageFit: primaryCoverFit,
      imageFits: cleanImageFits,
      prepTimeMinutes: hasPrepTime && typeof prepTimeMinutes === 'number' ? prepTimeMinutes : undefined,
      variants:
        variantMode === 'size' && variants.length > 0
          ? variants.map((v) => ({
              ...v,
              name: v.name.trim() || 'Option',
              price: typeof v.price === 'number' ? v.price : Number(v.price) || 0,
              imageUrl: v.imageUrl?.trim() || undefined,
              imageFit: v.imageFit || 'contain',
              available: v.available !== false,
            }))
          : [],
      variantPresetType: variantMode === 'size' ? variantPresetType : undefined,
      variantCustomLabel: variantMode === 'size' && variantCustomLabel.trim() ? variantCustomLabel.trim() : undefined,
      showVariantsSeparately: variantMode === 'size' ? showVariantsSeparately : false,
      colorVariants: product?.colorVariants || [],
      groupId: product?.groupId,
      groupName: product?.groupName,
      groupVariantLabel: product?.groupVariantLabel,
      availableExtras: selectedExtras,
    };

    try {
      triggerHaptic('success');
      await onSave({
        id: product?.id,
        productPayload,
        isFeatured,
      });
      if (!product) {
        setName('');
        setDescription('');
        setBasePrice('');
        setImages([]);
        setImageFit('cover');
        setImageFits({});
        setAvailable(true);
        setIsVegetarian(true);
        setIsNonFood(false);
        setIsFeatured(false);
        setHasPrepTime(false);
        setPrepTimeMinutes('');
        setVariantMode('single');
        setVariants([]);
        setVariantPresetType('sizes');
        setVariantCustomLabel('');
        setShowVariantsSeparately(false);
        setSelectedExtras([]);
      }
      onBack();
    } catch (err: any) {
      console.error('Error saving product:', err);
      setFormError(err?.message || 'Failed to save product. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-4 pb-12">
      {/* Top Sticky Header Bar (Apple Solid Bento Header) */}
      <div className="bg-[#FFFFFF] backdrop-blur-none sticky top-14 z-30 rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-3.5 sm:p-4">
        <div className="flex items-center justify-between gap-3 max-w-4xl mx-auto">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all cursor-pointer shrink-0"
              id="product-form-back-btn"
              title="Back to Catalog"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-[#48484A]" />
              <span>Back</span>
            </button>

            <h2 className="font-bold text-[22px] tracking-[-0.015em] text-[#1D1D1F] truncate">
              {product ? 'Edit Product' : 'Add Product'}
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onBack}
              className="hidden sm:inline-flex bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all cursor-pointer"
            >
              Cancel
            </button>

            <button
              type="button"
              onClick={handleSubmit as any}
              disabled={isSubmitting || isCompressing}
              className="bg-[#007AFF] hover:bg-[#0066D6] disabled:opacity-50 text-white font-semibold text-[13px] tracking-[-0.01em] px-4 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              id="save-product-top-btn"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-white" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5 stroke-[2.5] text-white" />
                  <span>{product ? 'Update Item' : 'Save Item'}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Main Form Body */}
      <form onSubmit={handleSubmit} className="max-w-4xl mx-auto space-y-4">
        {formError && (
          <div className="p-3 rounded-[12px] bg-[#FF3B30]/10 border border-[#FF3B30]/25 text-[#D70015] text-[13px] font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-[#D70015]" />
            <span>{formError}</span>
          </div>
        )}

        {/* SECTION 01: PRODUCT DETAILS */}
        <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] p-4 sm:p-5 border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#E5E5EA]">
            <span className="text-[16px] font-bold text-[#1D1D1F] tracking-[-0.015em] flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#007AFF]" />
              01. Product Details
            </span>
            <span className="text-[12px] font-semibold px-2 py-0.5 rounded-[6px] bg-[#F2F2F7] border border-[#E5E5EA] text-[#1D1D1F]">
              Required
            </span>
          </div>

          <div>
            <label className="block font-semibold text-[12px] text-[#1D1D1F] mb-1.5">
              Product Title / Item Name *
            </label>
            <input
              type="text"
              required
              placeholder="e.g. Farmhouse Special Pizza, Choco Lava Cake"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-semibold text-[12px] text-[#1D1D1F] mb-1.5">
                Category *
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-medium text-[#1D1D1F] focus:outline-none cursor-pointer"
              >
                {categories.map((cat) => (
                  <option key={cat} value={cat} className="bg-[#FFFFFF] text-[#1D1D1F]">
                    {cat}
                  </option>
                ))}
                <option value="Custom" className="bg-[#FFFFFF] text-[#007AFF]">+ Custom Category</option>
              </select>
              {category === 'Custom' && (
                <input
                  type="text"
                  required
                  placeholder="Enter custom category name"
                  value={customCategory}
                  onChange={(e) => setCustomCategory(e.target.value)}
                  className="mt-2 w-full px-3.5 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                />
              )}
            </div>

            <div>
              <label className="block font-semibold text-[12px] text-[#1D1D1F] mb-1.5">
                Base Price (₹) *
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#48484A] font-semibold text-[12px] select-none">
                  ₹
                </span>
                <input
                  type="number"
                  min="1"
                  required={variantMode === 'single'}
                  placeholder="199"
                  value={basePrice}
                  onChange={(e) => setBasePrice(e.target.value === '' ? '' : Number(e.target.value))}
                  className="w-full pl-8 pr-3.5 py-2.5 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Quick Status Toggles */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1">
            <label className={`p-3 rounded-[10px] border flex items-center justify-between cursor-pointer transition-all ${
              isNonFood ? 'bg-[#F2F7FF] text-[#007AFF] border-2 border-[#007AFF] font-semibold' : 'bg-[#FFFFFF] hover:border-[#D1D1D6] border-[#E5E5EA] text-[#1D1D1F]'
            }`}>
              <span className="text-[12px] font-semibold flex items-center gap-1.5">
                <Package className="w-3.5 h-3.5" />
                <span>Non-Food</span>
              </span>
              <input
                type="checkbox"
                checked={isNonFood}
                onChange={(e) => setIsNonFood(e.target.checked)}
                className="w-4 h-4 accent-[#007AFF] cursor-pointer"
              />
            </label>

            <label className={`p-3 rounded-[10px] border flex items-center justify-between transition-all ${
              isNonFood
                ? 'bg-[#F2F2F7] border-[#E5E5EA] opacity-40 cursor-not-allowed text-[#8E8E93]'
                : isVegetarian
                ? 'bg-[#34C759]/10 border-[#34C759]/25 cursor-pointer text-[#248A3D] font-semibold'
                : 'bg-[#FFFFFF] hover:border-[#D1D1D6] border-[#E5E5EA] cursor-pointer text-[#1D1D1F]'
            }`}>
              <span className="text-[12px] font-semibold flex items-center gap-1.5">
                <Leaf className="w-3.5 h-3.5 text-[#34C759]" />
                <span>Pure Veg</span>
              </span>
              <input
                type="checkbox"
                disabled={isNonFood}
                checked={!isNonFood && isVegetarian}
                onChange={(e) => setIsVegetarian(e.target.checked)}
                className="w-4 h-4 accent-[#34C759] cursor-pointer disabled:cursor-not-allowed"
              />
            </label>

            <label className={`p-3 rounded-[10px] border flex items-center justify-between cursor-pointer transition-all ${
              available
                ? 'bg-[#34C759]/10 border-[#34C759]/25 text-[#248A3D]'
                : 'bg-[#FF3B30]/10 border-[#FF3B30]/25 text-[#D70015]'
            }`}>
              <span className="text-[12px] font-semibold">
                {available ? 'In Stock' : 'Sold Out'}
              </span>
              <input
                type="checkbox"
                checked={available}
                onChange={(e) => setAvailable(e.target.checked)}
                className="w-4 h-4 accent-[#34C759] cursor-pointer"
              />
            </label>

            <label className={`p-3 rounded-[10px] border flex items-center justify-between cursor-pointer transition-all ${
              isFeatured
                ? 'bg-[#FF9500]/10 border-[#FF9500]/25 text-[#C96F00]'
                : 'bg-[#FFFFFF] hover:border-[#D1D1D6] border-[#E5E5EA] text-[#1D1D1F]'
            }`}>
              <span className="text-[12px] font-semibold flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#FF9500]" />
                <span>Featured</span>
              </span>
              <input
                type="checkbox"
                checked={isFeatured}
                onChange={(e) => setIsFeatured(e.target.checked)}
                className="w-4 h-4 accent-[#FF9500] cursor-pointer"
              />
            </label>
          </div>

          {/* Preparation Time */}
          <div className="p-3 rounded-[12px] bg-[#F2F2F7] border border-[#E5E5EA] flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={hasPrepTime}
                onChange={(e) => setHasPrepTime(e.target.checked)}
                className="w-4 h-4 accent-[#007AFF] cursor-pointer"
              />
              <span className="text-[12px] font-semibold text-[#1D1D1F] flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#007AFF]" />
                <span>Kitchen Prep Time</span>
              </span>
            </label>

            {hasPrepTime && (
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="1"
                  max="120"
                  value={prepTimeMinutes}
                  onChange={(e) => setPrepTimeMinutes(e.target.value === '' ? '' : Number(e.target.value))}
                  className="w-20 px-2.5 py-1 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] text-[13px] font-medium text-[#1D1D1F] focus:outline-none focus:border-[#007AFF]"
                />
                <span className="text-[12px] font-semibold text-[#48484A]">Minutes</span>
              </div>
            )}
          </div>

          <div>
            <label className="block font-semibold text-[12px] text-[#1D1D1F] mb-1.5">
              Description / Ingredients (Optional)
            </label>
            <textarea
              rows={2}
              placeholder="Ingredients or product description..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
            />
          </div>
        </div>

        {/* SECTION 02: PORTIONS & SIZES */}
        <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] p-4 sm:p-5 border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E5E5EA]">
            <span className="text-[16px] font-bold text-[#1D1D1F] tracking-[-0.015em] flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#007AFF]" />
              02. Portions &amp; Sizes
            </span>

            <div className="inline-flex rounded-[9px] bg-[#E5E5EA]/70 p-1 self-start sm:self-auto">
              <button
                type="button"
                onClick={() => {
                  setVariantMode('single');
                }}
                className={`px-3.5 py-1 rounded-[7px] text-[13px] tracking-[-0.01em] cursor-pointer transition-all ${
                  variantMode === 'single'
                    ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                    : 'text-[#48484A] font-semibold hover:text-[#1D1D1F]'
                }`}
              >
                Single Price
              </button>
              <button
                type="button"
                onClick={() => {
                  setVariantMode('size');
                  if (variants.length === 0) handleAddVariant();
                }}
                className={`px-3.5 py-1 rounded-[7px] text-[13px] tracking-[-0.01em] cursor-pointer transition-all ${
                  variantMode === 'size'
                    ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                    : 'text-[#48484A] font-semibold hover:text-[#1D1D1F]'
                }`}
              >
                Numbers / Sizes
              </button>
            </div>
          </div>

          {variantMode === 'single' ? (
            <div className="p-3 rounded-[12px] bg-[#F2F2F7] border border-[#E5E5EA] text-[12px] font-semibold text-[#48484A]">
              Price <strong className="font-bold text-[14px] text-[#1D1D1F]">₹{basePrice || 0}</strong>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2">
                <span className="text-[12px] font-semibold text-[#1D1D1F] block">
                  Presets
                </span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => handleSelectPresetSizes('sizes')}
                    className="px-3 py-1.5 rounded-[8px] bg-[#F2F2F7] hover:bg-[#E5E5EA] border border-[#E5E5EA] text-[#1D1D1F] text-[13px] font-semibold tracking-[-0.01em] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Ruler className="w-3.5 h-3.5 text-[#007AFF]" />
                    <span>Small / Medium / Large</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectPresetSizes('plates')}
                    className="px-3 py-1.5 rounded-[8px] bg-[#F2F2F7] hover:bg-[#E5E5EA] border border-[#E5E5EA] text-[#1D1D1F] text-[13px] font-semibold tracking-[-0.01em] flex items-center gap-1.5 cursor-pointer"
                  >
                    <UtensilsCrossed className="w-3.5 h-3.5 text-[#007AFF]" />
                    <span>Half / Full</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectPresetSizes('weights')}
                    className="px-3 py-1.5 rounded-[8px] bg-[#F2F2F7] hover:bg-[#E5E5EA] border border-[#E5E5EA] text-[#1D1D1F] text-[13px] font-semibold tracking-[-0.01em] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Scale className="w-3.5 h-3.5 text-[#007AFF]" />
                    <span>250g / 500g / 1Kg</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectPresetSizes('drinks')}
                    className="px-3 py-1.5 rounded-[8px] bg-[#F2F2F7] hover:bg-[#E5E5EA] border border-[#E5E5EA] text-[#1D1D1F] text-[13px] font-semibold tracking-[-0.01em] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Coffee className="w-3.5 h-3.5 text-[#007AFF]" />
                    <span>250ml / 500ml</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectPresetSizes('pieces')}
                    className="px-3 py-1.5 rounded-[8px] bg-[#F2F2F7] hover:bg-[#E5E5EA] border border-[#E5E5EA] text-[#1D1D1F] text-[13px] font-semibold tracking-[-0.01em] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Boxes className="w-3.5 h-3.5 text-[#007AFF]" />
                    <span>Pieces (2, 4, 6)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectPresetSizes('colors')}
                    className="px-3 py-1.5 rounded-[8px] bg-[#F2F2F7] hover:bg-[#E5E5EA] border border-[#E5E5EA] text-[#1D1D1F] text-[13px] font-semibold tracking-[-0.01em] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Palette className="w-3.5 h-3.5 text-[#007AFF]" />
                    <span>Colors</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectPresetSizes('flavours')}
                    className="px-3 py-1.5 rounded-[8px] bg-[#F2F2F7] hover:bg-[#E5E5EA] border border-[#E5E5EA] text-[#1D1D1F] text-[13px] font-semibold tracking-[-0.01em] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#007AFF]" />
                    <span>Flavours</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectPresetSizes('numbers')}
                    className="px-3 py-1.5 rounded-[8px] bg-[#F2F2F7] hover:bg-[#E5E5EA] border border-[#E5E5EA] text-[#1D1D1F] text-[13px] font-semibold tracking-[-0.01em] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Hash className="w-3.5 h-3.5 text-[#007AFF]" />
                    <span>Numbers (0–9)</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-[12px] bg-[#F2F2F7] border border-[#E5E5EA] space-y-1.5">
                  <label className="text-[12px] font-semibold text-[#1D1D1F] flex items-center gap-1.5">
                    <Tag className="w-3.5 h-3.5 text-[#007AFF]" />
                    <span>Option Section Title</span>
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Select Size:, Select Flavour:"
                    value={variantCustomLabel}
                    onChange={(e) => setVariantCustomLabel(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] text-[13px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none focus:border-[#007AFF]"
                  />
                </div>

                <div className="p-3 rounded-[12px] bg-[#F2F2F7] border border-[#E5E5EA] flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-[#1D1D1F] pr-2">
                    Show Options as Separate Cards
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={showVariantsSeparately}
                    onClick={() => setShowVariantsSeparately((prev) => !prev)}
                    className={`px-3 py-1 rounded-[8px] border text-[13px] font-semibold tracking-[-0.01em] cursor-pointer ${
                      showVariantsSeparately
                        ? 'bg-[#007AFF] text-white border-[#007AFF]'
                        : 'bg-[#FFFFFF] text-[#48484A] border-[#E5E5EA]'
                    }`}
                  >
                    {showVariantsSeparately ? 'Enabled' : 'Disabled'}
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {variants.map((variant, idx) => (
                  <div
                    key={idx}
                    className={`p-2.5 rounded-[12px] border space-y-2 ${
                      variant.available === false
                        ? 'bg-[#F2F2F7] border-[#FF3B30]/40'
                        : 'bg-[#FFFFFF] border-[#E5E5EA]'
                    }`}
                  >
                    <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                      <div className={`w-6 h-6 rounded-[6px] border flex items-center justify-center font-semibold text-[12px] shrink-0 ${
                        variant.available === false ? 'bg-[#FF3B30]/10 border-[#FF3B30]/30 text-[#D70015]' : 'bg-[#F2F2F7] border-[#E5E5EA] text-[#1D1D1F]'
                      }`}>
                        {idx + 1}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {variant.imageUrl ? (
                          <div className="flex items-center gap-1.5">
                            <div className="relative w-12 h-9 aspect-[4/3] rounded-[6px] overflow-hidden bg-[#F2F2F7] border border-[#E5E5EA] group shrink-0">
                              <img
                                src={variant.imageUrl}
                                alt={variant.name || `Option ${idx + 1}`}
                                loading="lazy"
                                decoding="async"
                                className={`w-full h-full ${
                                  variant.imageFit === 'contain' ? 'object-contain p-0.5 bg-[#FFFFFF]' : 'object-cover'
                                }`}
                                referrerPolicy="no-referrer"
                              />
                              <button
                                type="button"
                                onClick={() => handleUpdateVariant(idx, 'imageUrl', '')}
                                className="absolute top-0 right-0 w-4 h-4 bg-[#FF3B30] text-white flex items-center justify-center cursor-pointer"
                                title="Remove photo"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateVariant(
                                  idx,
                                  'imageFit',
                                  variant.imageFit === 'contain' ? 'cover' : 'contain'
                                )
                              }
                              className="px-2.5 py-1 rounded-[6px] bg-[#F2F2F7] border border-[#E5E5EA] hover:bg-[#E5E5EA] text-[#1D1D1F] text-[13px] font-semibold tracking-[-0.01em] cursor-pointer"
                            >
                              {variant.imageFit === 'contain' ? 'Fit' : 'Fill'}
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1">
                            <label
                              className="w-7 h-7 rounded-[6px] bg-[#F2F2F7] hover:bg-[#E5E5EA] border border-[#E5E5EA] text-[#48484A] hover:text-[#1D1D1F] flex items-center justify-center cursor-pointer shrink-0"
                              title="Upload photo from device"
                            >
                              {variantUploadingIdx === idx ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#007AFF]" />
                              ) : (
                                <Upload className="w-3.5 h-3.5" />
                              )}
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(e) => {
                                  if (e.target.files && e.target.files[0]) {
                                    handleVariantFileUpload(idx, e.target.files[0]);
                                  }
                                }}
                              />
                            </label>

                            <button
                              type="button"
                              onClick={() => {
                                if (linkInputVariantIdx === idx) {
                                  setLinkInputVariantIdx(null);
                                  setLinkInputValue('');
                                } else {
                                  setLinkInputVariantIdx(idx);
                                  setLinkInputValue('');
                                }
                              }}
                              className={`w-7 h-7 rounded-[6px] border flex items-center justify-center cursor-pointer shrink-0 ${
                                linkInputVariantIdx === idx
                                  ? 'bg-[#007AFF] text-white border-[#007AFF]'
                                  : 'bg-[#F2F2F7] hover:bg-[#E5E5EA] border-[#E5E5EA] text-[#48484A] hover:text-[#1D1D1F]'
                              }`}
                              title="Enter photo web link"
                            >
                              <Link2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="flex-1 min-w-[90px]">
                        <input
                          type="text"
                          placeholder={`Option ${idx + 1} (e.g. Small)`}
                          value={variant.name}
                          onChange={(e) => handleUpdateVariant(idx, 'name', e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] text-[13px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none focus:border-[#007AFF]"
                        />
                      </div>

                      <div className="w-24 relative shrink-0">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#48484A] font-semibold text-[12px] select-none">
                          ₹
                        </span>
                        <input
                          type="number"
                          min="1"
                          placeholder="Price"
                          value={variant.price}
                          onChange={(e) =>
                            handleUpdateVariant(
                              idx,
                              'price',
                              e.target.value === '' ? '' : Number(e.target.value)
                            )
                          }
                          className="w-full pl-6 pr-2 py-1.5 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] text-[13px] font-medium text-[#1D1D1F] focus:outline-none focus:border-[#007AFF]"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateVariant(
                            idx,
                            'available',
                            variant.available === false ? true : false
                          )
                        }
                        className={`px-2.5 py-1 rounded-[6px] text-[13px] font-semibold tracking-[-0.01em] flex items-center gap-1.5 shrink-0 border cursor-pointer select-none ${
                          variant.available !== false
                            ? 'bg-[#34C759]/10 text-[#248A3D] border-[#34C759]/25'
                            : 'bg-[#FF3B30]/10 text-[#D70015] border-[#FF3B30]/25'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            variant.available !== false ? 'bg-[#34C759]' : 'bg-[#FF3B30]'
                          }`}
                        />
                        <span>{variant.available !== false ? 'In Stock' : 'Sold Out'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleRemoveVariant(idx)}
                        className="text-[#48484A] hover:text-[#FF3B30] hover:bg-[#FF3B30]/10 font-semibold text-[13px] tracking-[-0.01em] rounded-[6px] p-1.5 transition-colors flex items-center justify-center cursor-pointer shrink-0"
                        title="Remove Option"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {linkInputVariantIdx === idx && (
                      <div className="flex items-center gap-2 p-2 rounded-[8px] bg-[#F2F2F7] border border-[#E5E5EA]">
                        <Link2 className="w-3.5 h-3.5 text-[#007AFF] shrink-0" />
                        <input
                          type="url"
                          placeholder="Paste image URL (https://...)"
                          value={linkInputValue}
                          onChange={(e) => setLinkInputValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              if (linkInputValue.trim()) {
                                handleUpdateVariant(idx, 'imageUrl', linkInputValue.trim());
                                if (!variant.imageFit) handleUpdateVariant(idx, 'imageFit', 'contain');
                                setLinkInputVariantIdx(null);
                                setLinkInputValue('');
                              }
                            }
                          }}
                          className="flex-1 px-2.5 py-1 rounded-[8px] text-[13px] font-medium bg-[#FFFFFF] border border-[#D1D1D6] text-[#1D1D1F] focus:outline-none focus:border-[#007AFF]"
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (linkInputValue.trim()) {
                              handleUpdateVariant(idx, 'imageUrl', linkInputValue.trim());
                              if (!variant.imageFit) handleUpdateVariant(idx, 'imageFit', 'contain');
                              setLinkInputVariantIdx(null);
                              setLinkInputValue('');
                            }
                          }}
                          className="px-3 py-1 rounded-[8px] bg-[#007AFF] text-white text-[13px] font-semibold tracking-[-0.01em] cursor-pointer"
                        >
                          Set
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setLinkInputVariantIdx(null);
                            setLinkInputValue('');
                          }}
                          className="p-1 text-[#48484A] hover:text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={handleAddVariant}
                className="w-full py-2 rounded-[8px] bg-[#F2F2F7] hover:bg-[#E5E5EA] border border-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#007AFF]" />
                <span>Add Option</span>
              </button>
            </div>
          )}
        </div>

        {/* SECTION 03: ADD-ONS & EXTRAS */}
        <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] p-4 sm:p-5 border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E5E5EA]">
            <div className="flex items-center gap-2.5">
              <span className="text-[16px] font-bold text-[#1D1D1F] tracking-[-0.015em] flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-[#007AFF]" />
                03. Add-Ons &amp; Extras
              </span>
              <span className="text-[12px] font-semibold px-2 py-0.5 rounded-[6px] bg-[#F2F2F7] border border-[#E5E5EA] text-[#1D1D1F]">
                {selectedExtras.length} Selected
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSelectAllExtras}
                className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3 py-1 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all cursor-pointer"
              >
                Select All
              </button>
              <button
                type="button"
                onClick={handleClearAllExtras}
                className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3 py-1 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>

          <div className="space-y-2.5">
            {globalExtras.length === 0 ? (
              <div className="text-[12px] font-semibold text-[#48484A]">
                No extras in library
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                {globalExtras.map((extra) => {
                  const isSelected = selectedExtras.some((e) => e.id === extra.id);
                  return (
                    <button
                      key={extra.id}
                      type="button"
                      onClick={() => handleToggleExtra(extra)}
                      className={`apple-addon-card text-left flex items-center justify-between gap-2.5 cursor-pointer transition-all ${
                        isSelected
                          ? 'bg-[#F2F7FF] border-2 border-[#007AFF] rounded-[10px] p-3 text-[#007AFF] font-semibold'
                          : 'bg-[#FFFFFF] border border-[#E5E5EA] hover:border-[#D1D1D6] rounded-[10px] p-3 text-[#1D1D1F] font-semibold'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <div
                          className={`w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 transition-all ${
                            isSelected
                              ? 'bg-[#007AFF] border-[#007AFF] text-white'
                              : 'border-[#D1D1D6] bg-[#FFFFFF]'
                          }`}
                        >
                          {isSelected && <Check className="w-3 h-3 stroke-[3] text-white" />}
                        </div>
                        <div className="min-w-0 flex-1">
                          <span className={`text-[13px] block truncate font-semibold ${isSelected ? 'text-[#007AFF]' : 'text-[#1D1D1F]'}`}>
                            {extra.name}
                          </span>
                          <span className={`text-[12px] block truncate font-semibold ${isSelected ? 'text-[#007AFF]/80' : 'text-[#48484A]'}`}>
                            {extra.category || 'Topping'}
                          </span>
                        </div>
                      </div>

                      <span className={`shrink-0 font-bold text-[14px] px-2 py-0.5 rounded-[6px] border ${
                        isSelected
                          ? 'bg-[#007AFF]/10 text-[#007AFF] border-[#007AFF]/20'
                          : 'bg-[#F2F2F7] text-[#1D1D1F] border-[#E5E5EA]'
                      }`}>
                        +₹{extra.price}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Quick Inline Add Custom Extra */}
          <div className="pt-3 bg-[#F2F2F7] p-3.5 rounded-[12px] border border-[#E5E5EA] space-y-2">
            <span className="text-[12px] font-semibold text-[#1D1D1F] block">
              Add Custom Extra for This Item
            </span>
            <div className="flex flex-col sm:flex-row items-center gap-2">
              <input
                type="text"
                placeholder="e.g. Extra Peri Peri Fries, Choco Dip"
                value={customExtraName}
                onChange={(e) => setCustomExtraName(e.target.value)}
                className="w-full sm:flex-1 px-3 py-1.5 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 text-[13px] font-medium text-[#1D1D1F] placeholder-[#8E8E93] focus:outline-none transition-all"
              />
              <div className="flex items-center gap-1 w-full sm:w-32">
                <span className="text-[12px] font-semibold text-[#48484A] pl-1">₹</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  placeholder="Price"
                  value={customExtraPrice}
                  onChange={(e) => setCustomExtraPrice(e.target.value ? Number(e.target.value) : '')}
                  className="w-full px-2.5 py-1.5 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 text-[13px] font-medium text-[#1D1D1F] focus:outline-none transition-all"
                />
              </div>
              <button
                type="button"
                onClick={handleAddCustomProductExtra}
                disabled={!customExtraName.trim()}
                className="w-full sm:w-auto bg-[#007AFF] hover:bg-[#0066D6] disabled:opacity-40 text-white font-semibold text-[13px] tracking-[-0.01em] px-4 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all shrink-0 cursor-pointer"
              >
                + Add
              </button>
            </div>
          </div>
        </div>

        {/* SECTION 04: PHOTOS & GALLERY */}
        <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] p-4 sm:p-5 border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E5E5EA]">
            <span className="text-[16px] font-bold text-[#1D1D1F] tracking-[-0.015em] flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#007AFF]" />
              04. Photos &amp; Gallery
            </span>

            <button
              type="button"
              onClick={() => handleAutoFindImages()}
              disabled={isSearchingImages}
              className="px-3.5 py-1.5 rounded-[8px] bg-[#F2F2F7] hover:bg-[#E5E5EA] border border-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
            >
              {isSearchingImages ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#007AFF]" />
                  <span>Searching...</span>
                </>
              ) : (
                <>
                  <Search className="w-3.5 h-3.5 text-[#007AFF]" />
                  <span>Find Photos Online</span>
                </>
              )}
            </button>
          </div>

          {searchSuccessFeedback && (
            <div className="p-3 rounded-[12px] bg-[#34C759]/10 border border-[#34C759]/25 text-[#248A3D] font-semibold text-[12px] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#248A3D] shrink-0" />
              <span>{searchSuccessFeedback}</span>
            </div>
          )}

          {isDetectPanelOpen && detectedImages.length > 0 && (
            <div className="p-4 rounded-[12px] bg-[#F2F2F7] border border-[#E5E5EA] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold text-[#1D1D1F]">
                  Found {detectedImages.length} Photos
                </span>
                <button
                  type="button"
                  onClick={() => setIsDetectPanelOpen(false)}
                  className="text-[13px] font-semibold tracking-[-0.01em] text-[#48484A] hover:text-[#1D1D1F]"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {detectedImages.map((item, idx) => {
                  const isSelected = selectedDetectedUrls.includes(item.url);
                  return (
                    <div
                      key={idx}
                      onClick={() => handleToggleSelectDetectedImage(item.url)}
                      className={`relative aspect-square rounded-[8px] overflow-hidden border cursor-pointer ${
                        isSelected
                          ? 'border-2 border-[#007AFF] opacity-100'
                          : 'border-[#E5E5EA] opacity-60 hover:opacity-100'
                      }`}
                    >
                      <img
                        src={item.url}
                        alt={`Found food photo ${idx + 1}`}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover"
                      />
                      {isSelected && (
                        <div className="absolute top-1 right-1 w-5 h-5 rounded-full bg-[#007AFF] text-white flex items-center justify-center">
                          <Check className="w-3 h-3 stroke-[3]" />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-between pt-2">
                <label className="flex items-center gap-2 text-[12px] font-semibold text-[#1D1D1F] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={replaceExistingOnSave}
                    onChange={(e) => setReplaceExistingOnSave(e.target.checked)}
                    className="accent-[#007AFF]"
                  />
                  <span>Replace current photos</span>
                </label>

                <button
                  type="button"
                  onClick={handleApplyDetectedImages}
                  className="px-4 py-1.5 rounded-[8px] bg-[#007AFF] text-white text-[13px] font-semibold tracking-[-0.01em] hover:bg-[#0066D6] cursor-pointer"
                >
                  Apply ({selectedDetectedUrls.length})
                </button>
              </div>
            </div>
          )}

          {/* Upload or paste URL */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="p-4 rounded-[12px] bg-[#F2F2F7] hover:bg-[#E5E5EA] border border-dashed border-[#D1D1D6] flex flex-col items-center justify-center cursor-pointer text-center">
              <Upload className="w-5 h-5 text-[#007AFF] mb-1.5" />
              <span className="text-[12px] font-semibold text-[#1D1D1F]">
                Upload From Device
              </span>
              <input
                type="file"
                multiple
                accept="image/*"
                onChange={handleMultipleImageFiles}
                className="hidden"
              />
            </label>

            <div className="p-4 rounded-[12px] bg-[#F2F2F7] border border-[#E5E5EA] flex flex-col justify-between gap-2">
              <span className="text-[12px] font-semibold text-[#1D1D1F] block">
                Paste Image URL
              </span>
              <div className="flex gap-2">
                <input
                  type="url"
                  placeholder="https://example.com/photo.jpg"
                  value={imageUrlInput}
                  onChange={(e) => setImageUrlInput(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] text-[13px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none focus:border-[#007AFF]"
                />
                <button
                  type="button"
                  onClick={handleAddImageUrl}
                  className="px-4 py-2 rounded-[8px] bg-[#007AFF] text-white text-[13px] font-semibold tracking-[-0.01em] hover:bg-[#0066D6] cursor-pointer"
                >
                  Add
                </button>
              </div>
            </div>
          </div>

          {isCompressing && uploadProgress && (
            <div className="p-3 rounded-[12px] bg-[#F2F2F7] border border-[#E5E5EA] flex items-center gap-3">
              <Loader2 className="w-4 h-4 text-[#007AFF] animate-spin shrink-0" />
              <span className="text-[12px] font-semibold text-[#1D1D1F]">{uploadProgress.stage}</span>
            </div>
          )}

          {images.length > 0 && (
            <div className="space-y-2 pt-2">
              <span className="text-[12px] font-semibold text-[#1D1D1F] block">
                Gallery ({images.length})
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-w-3xl">
                {images.map((img, idx) => {
                  const currentFit = imageFits[String(idx)] || imageFit || 'cover';

                  return (
                    <div
                      key={idx}
                      className="flex flex-col rounded-[12px] bg-[#FFFFFF] border border-[#E5E5EA] p-1.5 space-y-1.5"
                    >
                      <div className="group relative aspect-[4/3] rounded-[8px] overflow-hidden bg-[#F2F2F7] flex items-center justify-center border border-[#E5E5EA]">
                        <img
                          src={img}
                          alt={`Photo ${idx + 1}`}
                          loading="lazy"
                          decoding="async"
                          className={`w-full h-full ${currentFit === 'contain' ? 'object-contain p-1.5 bg-[#FFFFFF]' : 'object-cover'}`}
                        />
                        {idx === 0 && (
                          <span className="absolute top-1.5 left-1.5 rounded-[6px] bg-[#007AFF] text-white font-semibold text-[11px] px-2 py-0.5 select-none">
                            Cover
                          </span>
                        )}
                        <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center gap-1.5">
                          {idx !== 0 && (
                            <button
                              type="button"
                              onClick={() => handleSetPrimaryImage(idx)}
                              className="px-2.5 py-1 rounded-[6px] bg-[#FFFFFF] text-[#1D1D1F] text-[13px] font-semibold tracking-[-0.01em] cursor-pointer"
                            >
                              Cover
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRemoveImage(idx)}
                            className="p-1.5 rounded-[6px] bg-[#FF3B30] text-white font-semibold text-[13px] tracking-[-0.01em] cursor-pointer hover:bg-[#D70015]"
                            title="Delete photo"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-1 rounded-[8px] bg-[#E5E5EA]/70 p-0.5 text-[13px] font-semibold tracking-[-0.01em]">
                        <button
                          type="button"
                          onClick={() => handleUpdateImageFit(idx, 'cover')}
                          className={`py-1 rounded-[6px] text-center cursor-pointer select-none ${
                            currentFit === 'cover'
                              ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold shadow-[0_1px_1px_rgba(0,0,0,0.06)]'
                              : 'text-[#48484A] font-semibold hover:text-[#1D1D1F]'
                          }`}
                        >
                          Fill
                        </button>
                        <button
                          type="button"
                          onClick={() => handleUpdateImageFit(idx, 'contain')}
                          className={`py-1 rounded-[6px] text-center cursor-pointer select-none ${
                            currentFit === 'contain'
                              ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold shadow-[0_1px_1px_rgba(0,0,0,0.06)]'
                              : 'text-[#48484A] font-semibold hover:text-[#1D1D1F]'
                          }`}
                        >
                          Fit
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Bottom Actions Bar */}
        <div className="flex items-center justify-between p-4 rounded-[16px] bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
          <button
            type="button"
            onClick={onBack}
            className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-4 py-2 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSubmitting || isCompressing}
            className="bg-[#007AFF] hover:bg-[#0066D6] disabled:opacity-50 text-white font-semibold text-[13px] tracking-[-0.01em] px-5 py-2 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all flex items-center gap-2 cursor-pointer"
            id="save-product-bottom-btn"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-white" />
                <span>Saving...</span>
              </>
            ) : (
              <>
                <Check className="w-4 h-4 stroke-[2.5] text-white" />
                <span>{product ? 'Update Item' : 'Save Item'}</span>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
});
