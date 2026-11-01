import React, { useState, useMemo, memo } from 'react';
import {
  ArrowLeft,
  Search,
  Check,
  Plus,
  Trash2,
  Layers,
  Save,
  Tag,
  AlertCircle
} from 'lucide-react';
import { Product } from '../../types';
import {
  saveProductGroup,
  unlinkEntireGroup
} from '../../services/productService';

interface ProductLinkGroupScreenProps {
  product?: Product | null;
  allProducts: Product[];
  onBack: () => void;
  onSuccess: (message: string) => void;
}

export const ProductLinkGroupScreen: React.FC<ProductLinkGroupScreenProps> = memo(({
  product,
  allProducts,
  onBack,
  onSuccess
}) => {
  const existingGroups = useMemo(() => {
    const map = new Map<string, { groupId: string; groupName: string; count: number; items: Product[] }>();
    for (const p of allProducts) {
      if (p.groupId) {
        const item = map.get(p.groupId) || {
          groupId: p.groupId,
          groupName: p.groupName || 'Variant Group',
          count: 0,
          items: []
        };
        item.count += 1;
        item.items.push(p);
        map.set(p.groupId, item);
      }
    }
    return Array.from(map.values());
  }, [allProducts]);

  const initialGroupId = useMemo(() => {
    if (product?.groupId) {
      return product.groupId;
    }
    return 'new';
  }, [product]);

  const [activeGroupId, setActiveGroupId] = useState<string>(initialGroupId);

  const [groupNameInput, setGroupNameInput] = useState<string>(() => {
    if (product?.groupId && product?.groupName) {
      return product.groupName;
    }
    if (product && !product.groupId) {
      const baseName = product.name.replace(/\s*\d+.*$/, '').trim();
      return baseName ? `${baseName} Collection` : `${product.name} Options`;
    }
    return '';
  });

  const [selectedProductIds, setSelectedProductIds] = useState<string[]>(() => {
    if (product?.groupId) {
      return allProducts.filter((p) => p.groupId === product.groupId).map((p) => p.id);
    }
    if (product) {
      return [product.id];
    }
    return [];
  });

  const [originalProductIds, setOriginalProductIds] = useState<string[]>(() => {
    if (product?.groupId) {
      return allProducts.filter((p) => p.groupId === product.groupId).map((p) => p.id);
    }
    return [];
  });

  const [customLabels, setCustomLabels] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    if (product?.groupId) {
      allProducts
        .filter((p) => p.groupId === product.groupId)
        .forEach((p) => {
          if (p.groupVariantLabel) {
            map[p.id] = p.groupVariantLabel;
          }
        });
    } else if (product?.groupVariantLabel) {
      map[product.id] = product.groupVariantLabel;
    }
    return map;
  });

  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);

  const handleSelectGroup = (groupId: string) => {
    setActiveGroupId(groupId);
    setIsConfirmingDelete(false);
    setStatusMessage(null);

    if (groupId === 'new') {
      setGroupNameInput('');
      setSelectedProductIds(product && !product.groupId ? [product.id] : []);
      setOriginalProductIds([]);
      setCustomLabels({});
    } else {
      const matched = existingGroups.find((g) => g.groupId === groupId);
      if (matched) {
        setGroupNameInput(matched.groupName);
        const ids = matched.items.map((p) => p.id);
        setSelectedProductIds(ids);
        setOriginalProductIds(ids);
        const labels: Record<string, string> = {};
        matched.items.forEach((p) => {
          if (p.groupVariantLabel) {
            labels[p.id] = p.groupVariantLabel;
          }
        });
        setCustomLabels(labels);
      }
    }
  };

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [isSaving, setIsSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of allProducts) {
      if (p.category) set.add(p.category);
    }
    return Array.from(set);
  }, [allProducts]);

  const filteredCatalog = useMemo(() => {
    return allProducts.filter((p) => {
      if (selectedCategory !== 'all' && p.category !== selectedCategory) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          p.name.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          (p.groupName && p.groupName.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [allProducts, selectedCategory, searchQuery]);

  const includedProducts = useMemo(() => {
    const idSet = new Set(selectedProductIds);
    return allProducts.filter((p) => idSet.has(p.id));
  }, [allProducts, selectedProductIds]);

  const handleToggleProduct = (targetProd: Product) => {
    setSelectedProductIds((prev) => {
      if (prev.includes(targetProd.id)) {
        return prev.filter((id) => id !== targetProd.id);
      } else {
        return [...prev, targetProd.id];
      }
    });
  };

  const handleLabelChange = (productId: string, val: string) => {
    setCustomLabels((prev) => ({
      ...prev,
      [productId]: val
    }));
  };

  const handleSaveGroup = async () => {
    const cleanName = groupNameInput.trim();
    if (!cleanName) {
      setStatusMessage('Please enter a group name.');
      return;
    }

    if (selectedProductIds.length === 0) {
      setStatusMessage('Please select at least 1 product.');
      return;
    }

    setIsSaving(true);
    setStatusMessage(null);

    try {
      const finalGroupId = activeGroupId === 'new' ? `group_${Date.now()}` : activeGroupId;

      await saveProductGroup({
        groupId: finalGroupId,
        groupName: cleanName,
        productIds: selectedProductIds,
        itemLabels: customLabels,
        previousProductIds: originalProductIds
      });

      onSuccess(`✓ Group "${cleanName}" saved (${selectedProductIds.length} products)`);
    } catch (err: any) {
      console.error('Error saving product group:', err);
      setStatusMessage(`Error saving group: ${err?.message || 'Please try again'}`);
      setIsSaving(false);
    }
  };

  const handleDissolveGroup = async () => {
    if (activeGroupId === 'new') return;

    setIsSaving(true);
    setStatusMessage(null);

    try {
      await unlinkEntireGroup(activeGroupId, allProducts);
      onSuccess(`✓ Group "${groupNameInput}" dissolved.`);
    } catch (err: any) {
      console.error('Error dissolving group:', err);
      setStatusMessage(`Failed to delete group: ${err?.message || 'Please try again'}`);
      setIsSaving(false);
      setIsConfirmingDelete(false);
    }
  };

  return (
    <div className="space-y-4 pb-20">
      {/* Top Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-[#48484A]" />
            <span>Back</span>
          </button>

          <h2 className="font-bold text-[22px] tracking-[-0.015em] text-[#1D1D1F] truncate">
            Link &amp; Group Products
          </h2>
        </div>

        <div className="hidden sm:flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onBack}
            disabled={isSaving}
            className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={handleSaveGroup}
            disabled={isSaving}
            className="bg-[#007AFF] hover:bg-[#0066D6] text-white font-semibold text-[13px] tracking-[-0.01em] px-4 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5 text-white" />
            <span>
              {isSaving ? 'Saving...' : `Save Group (${selectedProductIds.length})`}
            </span>
          </button>
        </div>
      </div>

      {/* Group Switcher Tabs */}
      <div className="bg-[#FFFFFF] backdrop-blur-none p-3 rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => handleSelectGroup('new')}
          className={`px-3.5 py-1.5 rounded-[8px] text-[13px] tracking-[-0.01em] shrink-0 flex items-center gap-1.5 cursor-pointer border ${
            activeGroupId === 'new'
              ? 'bg-[#007AFF] text-white border-[#007AFF] font-semibold'
              : 'bg-[#F2F2F7] text-[#48484A] border-[#E5E5EA] hover:text-[#1D1D1F] hover:bg-[#E5E5EA] font-semibold'
          }`}
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Group</span>
        </button>

        <div className="h-4 w-px bg-[#E5E5EA] shrink-0 mx-1" />

        {existingGroups.map((g) => {
          const isCurrent = activeGroupId === g.groupId;
          return (
            <button
              key={g.groupId}
              type="button"
              onClick={() => handleSelectGroup(g.groupId)}
              className={`px-3.5 py-1.5 rounded-[8px] text-[13px] tracking-[-0.01em] shrink-0 flex items-center gap-2 cursor-pointer border ${
                isCurrent
                  ? 'bg-[#007AFF] text-white border-[#007AFF] font-semibold'
                  : 'bg-[#F2F2F7] text-[#48484A] border-[#E5E5EA] hover:text-[#1D1D1F] hover:bg-[#E5E5EA] font-semibold'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>{g.groupName}</span>
              <span
                className={`text-[12px] font-semibold px-1.5 py-0.2 rounded-[5px] ${
                  isCurrent ? 'bg-white/20 text-white' : 'bg-[#FFFFFF] text-[#1D1D1F] border border-[#E5E5EA]'
                }`}
              >
                {g.count}
              </span>
            </button>
          );
        })}
      </div>

      {statusMessage && (
        <div className="p-3 rounded-[12px] bg-[#FFFFFF] backdrop-blur-none border border-[#FF9500]/40 text-[#1D1D1F] text-[13px] font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-[#FF9500] shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {/* 1. Group Name Input Box */}
      <div className="bg-[#FFFFFF] backdrop-blur-none p-4 sm:p-5 rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] space-y-2">
        <label className="block text-[12px] font-semibold text-[#1D1D1F]">
          Group Name / Collection Title *
        </label>

        <div className="relative">
          <Layers className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#48484A]" />
          <input
            type="text"
            value={groupNameInput}
            onChange={(e) => setGroupNameInput(e.target.value)}
            placeholder="e.g. Red Bull Flavours, Foil Balloon Numbers (0-9)..."
            className="w-full pl-10 pr-4 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 text-[13px] font-medium text-[#1D1D1F] placeholder-[#8E8E93] focus:outline-none transition-all"
          />
        </div>
      </div>

      {/* 2. Selected Products in this Group */}
      <div className="bg-[#FFFFFF] backdrop-blur-none p-4 sm:p-5 rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] space-y-3.5">
        <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#E5E5EA]">
          <h3 className="font-bold text-[16px] text-[#1D1D1F] tracking-[-0.015em]">
            Linked Products ({includedProducts.length})
          </h3>
          <span className="text-[12px] font-semibold text-[#248A3D] bg-[#34C759]/10 px-2 py-0.5 rounded-[6px] border border-[#34C759]/25">
            {includedProducts.length} Linked
          </span>
        </div>

        {includedProducts.length === 0 ? (
          <div className="p-8 rounded-[12px] border border-dashed border-[#D1D1D6] bg-[#F2F2F7] text-center">
            <p className="text-[13px] font-semibold text-[#48484A]">
              No products linked yet
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {includedProducts.map((prod) => (
              <div
                key={prod.id}
                className="p-3 rounded-[12px] bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] hover:border-[#D1D1D6] transition-all flex items-center gap-3 relative"
              >
                <div className="w-14 aspect-[4/3] rounded-[8px] overflow-hidden bg-[#F2F2F7] border border-[#E5E5EA] shrink-0 relative">
                  {prod.imageUrl ? (
                    <img
                      src={prod.imageUrl}
                      alt={prod.name}
                      className={`w-full h-full ${
                        prod.imageFit === 'contain' ? 'object-contain p-0.5 bg-[#FFFFFF]' : 'object-cover bg-[#F2F2F7]'
                      }`}
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center font-semibold text-[#48484A] text-[12px]">
                      {prod.name.slice(0, 2)}
                    </div>
                  )}
                </div>

                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="flex items-center justify-between gap-1">
                    <h4 className="font-bold text-[15px] text-[#1D1D1F] tracking-[-0.015em] truncate">
                      {prod.name}
                    </h4>
                    <span className="font-bold text-[14px] text-[#1D1D1F] shrink-0">
                      ₹{prod.price}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Tag className="w-3 h-3 text-[#48484A] shrink-0" />
                    <input
                      type="text"
                      value={customLabels[prod.id] ?? prod.groupVariantLabel ?? ''}
                      onChange={(e) => handleLabelChange(prod.id, e.target.value)}
                      placeholder={`Label (e.g. ${prod.name.split(' ')[0]})`}
                      className="w-full px-2.5 py-1 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 text-[13px] font-medium text-[#1D1D1F] placeholder-[#8E8E93] focus:outline-none transition-all"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleToggleProduct(prod)}
                  className="text-[#48484A] hover:text-[#FF3B30] hover:bg-[#FF3B30]/10 font-semibold text-[13px] tracking-[-0.01em] rounded-[6px] p-1.5 transition-colors flex items-center justify-center cursor-pointer shrink-0"
                  title="Remove from group"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 3. Catalog Products Selector */}
      <div className="bg-[#FFFFFF] backdrop-blur-none p-4 sm:p-5 rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E5E5EA]">
          <h3 className="font-bold text-[16px] text-[#1D1D1F] tracking-[-0.015em]">
            Select Catalog Items
          </h3>

          <div className="relative w-full sm:w-64 shrink-0">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#48484A]" />
            <input
              type="text"
              placeholder="Filter catalog items..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 text-[13px] font-medium text-[#1D1D1F] placeholder-[#8E8E93] focus:outline-none transition-all"
            />
          </div>
        </div>

        {/* Category Filter Strip */}
        <div className="bg-[#E5E5EA]/70 p-1 rounded-[10px] flex items-center gap-1 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={
              selectedCategory === 'all'
                ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_2px_rgba(0,0,0,0.08)] whitespace-nowrap shrink-0 cursor-pointer'
                : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] whitespace-nowrap shrink-0 cursor-pointer'
            }
          >
            All ({allProducts.length})
          </button>
          {categories.map((c) => {
            const count = allProducts.filter((p) => p.category === c).length;
            return (
              <button
                key={c}
                type="button"
                onClick={() => setSelectedCategory(c)}
                className={
                  selectedCategory === c
                    ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_2px_rgba(0,0,0,0.08)] whitespace-nowrap shrink-0 cursor-pointer'
                    : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] whitespace-nowrap shrink-0 cursor-pointer'
                }
              >
                {c} ({count})
              </button>
            );
          })}
        </div>

        {/* Catalog Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5">
          {filteredCatalog.map((prod) => {
            const isSelected = selectedProductIds.includes(prod.id);
            const isInOtherGroup = prod.groupId && prod.groupId !== activeGroupId;

            return (
              <div
                key={prod.id}
                onClick={() => handleToggleProduct(prod)}
                className={`p-3 rounded-[12px] cursor-pointer flex items-center gap-2.5 transition-all ${
                  isSelected
                    ? 'bg-[#F2F7FF] border-2 border-[#007AFF]'
                    : 'bg-[#FFFFFF] backdrop-blur-none hover:border-[#D1D1D6] border border-[#E5E5EA]'
                }`}
              >
                <div className="w-12 aspect-[4/3] rounded-[8px] overflow-hidden bg-[#F2F2F7] border border-[#E5E5EA] shrink-0 relative">
                  {prod.imageUrl ? (
                    <img
                      src={prod.imageUrl}
                      alt={prod.name}
                      className={`w-full h-full ${
                        prod.imageFit === 'contain' ? 'object-contain p-0.5 bg-[#FFFFFF]' : 'object-cover bg-[#F2F2F7]'
                      }`}
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center font-semibold text-[#48484A] text-[12px]">
                      {prod.name.slice(0, 2)}
                    </div>
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between">
                    <span className={`text-[14px] font-bold tracking-[-0.015em] truncate ${isSelected ? 'text-[#007AFF]' : 'text-[#1D1D1F]'}`}>
                      {prod.name}
                    </span>
                    <span className={`font-bold text-[14px] ml-1 shrink-0 ${isSelected ? 'text-[#007AFF]' : 'text-[#1D1D1F]'}`}>
                      ₹{prod.price}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span className="text-[12px] font-semibold text-[#48484A] truncate">
                      {prod.category}
                    </span>
                    {isInOtherGroup && (
                      <span className="text-[12px] font-semibold text-[#C96F00] bg-[#FF9500]/10 px-1.5 py-0.2 rounded-[5px] border border-[#FF9500]/25 truncate max-w-[90px]">
                        {prod.groupName || 'Linked'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Crisp iOS style rounded check badge */}
                <div
                  className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-all ${
                    isSelected
                      ? 'bg-[#007AFF] text-white shadow-[0_1px_2px_rgba(0,122,255,0.25)]'
                      : 'border border-[#D1D1D6] bg-[#FFFFFF] text-transparent'
                  }`}
                >
                  <Check className="w-3 h-3 stroke-[3] text-white" />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Bottom Sticky Actions Bar */}
      <div className="sticky bottom-3 z-20 bg-[#FFFFFF] backdrop-blur-none p-3.5 rounded-[16px] border border-[#E5E5EA] shadow-[0_4px_16px_rgba(0,0,0,0.06)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          {activeGroupId !== 'new' && (
            <div>
              {isConfirmingDelete ? (
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 bg-[#F2F2F7] border border-[#E5E5EA] rounded-[10px] p-2">
                  <span className="text-[12px] font-semibold text-[#1D1D1F]">
                    Dissolve &quot;{groupNameInput}&quot;?
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDissolveGroup}
                      disabled={isSaving}
                      className="px-3 py-1 rounded-[6px] bg-[#FF3B30] hover:bg-[#D70015] text-white text-[13px] font-semibold tracking-[-0.01em] cursor-pointer disabled:opacity-50"
                    >
                      {isSaving ? 'Deleting...' : 'Confirm'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsConfirmingDelete(false)}
                      disabled={isSaving}
                      className="px-2.5 py-1 rounded-[6px] bg-[#FFFFFF] border border-[#E5E5EA] text-[#1D1D1F] text-[13px] font-semibold tracking-[-0.01em] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsConfirmingDelete(true)}
                  disabled={isSaving}
                  className="px-3.5 py-1.5 rounded-[8px] text-[13px] font-semibold tracking-[-0.01em] text-[#FF3B30] border border-[#FF3B30]/25 hover:bg-[#FF3B30]/10 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 w-full sm:w-auto transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Dissolve Group</span>
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
          <button
            type="button"
            onClick={onBack}
            disabled={isSaving}
            className="flex-1 sm:flex-initial bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-4 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50 text-center"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={handleSaveGroup}
            disabled={isSaving}
            className="flex-1 sm:flex-initial bg-[#007AFF] hover:bg-[#0066D6] text-white font-semibold text-[13px] tracking-[-0.01em] px-5 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 text-center"
          >
            <Save className="w-3.5 h-3.5 text-white" />
            <span>
              {isSaving ? 'Saving...' : `Save Group (${selectedProductIds.length})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
});

ProductLinkGroupScreen.displayName = 'ProductLinkGroupScreen';
