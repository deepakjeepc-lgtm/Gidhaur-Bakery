import React, { useState, useMemo, useCallback } from 'react';
import {
  Package,
  AlertTriangle,
  XCircle,
  CheckCircle2,
  Search,
  Plus,
  Minus,
  RefreshCw,
  Download,
  Printer,
  TrendingUp,
  ChevronDown,
  Boxes,
  ArrowUpDown,
  X
} from 'lucide-react';
import { Product } from '../../types';
import {
  getProductStock,
  getProductLowStockThreshold,
  isItemLowStock,
  isItemOutOfStock,
  bulkUpdateInventory,
  updateProductStockQuantity,
  exportInventoryToCSV,
  printInventoryAuditSheet
} from '../../services/inventoryService';
import { triggerHaptic } from '../../utils/haptics';

interface InventoryManagementViewProps {
  products: Product[];
  categories?: string[];
  onRefreshCatalog?: () => void;
  onUpdateProducts?: (products: Product[]) => void;
}

type StockFilterType = 'all' | 'low_stock' | 'out_of_stock' | 'in_stock';
type StockSortType = 'name_asc' | 'lowest_stock' | 'highest_stock' | 'price_desc' | 'price_asc';

export const InventoryManagementView = React.memo<InventoryManagementViewProps>(({
  products,
  categories = [],
  onRefreshCatalog,
  onUpdateProducts
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [filterType, setFilterType] = useState<StockFilterType>('all');
  const [sortBy, setSortBy] = useState<StockSortType>('lowest_stock');

  // Local state for inline editing of custom quantities before Enter/Blur
  const [editingQuantities, setEditingQuantities] = useState<Record<string, string>>({});
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 2800);
  }, []);

  // Compute KPI metrics
  const kpis = useMemo(() => {
    const totalItems = products.length;
    let inStockCount = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;
    let totalUnitsInStore = 0;
    let totalRetailValue = 0;

    for (const p of products) {
      const stock = getProductStock(p);
      const isOut = isItemOutOfStock(p);
      const isLow = isItemLowStock(p);

      if (isOut) {
        outOfStockCount++;
      } else {
        inStockCount++;
        if (isLow) {
          lowStockCount++;
        }
      }

      if (!isOut) {
        totalUnitsInStore += stock;
        totalRetailValue += stock * (Number(p.price) || 0);
      }
    }

    const inStockPercent = totalItems > 0 ? Math.round((inStockCount / totalItems) * 100) : 100;

    return {
      totalItems,
      inStockCount,
      lowStockCount,
      outOfStockCount,
      totalUnitsInStore,
      totalRetailValue,
      inStockPercent
    };
  }, [products]);

  // Unique categories list
  const availableCategories = useMemo(() => {
    const catSet = new Set<string>(categories);
    products.forEach((p) => {
      if (p.category) catSet.add(p.category);
    });
    return ['all', ...Array.from(catSet)];
  }, [categories, products]);

  // Filtered and Sorted Products
  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const filtered = products.filter((p) => {
      if (q) {
        const matchName = p.name.toLowerCase().includes(q);
        const matchCat = (p.category || '').toLowerCase().includes(q);
        const matchId = p.id.toLowerCase().includes(q);
        if (!matchName && !matchCat && !matchId) return false;
      }

      if (selectedCategory !== 'all' && p.category !== selectedCategory) {
        return false;
      }

      if (filterType === 'out_of_stock' && !isItemOutOfStock(p)) return false;
      if (filterType === 'low_stock' && !isItemLowStock(p)) return false;
      if (filterType === 'in_stock' && isItemOutOfStock(p)) return false;

      return true;
    });

    return filtered.sort((a, b) => {
      const stockA = getProductStock(a);
      const stockB = getProductStock(b);

      switch (sortBy) {
        case 'lowest_stock':
          return stockA - stockB;
        case 'highest_stock':
          return stockB - stockA;
        case 'price_desc':
          return (b.price || 0) - (a.price || 0);
        case 'price_asc':
          return (a.price || 0) - (b.price || 0);
        case 'name_asc':
        default:
          return a.name.localeCompare(b.name);
      }
    });
  }, [products, searchQuery, selectedCategory, filterType, sortBy]);

  // Handle +1, -1, +5, +10, +25 quick adjust
  const handleAdjustQuantity = useCallback(
    (product: Product, delta: number) => {
      triggerHaptic('light');
      const currentStock = getProductStock(product);
      const nextStock = Math.max(0, currentStock + delta);
      const updated = updateProductStockQuantity(
        product.id,
        nextStock,
        nextStock > 0,
        getProductLowStockThreshold(product),
        products
      );
      if (updated.length > 0 && onUpdateProducts) {
        onUpdateProducts(updated);
      }
      setEditingQuantities((prev) => {
        const copy = { ...prev };
        delete copy[product.id];
        return copy;
      });
      showToast(
        `${product.name}: ${delta > 0 ? `+${delta}` : delta} → ${nextStock} IN STOCK`
      );
    },
    [products, showToast, onUpdateProducts]
  );

  // Handle direct typing of stock quantity
  const handleQuantityInputChange = (productId: string, val: string) => {
    setEditingQuantities((prev) => ({ ...prev, [productId]: val }));
  };

  const handleQuantityInputBlur = (product: Product) => {
    const rawVal = editingQuantities[product.id];
    if (rawVal === undefined) return;

    const parsed = parseInt(rawVal, 10);
    if (!isNaN(parsed) && parsed >= 0) {
      triggerHaptic('medium');
      const updated = updateProductStockQuantity(
        product.id,
        parsed,
        parsed > 0,
        getProductLowStockThreshold(product),
        products
      );
      if (updated.length > 0 && onUpdateProducts) {
        onUpdateProducts(updated);
      }
      showToast(`✓ UPDATED "${product.name}" STOCK TO ${parsed}`);
    }

    setEditingQuantities((prev) => {
      const copy = { ...prev };
      delete copy[product.id];
      return copy;
    });
  };

  // Toggle Availability (Mark Out of Stock / In Stock)
  const handleToggleAvailability = (product: Product) => {
    triggerHaptic('medium');
    const currentlyOut = isItemOutOfStock(product);
    if (currentlyOut) {
      const currentStock = getProductStock(product);
      const restoredQty = currentStock > 0 ? currentStock : 25;
      const updated = updateProductStockQuantity(
        product.id,
        restoredQty,
        true,
        getProductLowStockThreshold(product),
        products
      );
      if (updated.length > 0 && onUpdateProducts) {
        onUpdateProducts(updated);
      }
      showToast(`✓ "${product.name}" MARKED IN STOCK (${restoredQty} UNITS)`);
    } else {
      const updated = updateProductStockQuantity(
        product.id,
        0,
        false,
        getProductLowStockThreshold(product),
        products
      );
      if (updated.length > 0 && onUpdateProducts) {
        onUpdateProducts(updated);
      }
      showToast(`"${product.name}" MARKED OUT OF STOCK`);
    }
  };

  // Bulk Selection Handlers
  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAll = () => {
    if (selectedIds.size === filteredProducts.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredProducts.map((p) => p.id)));
    }
  };

  const handleBulkAction = (action: 'restock25' | 'add10' | 'markOut') => {
    if (selectedIds.size === 0) return;
    triggerHaptic('heavy');
    const ids = Array.from(selectedIds);
    let updated: Product[] = [];

    if (action === 'restock25') {
      updated = bulkUpdateInventory(ids, 'setQuantity', 25, products);
    } else if (action === 'add10') {
      updated = bulkUpdateInventory(ids, 'addQuantity', 10, products);
    } else if (action === 'markOut') {
      updated = bulkUpdateInventory(ids, 'markOutOfStock', 0, products);
    }

    if (updated.length > 0 && onUpdateProducts) {
      onUpdateProducts(updated);
    }

    showToast(`✓ APPLIED BULK UPDATE TO ${ids.length} ITEMS`);
    setSelectedIds(new Set());
  };

  return (
    <div className="space-y-4">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 rounded-[12px] bg-[#FFFFFF] backdrop-blur-none text-[#1D1D1F] px-4 py-3 flex items-center gap-2.5 border border-[#E5E5EA] shadow-[0_8px_24px_rgba(0,0,0,0.12)]">
          <CheckCircle2 className="w-4 h-4 text-[#34C759] shrink-0" />
          <span className="text-[12px] font-semibold text-[#1D1D1F]">{toastMessage}</span>
        </div>
      )}

      {/* Top Header Bar (Apple Solid Bento Header) */}
      <div className="bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="text-[22px] font-bold tracking-[-0.015em] text-[#1D1D1F]">
            Stock
          </h2>
          <span className="bg-[#F2F2F7] text-[#1D1D1F] text-[12px] font-semibold px-2.5 py-0.5 rounded-[6px] border border-[#E5E5EA]">
            {kpis.totalItems} Items · {kpis.totalUnitsInStore} Units in Store
          </span>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => exportInventoryToCSV(products)}
            title="Download full inventory CSV spreadsheet"
            className="inline-flex items-center gap-1.5 bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#48484A]" />
            <span>Export CSV</span>
          </button>

          <button
            onClick={() => printInventoryAuditSheet(products)}
            title="Print daily morning kitchen baking audit sheet"
            className="inline-flex items-center gap-1.5 bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-[#48484A]" />
            <span>Print Audit</span>
          </button>

          {onRefreshCatalog && (
            <button
              onClick={onRefreshCatalog}
              title="Refresh inventory from local catalog"
              className="inline-flex items-center gap-1.5 bg-[#007AFF] hover:bg-[#0066D6] text-white font-semibold text-[13px] tracking-[-0.01em] px-4 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-white" />
              <span>Sync</span>
            </button>
          )}
        </div>
      </div>

      {/* 1. 5 KPI SUB-CARDS */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {/* Total Tracked Items */}
        <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[12px] border border-[#E5E5EA] hover:border-[#D1D1D6] transition-all p-4 space-y-1">
          <div className="flex items-center justify-between text-[#1D1D1F]">
            <span className="text-[12px] font-semibold text-[#1D1D1F]">Tracked Items</span>
            <Package className="w-3.5 h-3.5 text-[#48484A]" />
          </div>
          <div className="font-bold text-2xl text-[#1D1D1F] tabular-nums">
            {kpis.totalItems}
          </div>
        </div>

        {/* In Stock Items */}
        <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[12px] border border-[#E5E5EA] hover:border-[#D1D1D6] transition-all p-4 space-y-1">
          <div className="flex items-center justify-between text-[#1D1D1F]">
            <span className="text-[12px] font-semibold text-[#1D1D1F]">In Stock</span>
            <CheckCircle2 className="w-3.5 h-3.5 text-[#34C759]" />
          </div>
          <div className="font-bold text-2xl text-[#248A3D] tabular-nums">
            {kpis.inStockCount}
          </div>
        </div>

        {/* Low Stock Alert */}
        <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[12px] border border-[#E5E5EA] hover:border-[#D1D1D6] transition-all p-4 space-y-1">
          <div className="flex items-center justify-between text-[#1D1D1F]">
            <span className="text-[12px] font-semibold text-[#1D1D1F]">Low Stock (≤ 5)</span>
            <AlertTriangle className="w-3.5 h-3.5 text-[#FF9500]" />
          </div>
          <div className="font-bold text-2xl text-[#C96F00] tabular-nums">
            {kpis.lowStockCount}
          </div>
        </div>

        {/* Out of Stock / Sold Out */}
        <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[12px] border border-[#E5E5EA] hover:border-[#D1D1D6] transition-all p-4 space-y-1">
          <div className="flex items-center justify-between text-[#1D1D1F]">
            <span className="text-[12px] font-semibold text-[#1D1D1F]">Sold Out (0)</span>
            <XCircle className="w-3.5 h-3.5 text-[#FF3B30]" />
          </div>
          <div className="font-bold text-2xl text-[#D70015] tabular-nums">
            {kpis.outOfStockCount}
          </div>
        </div>

        {/* Retail Inventory Value */}
        <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[12px] border border-[#E5E5EA] hover:border-[#D1D1D6] transition-all p-4 space-y-1 col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between text-[#1D1D1F]">
            <span className="text-[12px] font-semibold text-[#1D1D1F]">Retail Value</span>
            <TrendingUp className="w-3.5 h-3.5 text-[#007AFF]" />
          </div>
          <div className="font-bold text-2xl text-[#1D1D1F] tabular-nums">
            ₹{kpis.totalRetailValue.toLocaleString('en-IN')}
          </div>
        </div>
      </div>

      {/* 2. SMART SEARCH & FILTER TOOLBAR */}
      <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 space-y-3">
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          {/* Live Search */}
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-[#48484A] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter items by name, category, or SKU..."
              className="w-full pl-8 pr-8 py-1.5 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 text-[13px] font-medium text-[#1D1D1F] placeholder-[#8E8E93] focus:outline-none transition-all"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#48484A] hover:text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Category & Sort Dropdowns */}
          <div className="flex items-center gap-2">
            <div className="relative shrink-0">
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="appearance-none pl-3 pr-8 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] text-[13px] font-medium text-[#1D1D1F] cursor-pointer focus:outline-none focus:border-[#007AFF]"
              >
                <option value="all">All Categories</option>
                {availableCategories
                  .filter((c) => c !== 'all')
                  .map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[#48484A] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>

            <div className="relative shrink-0">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as StockSortType)}
                className="appearance-none pl-3 pr-8 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] text-[13px] font-medium text-[#1D1D1F] cursor-pointer focus:outline-none focus:border-[#007AFF]"
              >
                <option value="lowest_stock">Lowest Stock First</option>
                <option value="highest_stock">Highest Stock First</option>
                <option value="name_asc">Name (A-Z)</option>
                <option value="price_desc">Price: High to Low</option>
                <option value="price_asc">Price: Low to High</option>
              </select>
              <ArrowUpDown className="w-3.5 h-3.5 text-[#48484A] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
          </div>
        </div>

        {/* Quick Filter Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E5E5EA]">
          <div className="bg-[#E5E5EA]/70 p-1 rounded-[10px] flex flex-wrap gap-1">
            <button
              onClick={() => setFilterType('all')}
              className={
                filterType === 'all'
                  ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_2px_rgba(0,0,0,0.08)] cursor-pointer tabular-nums'
                  : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] cursor-pointer tabular-nums'
              }
            >
              All Items ({products.length})
            </button>

            <button
              onClick={() => setFilterType('in_stock')}
              className={
                filterType === 'in_stock'
                  ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_2px_rgba(0,0,0,0.08)] cursor-pointer flex items-center gap-1.5 tabular-nums'
                  : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] cursor-pointer flex items-center gap-1.5 tabular-nums'
              }
            >
              <span>In Stock ({kpis.inStockCount})</span>
            </button>

            <button
              onClick={() => setFilterType('low_stock')}
              className={
                filterType === 'low_stock'
                  ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_2px_rgba(0,0,0,0.08)] cursor-pointer flex items-center gap-1.5 tabular-nums'
                  : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] cursor-pointer flex items-center gap-1.5 tabular-nums'
              }
            >
              <span>Low Stock ({kpis.lowStockCount})</span>
            </button>

            <button
              onClick={() => setFilterType('out_of_stock')}
              className={
                filterType === 'out_of_stock'
                  ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_2px_rgba(0,0,0,0.08)] cursor-pointer flex items-center gap-1.5 tabular-nums'
                  : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] cursor-pointer flex items-center gap-1.5 tabular-nums'
              }
            >
              <span>Sold Out ({kpis.outOfStockCount})</span>
            </button>
          </div>

          <div className="text-[12px] font-semibold text-[#1D1D1F] tabular-nums">
            Showing <strong>{filteredProducts.length}</strong> items
          </div>
        </div>
      </div>

      {/* Floating Bulk Action Bar when items selected */}
      {selectedIds.size > 0 && (
        <div className="bg-[#FFFFFF] backdrop-blur-none text-[#1D1D1F] p-3.5 rounded-[12px] border-2 border-[#007AFF] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-[6px] bg-[#007AFF] text-white text-[12px] font-semibold tabular-nums">
              {selectedIds.size}
            </span>
            <span className="text-[12px] font-semibold text-[#1D1D1F]">Items Selected</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => handleBulkAction('add10')}
              className="px-3 py-1.5 rounded-[8px] bg-[#F2F2F7] hover:bg-[#E5E5EA] border border-[#E5E5EA] text-[13px] font-semibold tracking-[-0.01em] cursor-pointer text-[#1D1D1F]"
            >
              +10 Units
            </button>
            <button
              onClick={() => handleBulkAction('restock25')}
              className="px-3 py-1.5 rounded-[8px] bg-[#007AFF] text-white hover:bg-[#0066D6] text-[13px] font-semibold tracking-[-0.01em] cursor-pointer"
            >
              Set 25 In Stock
            </button>
            <button
              onClick={() => handleBulkAction('markOut')}
              className="px-3 py-1.5 rounded-[8px] bg-[#F2F2F7] hover:bg-[#FF3B30]/10 border border-[#FF3B30]/30 text-[#FF3B30] text-[13px] font-semibold tracking-[-0.01em] cursor-pointer"
            >
              Mark Sold Out
            </button>
            <button
              onClick={() => setSelectedIds(new Set())}
              className="p-1.5 text-[#48484A] hover:text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] cursor-pointer"
              title="Clear selection"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* 3. STOCK CONTROL TABLE / LIST */}
      <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] overflow-hidden">
        {filteredProducts.length === 0 ? (
          <div className="text-center py-16 px-4 space-y-3">
            <div className="w-12 h-12 rounded-[10px] bg-[#F2F2F7] border border-[#E5E5EA] flex items-center justify-center mx-auto text-[#48484A]">
              <Boxes className="w-6 h-6" />
            </div>
            <h3 className="font-bold text-[16px] text-[#1D1D1F] tracking-[-0.015em]">
              No Inventory Items Found
            </h3>
            {searchQuery && (
              <button
                onClick={() => {
                  setSearchQuery('');
                  setFilterType('all');
                  setSelectedCategory('all');
                }}
                className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all cursor-pointer"
              >
                Reset All Filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-[#F2F2F7] border-b border-[#E5E5EA] text-[12px] font-semibold text-[#1D1D1F]">
                  <th className="py-3 pl-4 pr-2 w-10">
                    <input
                      type="checkbox"
                      checked={selectedIds.size > 0 && selectedIds.size === filteredProducts.length}
                      onChange={handleSelectAll}
                      className="rounded border-[#D1D1D6] bg-[#FFFFFF] accent-[#007AFF] cursor-pointer w-4 h-4"
                    />
                  </th>
                  <th className="py-3 px-3">Item Details</th>
                  <th className="py-3 px-3">Price</th>
                  <th className="py-3 px-3 text-center">Live Status</th>
                  <th className="py-3 px-3 text-center">Quick Stock Adjuster</th>
                  <th className="py-3 pr-4 pl-3 text-right">Instant Toggle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E5EA]">
                {filteredProducts.map((product) => {
                  const stock = getProductStock(product);
                  const isOut = isItemOutOfStock(product);
                  const isLow = isItemLowStock(product);
                  const isSelected = selectedIds.has(product.id);
                  const currentInputValue = editingQuantities[product.id] ?? String(stock);

                  return (
                    <tr
                      key={product.id}
                      className={`hover:bg-[#F2F2F7] transition-colors ${
                        isSelected ? 'bg-[#F2F7FF]' : 'bg-[#FFFFFF]'
                      }`}
                    >
                      {/* Checkbox */}
                      <td className="py-3 pl-4 pr-2">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => handleToggleSelect(product.id)}
                          className="rounded border-[#D1D1D6] bg-[#FFFFFF] accent-[#007AFF] cursor-pointer w-4 h-4"
                        />
                      </td>

                      {/* Item Details (Thumbnail, Name, Category) */}
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-3">
                          <div className="w-11 h-11 rounded-[8px] overflow-hidden bg-[#F2F2F7] shrink-0 border border-[#E5E5EA] aspect-square">
                            {product.imageUrl ? (
                              <img
                                src={product.imageUrl}
                                alt={product.name}
                                className="w-full h-full object-cover"
                                loading="lazy"
                                decoding="async"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-[#48484A]">
                                <Package className="w-4 h-4" />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0">
                            <h4 className="font-bold text-[16px] text-[#1D1D1F] tracking-[-0.015em] truncate max-w-[200px] sm:max-w-xs">
                              {product.name}
                            </h4>
                            <div className="flex items-center gap-2 text-[12px] font-semibold text-[#1D1D1F]">
                              <span className="font-semibold text-[#48484A]">{product.category || 'Bakery'}</span>
                              <span>·</span>
                              <span className="text-[#48484A]">
                                SKU: {product.id.slice(-6)}
                              </span>
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Retail Price */}
                      <td className="py-3 px-3 font-bold text-[#1D1D1F] text-[14px] tabular-nums">
                        ₹{product.price}
                      </td>

                      {/* Live Stock Badge & Threshold Customizer */}
                      <td className="py-3 px-3 text-center">
                        <div>
                          {isOut ? (
                            <span className="inline-flex items-center gap-1.5 bg-[#FF3B30]/10 text-[#D70015] border border-[#FF3B30]/25 text-[12px] font-semibold px-2 py-0.5 rounded-[6px] tabular-nums">
                              Sold Out (0)
                            </span>
                          ) : isLow ? (
                            <span className="inline-flex items-center gap-1.5 bg-[#FF9500]/10 text-[#C96F00] border border-[#FF9500]/25 text-[12px] font-semibold px-2 py-0.5 rounded-[6px] tabular-nums">
                              Low Stock ({stock})
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 bg-[#34C759]/10 text-[#248A3D] border border-[#34C759]/25 text-[12px] font-semibold px-2 py-0.5 rounded-[6px] tabular-nums">
                              In Stock ({stock})
                            </span>
                          )}

                          <div className="mt-1.5 flex items-center justify-center gap-1 text-[12px] font-semibold text-[#48484A]">
                            <span>Alert if ≤</span>
                            <input
                              type="number"
                              min="1"
                              max="100"
                              defaultValue={getProductLowStockThreshold(product)}
                              onBlur={(e) => {
                                const val = parseInt(e.target.value, 10);
                                if (!isNaN(val) && val >= 0) {
                                  updateProductStockQuantity(product.id, stock, undefined, val, products);
                                  showToast(`✓ Alert threshold set to ≤ ${val} for "${product.name}"`);
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  (e.target as HTMLInputElement).blur();
                                }
                              }}
                              title="Set low stock alert threshold for this item (default 5)"
                              className="w-10 text-center font-semibold text-[12px] rounded-[6px] bg-[#FFFFFF] border border-[#D1D1D6] px-1 py-0.5 text-[#1D1D1F] focus:outline-none focus:border-[#007AFF] tabular-nums"
                            />
                          </div>
                        </div>
                      </td>

                      {/* Quick Adjust Stepper: Apple Segmented Stepper Pill */}
                      <td className="py-3 px-3 text-center">
                        <div className="inline-flex items-center bg-[#F2F2F7] border border-[#E5E5EA] rounded-[8px] overflow-hidden">
                          <button
                            onClick={() => handleAdjustQuantity(product, -5)}
                            disabled={stock <= 0}
                            title="Deduct 5 items"
                            className="px-2 py-1 text-[13px] font-semibold tracking-[-0.01em] text-[#48484A] hover:text-[#1D1D1F] hover:bg-[#E5E5EA] disabled:opacity-30 cursor-pointer border-r border-[#E5E5EA] transition-colors"
                          >
                            -5
                          </button>

                          <button
                            onClick={() => handleAdjustQuantity(product, -1)}
                            disabled={stock <= 0}
                            title="Deduct 1 item"
                            className="p-1.5 text-[#48484A] hover:text-[#1D1D1F] hover:bg-[#E5E5EA] font-semibold text-[13px] tracking-[-0.01em] disabled:opacity-30 cursor-pointer border-r border-[#E5E5EA] transition-colors"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>

                          <input
                            type="number"
                            min="0"
                            value={currentInputValue}
                            onChange={(e) => handleQuantityInputChange(product.id, e.target.value)}
                            onBlur={() => handleQuantityInputBlur(product)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleQuantityInputBlur(product);
                            }}
                            className="apple-stepper-input w-14 text-center font-medium text-[13px] bg-[#FFFFFF] border-0 py-1 px-1 focus:outline-none text-[#1D1D1F] tabular-nums"
                            title="Type exact stock number and press Enter or click outside"
                          />

                          <button
                            onClick={() => handleAdjustQuantity(product, 1)}
                            title="Add 1 item"
                            className="p-1.5 text-[#48484A] hover:text-[#1D1D1F] hover:bg-[#E5E5EA] font-semibold text-[13px] tracking-[-0.01em] cursor-pointer border-l border-[#E5E5EA] transition-colors"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>

                          <button
                            onClick={() => handleAdjustQuantity(product, 5)}
                            title="Add 5 items"
                            className="px-2 py-1 text-[13px] font-semibold tracking-[-0.01em] text-[#48484A] hover:text-[#1D1D1F] hover:bg-[#E5E5EA] cursor-pointer border-l border-[#E5E5EA] transition-colors"
                          >
                            +5
                          </button>
                        </div>
                      </td>

                      {/* Quick Toggle: Mark In Stock / Out of Stock */}
                      <td className="py-3 pr-4 pl-3 text-right">
                        <button
                          onClick={() => handleToggleAvailability(product)}
                          className={`font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[8px] active:scale-[0.98] transition-all cursor-pointer ${
                            isOut
                              ? 'bg-[#007AFF] hover:bg-[#0066D6] text-white shadow-[0_1px_2px_rgba(0,122,255,0.2)]'
                              : 'bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] border border-[#E5E5EA]'
                          }`}
                        >
                          {isOut ? 'Restock (+25)' : 'Mark Sold Out'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
});

InventoryManagementView.displayName = 'InventoryManagementView';
