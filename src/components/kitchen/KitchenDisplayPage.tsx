import React, { useState, useEffect, useMemo } from 'react';
import {
  ChefHat,
  Clock,
  Bike,
  CheckCircle2,
  AlertCircle,
  Volume2,
  VolumeX,
  LogOut,
  Check,
  Phone,
  Search,
  Timer,
  PackageCheck,
  ArrowLeft,
} from 'lucide-react';
import { doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../../firebase/config';
import { subscribeToSharedOrders } from '../../services/orderListenerService';
import { Order, DeliveryAgent, KitchenStaff } from '../../types';
import { subscribeToDeliveryAgents, getLocalRestaurantSettings } from '../../services/staffService';
import { deductStockForAcceptedOrder } from '../../services/inventoryService';
import { sendOrderStatusEmail } from '../../services/customerEmailService';
import { isOrderFromToday } from '../../services/orderArchiveService';
import { playOrderAlertChime } from '../../utils/sound';
import { getStaffAuthHeaders } from '../../utils/securityClient';
import { getCachedRegisteredUsers } from '../customerUserHelper';
import { getCachedUserPresets } from '../admin/userPresetsHelper';
import {
  isFoodItem,
  isNonFoodItem,
  getOrderFoodItems,
  getOrderCategoryClassification,
} from '../../utils/orderCategoryHelper';
import {
  saveActiveKitchenTab,
  getSavedActiveKitchenTab,
  saveScrollPosition,
  restoreScrollPosition,
} from '../../utils/scrollStateStorage';

interface KitchenDisplayPageProps {
  currentChef:
    | KitchenStaff
    | {
        id?: string;
        name: string;
        email: string;
        phone?: string;
        role?: string;
        profilePhoto?: string;
        bannerPhoto?: string;
      };
  onLogout: () => void;
  onBackToStore: () => void;
  isAdminPreview?: boolean;
  allChefs?: KitchenStaff[];
  onSwitchChef?: (chef: KitchenStaff) => void;
  onExitPreview?: () => void;
}

export const KitchenDisplayPage: React.FC<KitchenDisplayPageProps> = ({
  currentChef,
  onLogout,
  onBackToStore,
  isAdminPreview = false,
  allChefs = [],
  onSwitchChef,
  onExitPreview,
}) => {
  const [orders, setOrders] = useState<Order[]>([]);
  const [deliveryAgents, setDeliveryAgents] = useState<DeliveryAgent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTabState] = useState<'cooking' | 'dispatched' | 'all'>(() =>
    getSavedActiveKitchenTab('cooking')
  );

  // Resolve full profile photo & banner from Registered Users cache in 0ms
  const resolvedProfile = useMemo(() => {
    const presets = getCachedUserPresets();
    const users = getCachedRegisteredUsers();
    const chefId = (currentChef as any).id;
    const chefPhone = (currentChef as any).phone;
    const matched = users.find(
      (u) =>
        (chefId && u.uid === chefId) ||
        (currentChef.email && u.EMAIL?.toLowerCase() === currentChef.email.toLowerCase()) ||
        (chefPhone && u.PHONE?.replace(/\D/g, '').slice(-10) === chefPhone.replace(/\D/g, '').slice(-10))
    );
    const profilePhoto =
      (currentChef as any).profilePhoto ||
      matched?.profilePhoto ||
      presets.profilePhotos[0] ||
      '';
    const bannerPhoto =
      (currentChef as any).bannerPhoto ||
      matched?.bannerPhoto ||
      presets.banners[0] ||
      'linear-gradient(135deg, #FEF3C7 0%, #FCE7F3 50%, #E0F2FE 100%)';
    const phone = chefPhone || matched?.PHONE || '';
    return { profilePhoto, bannerPhoto, phone };
  }, [currentChef]);

  const isGradientBanner =
    resolvedProfile.bannerPhoto.startsWith('linear-gradient') ||
    resolvedProfile.bannerPhoto.startsWith('radial-gradient');

  const handleTabChange = (newTab: 'cooking' | 'dispatched' | 'all') => {
    if (newTab === activeTab) return;
    saveScrollPosition(`kitchen_${activeTab}`, window.scrollY);
    setActiveTabState(newTab);
    saveActiveKitchenTab(newTab);
    restoreScrollPosition(`kitchen_${newTab}`);
  };

  const setActiveTab = handleTabChange;

  useEffect(() => {
    restoreScrollPosition(`kitchen_${activeTab}`, 6);
  }, []);

  useEffect(() => {
    const onScroll = () => {
      saveScrollPosition(`kitchen_${activeTab}`, window.scrollY);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [activeTab]);

  const [soundEnabled, setSoundEnabled] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedOrderForDispatch, setSelectedOrderForDispatch] = useState<Order | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string>('');
  const [isDispatching, setIsDispatching] = useState(false);
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const unsubscribe = subscribeToSharedOrders((fetched) => {
      setIsLoading(false);
      setOrders(fetched.filter((o) => isOrderFromToday(o)));
    });
    return () => unsubscribe();
  }, []);

  // Live Delivery Riders from User Tab (role === 'rider')
  useEffect(() => {
    const unsub = subscribeToDeliveryAgents((agents) => {
      setDeliveryAgents(agents);
      if (agents.length > 0) {
        setSelectedAgentId((prev) =>
          prev && agents.some((a) => a.id === prev) ? prev : agents[0].id
        );
      } else {
        setSelectedAgentId('');
      }
    });
    return () => unsub();
  }, []);

  const handleStartCooking = async (orderId: string) => {
    const targetOrder = orders.find((o) => o.id === orderId || o.orderId === orderId);
    if (targetOrder) {
      deductStockForAcceptedOrder(targetOrder);
    }

    setOrders((prev) =>
      prev.map((o) =>
        o.id === orderId || o.orderId === orderId
          ? { ...o, status: 'preparing' as const, kitchenStatus: 'preparing' as const }
          : o
      )
    );
    try {
      fetch(`/api/orders/${orderId}`, {
        method: 'PATCH',
        headers: getStaffAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          orderId: targetOrder?.orderId || orderId,
          phone: targetOrder?.phone || '',
          customerName: targetOrder?.customerName || '',
          status: 'preparing',
          kitchenStatus: 'preparing',
          kitchenSentAt: new Date().toISOString(),
        }),
      }).catch(() => {});
    } catch {}
    try {
      const orderRef = doc(db, 'orders', orderId);
      await updateDoc(orderRef, {
        status: 'preparing',
        kitchenStatus: 'preparing',
        kitchenSentAt: serverTimestamp(),
        'statusTimestamps.preparing': serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err: any) {
      console.warn('Failed to update cooking status in Firestore (updated locally):', err?.message || err);
    }
  };

  const handleOpenDispatchModal = (order: Order) => {
    setSelectedOrderForDispatch(order);
    if (deliveryAgents.length > 0) {
      setSelectedAgentId((prev) =>
        prev && deliveryAgents.some((a) => a.id === prev) ? prev : deliveryAgents[0].id
      );
    } else {
      setSelectedAgentId('');
    }
  };

  const toggleItemCheck = (orderId: string, itemIdx: number) => {
    const key = `${orderId}-${itemIdx}`;
    setCheckedItems((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleTickAllFoodItems = (order: Order) => {
    const foodItemsWithIndex = (order.items || [])
      .map((item, originalIndex) => ({ item, originalIndex }))
      .filter(({ item }) => isFoodItem(item));

    setCheckedItems((prev) => {
      const next = { ...prev };
      foodItemsWithIndex.forEach(({ originalIndex }) => {
        next[`${order.id}-${originalIndex}`] = true;
      });
      return next;
    });
  };

  const handleKitchenMarkFinished = async (order: Order) => {
    const foodItemsWithIndex = (order.items || [])
      .map((item, originalIndex) => ({ item, originalIndex }))
      .filter(({ item }) => isFoodItem(item));

    const tickedDishes = foodItemsWithIndex.map(
      ({ item }) => item.name || (item as any).product?.name || 'Dish'
    );

    setCheckedItems((prev) => {
      const next = { ...prev };
      foodItemsWithIndex.forEach(({ originalIndex }) => {
        next[`${order.id}-${originalIndex}`] = true;
      });
      return next;
    });

    try {
      fetch(`/api/orders/${order.id}`, {
        method: 'PATCH',
        headers: getStaffAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          orderId: order.orderId || order.id,
          phone: order.phone || '',
          kitchenReady: true,
          kitchenStatus: 'ready',
          kitchenTickedItems: tickedDishes,
        }),
      }).catch(() => {});
    } catch {}

    try {
      const orderRef = doc(db, 'orders', order.id);
      await updateDoc(orderRef, {
        kitchenReady: true,
        kitchenStatus: 'ready',
        kitchenTickedItems: tickedDishes,
        updatedAt: serverTimestamp(),
      });

      if (soundEnabled) {
        playOrderAlertChime();
      }
    } catch (err: any) {
      console.warn('Failed to mark kitchen ready:', err?.message || err);
    }
  };

  const handleConfirmDispatch = async (overrideAgent?: DeliveryAgent | null) => {
    if (!selectedOrderForDispatch) return;

    setIsDispatching(true);
    const assignedAgent =
      overrideAgent !== undefined
        ? overrideAgent || undefined
        : deliveryAgents.find((a) => a.id === selectedAgentId);

    const allItems = selectedOrderForDispatch.items || [];

    const isTicked = (item: any, idx: number) => {
      if (checkedItems[`${selectedOrderForDispatch.id}-${idx}`] !== undefined) {
        return !!checkedItems[`${selectedOrderForDispatch.id}-${idx}`];
      }
      if (isNonFoodItem(item) && Array.isArray(selectedOrderForDispatch.preparingTickedItems)) {
        const n = String(item.name || (item as any).product?.name || '').toLowerCase().trim();
        return selectedOrderForDispatch.preparingTickedItems.some(
          (p) => String(p).toLowerCase().trim() === n
        );
      }
      return true;
    };

    const tickedItems = allItems.filter((item, idx) => isTicked(item, idx));
    const untickedItems = allItems.filter((item, idx) => !isTicked(item, idx));

    const dispatchedList = tickedItems.length > 0 ? tickedItems : allItems;
    const excludedList = tickedItems.length > 0 ? untickedItems : [];

    let dispatchedSubtotal = 0;
    dispatchedList.forEach((item: any) => {
      const price = item.selectedVariant?.price ?? (item as any).product?.price ?? item.price ?? 0;
      const qty = item.quantity || 1;
      dispatchedSubtotal += price * qty;
    });

    const deliveryFee = Number(selectedOrderForDispatch.deliveryFee) || 0;
    const dispatchedTotalAmount = dispatchedSubtotal + deliveryFee;

    const dispatchedItemNames = dispatchedList.map(
      (i) => i.name || (i as any).product?.name || 'Dish'
    );
    const untickedItemNames = excludedList.map(
      (i) => i.name || (i as any).product?.name || 'Dish'
    );
    const dispatchedIndices = allItems
      .map((_, idx) => idx)
      .filter((idx) => isTicked(allItems[idx], idx));

    setOrders((prev) =>
      prev.map((o) =>
        o.id === selectedOrderForDispatch.id || o.orderId === selectedOrderForDispatch.orderId
          ? {
              ...o,
              status: 'out_for_delivery' as const,
              kitchenStatus: 'ready' as const,
              kitchenReady: true,
              preparingReady: true,
              subtotal: dispatchedSubtotal,
              totalAmount: dispatchedTotalAmount,
              originalTotalAmount:
                selectedOrderForDispatch.originalTotalAmount ||
                selectedOrderForDispatch.totalAmount,
              originalSubtotal:
                selectedOrderForDispatch.originalSubtotal || selectedOrderForDispatch.subtotal,
              dispatchedItems: dispatchedItemNames,
              untickedItems: untickedItemNames,
              dispatchedItemIndices: dispatchedIndices,
              assignedAgentId: assignedAgent ? assignedAgent.id : 'unassigned',
              assignedAgentName: assignedAgent ? assignedAgent.name : 'Delivery Rider',
              assignedAgentPhone: assignedAgent ? assignedAgent.phone : '',
              assignedAgentVehicle: assignedAgent?.vehicleType || '',
              assignedAgentVehicleNumber: assignedAgent?.vehicleNumber || '',
            }
          : o
      )
    );

    setSelectedOrderForDispatch(null);

    if (soundEnabled) {
      playOrderAlertChime();
    }

    try {
      fetch(`/api/orders/${selectedOrderForDispatch.id}`, {
        method: 'PATCH',
        headers: getStaffAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          orderId: selectedOrderForDispatch.orderId || selectedOrderForDispatch.id,
          phone: selectedOrderForDispatch.phone || '',
          customerName: selectedOrderForDispatch.customerName || '',
          status: 'out_for_delivery',
          kitchenStatus: 'ready',
          kitchenReady: true,
          preparingReady: true,
          assignedAgentId: assignedAgent ? assignedAgent.id : 'unassigned',
          assignedAgentName: assignedAgent ? assignedAgent.name : 'Delivery Rider',
          assignedAgentPhone: assignedAgent ? assignedAgent.phone : '',
          assignedAgentVehicle: assignedAgent?.vehicleType || '',
          assignedAgentVehicleNumber: assignedAgent?.vehicleNumber || '',
          dispatchedAt: new Date().toISOString(),
          dispatchedItems: dispatchedItemNames,
          untickedItems: untickedItemNames,
          dispatchedItemIndices: dispatchedIndices,
          subtotal: dispatchedSubtotal,
          totalAmount: dispatchedTotalAmount,
          originalTotalAmount:
            selectedOrderForDispatch.originalTotalAmount || selectedOrderForDispatch.totalAmount,
          originalSubtotal:
            selectedOrderForDispatch.originalSubtotal || selectedOrderForDispatch.subtotal,
        }),
      }).catch(() => {});

      const orderRef = doc(db, 'orders', selectedOrderForDispatch.id);
      updateDoc(orderRef, {
        status: 'out_for_delivery',
        kitchenStatus: 'ready',
        kitchenReady: true,
        preparingReady: true,
        assignedAgentId: assignedAgent ? assignedAgent.id : 'unassigned',
        assignedAgentName: assignedAgent ? assignedAgent.name : 'Delivery Rider',
        assignedAgentPhone: assignedAgent ? assignedAgent.phone : '',
        assignedAgentVehicle: assignedAgent?.vehicleType || '',
        assignedAgentVehicleNumber: assignedAgent?.vehicleNumber || '',
        dispatchedAt: serverTimestamp(),
        dispatchedItems: dispatchedItemNames,
        untickedItems: untickedItemNames,
        dispatchedItemIndices: dispatchedIndices,
        subtotal: dispatchedSubtotal,
        totalAmount: dispatchedTotalAmount,
        originalTotalAmount:
          selectedOrderForDispatch.originalTotalAmount || selectedOrderForDispatch.totalAmount,
        originalSubtotal:
          selectedOrderForDispatch.originalSubtotal || selectedOrderForDispatch.subtotal,
        'statusTimestamps.out_for_delivery': serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch((err) => console.warn('Kitchen updateDoc notice:', err));

      if (
        selectedOrderForDispatch.customerEmail &&
        selectedOrderForDispatch.customerEmail.includes('@')
      ) {
        const curSettings = getLocalRestaurantSettings();
        if (curSettings?.emailEventToggles?.notifyOutForDelivery !== false) {
          sendOrderStatusEmail(
            {
              ...selectedOrderForDispatch,
              status: 'out_for_delivery',
              subtotal: dispatchedSubtotal,
              totalAmount: dispatchedTotalAmount,
              originalTotalAmount:
                selectedOrderForDispatch.originalTotalAmount ||
                selectedOrderForDispatch.totalAmount,
              dispatchedItems: dispatchedItemNames,
              untickedItems: untickedItemNames,
              dispatchedItemIndices: dispatchedIndices,
              assignedAgentName: assignedAgent?.name,
              assignedAgentPhone: assignedAgent?.phone,
            },
            'out_for_delivery',
            curSettings
          ).catch(() => {});
        }
      }
    } catch (err: any) {
      console.error('Kitchen dispatch error:', err);
    } finally {
      setIsDispatching(false);
    }
  };

  const allKitchenEligibleOrders = orders.filter(
    (o) => o.status !== 'rejected' && getOrderFoodItems(o).length > 0
  );

  const kitchenOrders = allKitchenEligibleOrders.filter((o) => {
    const matchesSearch =
      o.orderId.toLowerCase().includes(searchQuery.toLowerCase()) ||
      o.customerName.toLowerCase().includes(searchQuery.toLowerCase());

    if (!matchesSearch) return false;

    if (activeTab === 'cooking') {
      return o.status === 'preparing' || o.status === 'accepted';
    }
    if (activeTab === 'dispatched') {
      return o.status === 'out_for_delivery';
    }
    return true;
  });

  const cookingCount = allKitchenEligibleOrders.filter(
    (o) => o.status === 'preparing' || o.status === 'accepted'
  ).length;
  const dispatchedCount = allKitchenEligibleOrders.filter(
    (o) => o.status === 'out_for_delivery'
  ).length;

  const getTimeAgo = (timestamp: any) => {
    if (!timestamp) return 'Just now';
    const date = timestamp?.toDate ? timestamp.toDate() : new Date(timestamp);
    const diffMins = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60000));
    if (diffMins < 1) return 'Just now';
    return `${diffMins}m ago`;
  };

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111827] pb-20 pt-[max(env(safe-area-inset-top,0px),0px)]">
      <main className="max-w-5xl mx-auto px-3.5 sm:px-6 pt-3.5 space-y-3.5">
        {/* Profile Section Design Language Hero Card */}
        <div className="bg-[#FFFFFF] rounded-[28px] p-3.5 shadow-[0_8px_30px_rgba(0,0,0,0.04)] border border-[#E5E7EB]/80">
          {/* 16:5 Banner with Top-Left Back/Exit & Top-Right Controls */}
          <div
            className="aspect-[16/5] min-h-[108px] w-full rounded-[22px] overflow-hidden relative"
            style={{
              background: isGradientBanner ? resolvedProfile.bannerPhoto : undefined,
            }}
          >
            {!isGradientBanner && resolvedProfile.bannerPhoto && (
              <img
                src={resolvedProfile.bannerPhoto}
                alt={currentChef.name}
                className="w-full h-full object-cover"
              />
            )}

            {/* Top-Left Back / Store Pill */}
            <button
              type="button"
              onClick={onExitPreview || onBackToStore}
              className="absolute top-2.5 left-2.5 z-10 px-3 py-1.5 rounded-full bg-white/95 hover:bg-white text-[#111827] font-bold text-xs shadow-sm border border-[#E5E7EB]/80 flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{onExitPreview ? 'Back' : 'Store'}</span>
            </button>

            {/* Top-Right Controls */}
            <div className="absolute top-2.5 right-2.5 z-10 flex items-center gap-1.5">
              {isAdminPreview && allChefs.length > 1 && onSwitchChef && (
                <select
                  value={(currentChef as any).id || currentChef.name}
                  onChange={(e) => {
                    const st = allChefs.find(
                      (s) => s.id === e.target.value || s.name === e.target.value
                    );
                    if (st) onSwitchChef(st);
                  }}
                  className="px-2.5 py-1.5 rounded-full bg-white/95 text-[#111827] text-xs font-bold shadow-sm border border-[#E5E7EB]/80 focus:outline-none cursor-pointer"
                >
                  {allChefs.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.name}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => setSoundEnabled(!soundEnabled)}
                className="w-8 h-8 rounded-full bg-white/95 hover:bg-white text-[#111827] shadow-sm border border-[#E5E7EB]/80 flex items-center justify-center transition-all active:scale-95 cursor-pointer"
                title="Sound Toggle"
              >
                {soundEnabled ? (
                  <Volume2 className="w-3.5 h-3.5 text-[#111827]" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5 text-[#9CA3AF]" />
                )}
              </button>

              {!isAdminPreview && (
                <button
                  type="button"
                  onClick={onLogout}
                  className="w-8 h-8 rounded-full bg-white/95 hover:bg-red-50 text-[#6B7280] hover:text-red-600 shadow-sm border border-[#E5E7EB]/80 flex items-center justify-center transition-all active:scale-95 cursor-pointer"
                  title="Sign Out"
                  id="kitchen-logout-btn"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Overlapping Rainbow-Ring Avatar & Live Pill */}
          <div className="flex items-end justify-between px-2 -mt-10 relative z-10">
            <div className="w-20 h-20 rounded-full p-[3px] bg-gradient-to-tr from-[#F43F5E] via-[#F59E0B] to-[#10B981] shadow-md">
              <div className="w-full h-full rounded-full bg-white flex items-center justify-center overflow-hidden border-2 border-white">
                {resolvedProfile.profilePhoto ? (
                  <img
                    src={resolvedProfile.profilePhoto}
                    alt={currentChef.name}
                    className="w-full h-full object-cover rounded-full"
                  />
                ) : (
                  <ChefHat className="w-8 h-8 text-[#111827]" />
                )}
              </div>
            </div>

            <span className="text-[11px] font-bold text-[#065F46] bg-[#ECFDF5] border border-[#A7F3D0] px-2.5 py-1 rounded-full flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#10B981]" />
              <span>LIVE</span>
            </span>
          </div>

          {/* Chef Identity Row (Zero Subtitles, Zero Swadeep) */}
          <div className="mt-3 px-2 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <h1 className="font-black text-[20px] text-[#111827] tracking-tight leading-tight">
                {currentChef.name}
              </h1>
              <span className="text-[10px] uppercase tracking-wider font-extrabold bg-[#111827] text-white px-2.5 py-0.5 rounded-full">
                KITCHEN
              </span>
            </div>
            {resolvedProfile.phone && (
              <span className="text-xs font-mono font-bold text-[#4B5563] bg-[#F8F9FA] border border-[#E5E7EB] px-2.5 py-1 rounded-full">
                {resolvedProfile.phone}
              </span>
            )}
          </div>

          {/* 3-Column Summary Stats Pill Box */}
          <div className="mt-3.5 bg-[#F8F9FA] border border-[#E5E7EB]/80 rounded-[18px] py-2.5 px-2 grid grid-cols-3 divide-x divide-[#E5E7EB] text-center">
            <div className="py-0.5">
              <div className="font-black text-[17px] text-[#111827] tabular-nums">
                {cookingCount}
              </div>
              <div className="text-[11px] font-bold text-[#6B7280]">Cooking</div>
            </div>
            <div className="py-0.5">
              <div className="font-black text-[17px] text-[#111827] tabular-nums">
                {dispatchedCount}
              </div>
              <div className="text-[11px] font-bold text-[#6B7280]">Dispatched</div>
            </div>
            <div className="py-0.5">
              <div className="font-black text-[17px] text-[#111827] tabular-nums">
                {allKitchenEligibleOrders.length}
              </div>
              <div className="text-[11px] font-bold text-[#6B7280]">Tickets</div>
            </div>
          </div>
        </div>

        {/* Filter Navigation & Search Bar */}
        <div className="bg-[#FFFFFF] rounded-[24px] border border-[#E5E7EB] p-2.5 flex flex-col sm:flex-row items-center justify-between gap-2.5 shadow-[0_2px_10px_rgba(0,0,0,0.02)]">
          <div className="flex items-center gap-1.5 overflow-x-auto w-full sm:w-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setActiveTab('cooking')}
              className={`px-4 py-2 rounded-[16px] text-xs font-bold transition-all flex items-center gap-1.5 shrink-0 cursor-pointer ${
                activeTab === 'cooking'
                  ? 'bg-[#111827] text-white'
                  : 'bg-[#F8F9FA] text-[#4B5563] hover:text-[#111827]'
              }`}
              id="kitchen-tab-cooking"
            >
              <ChefHat className="w-3.5 h-3.5" />
              <span>Cooking ({cookingCount})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('dispatched')}
              className={`px-4 py-2 rounded-[16px] text-xs font-bold transition-all flex items-center gap-1.5 shrink-0 cursor-pointer ${
                activeTab === 'dispatched'
                  ? 'bg-[#111827] text-white'
                  : 'bg-[#F8F9FA] text-[#4B5563] hover:text-[#111827]'
              }`}
              id="kitchen-tab-dispatched"
            >
              <Bike className="w-3.5 h-3.5" />
              <span>Dispatched ({dispatchedCount})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('all')}
              className={`px-4 py-2 rounded-[16px] text-xs font-bold transition-all shrink-0 cursor-pointer ${
                activeTab === 'all'
                  ? 'bg-[#111827] text-white'
                  : 'bg-[#F8F9FA] text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              All
            </button>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#9CA3AF]" />
            <input
              type="text"
              placeholder="Search ticket #, customer..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3.5 py-2 bg-[#F8F9FA] border border-[#E5E7EB] rounded-[16px] text-xs font-semibold text-[#111827] placeholder-[#9CA3AF] focus:outline-none focus:bg-white focus:border-[#111827]"
            />
          </div>
        </div>

        {/* Tickets Grid */}
        {isLoading ? (
          <div className="bg-[#FFFFFF] rounded-[26px] p-12 text-center text-[#9CA3AF] border border-[#E5E7EB]">
            <p className="text-xs font-bold">Loading...</p>
          </div>
        ) : kitchenOrders.length === 0 ? (
          <div className="bg-[#FFFFFF] rounded-[26px] p-12 text-center border border-[#E5E7EB] space-y-2.5">
            <div className="w-12 h-12 rounded-full bg-[#F8F9FA] border border-[#E5E7EB] text-[#111827] flex items-center justify-center mx-auto">
              <ChefHat className="w-5 h-5" />
            </div>
            <h3 className="font-bold text-sm text-[#111827]">No Kitchen Tickets</h3>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {kitchenOrders.map((order) => {
              const isCooking = order.status === 'preparing';
              const isReadyOrDispatched =
                order.status === 'out_for_delivery' || order.status === 'delivered';

              return (
                <div
                  key={order.id}
                  className={`bg-[#FFFFFF] rounded-[26px] border p-5 flex flex-col justify-between transition-all shadow-[0_4px_20px_rgba(0,0,0,0.03)] ${
                    isCooking
                      ? 'border-[#111827] ring-1 ring-[#111827]/10'
                      : 'border-[#E5E7EB]'
                  }`}
                  id={`kitchen-order-${order.orderId}`}
                >
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-2 border-b border-[#F3F4F6] pb-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-black text-base text-[#111827] bg-[#F3F4F6] px-3 py-1 rounded-xl">
                            #{order.orderId}
                          </span>
                          <span className="text-xs font-bold text-[#111827] truncate max-w-[140px]">
                            {order.customerName}
                          </span>
                        </div>
                        <span className="text-[11px] text-[#9CA3AF] flex items-center gap-1 mt-1 font-semibold">
                          <Clock className="w-3 h-3 text-[#9CA3AF]" />
                          <span>{getTimeAgo(order.createdAt)}</span>
                        </span>
                      </div>

                      <div>
                        {order.status === 'accepted' && (
                          <span className="px-2.5 py-1 rounded-full bg-[#EFF6FF] text-[#1E40AF] border border-[#BFDBFE] text-[10px] font-extrabold">
                            Queued
                          </span>
                        )}
                        {order.status === 'preparing' && (
                          <span className="px-2.5 py-1 rounded-full bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A] text-[10px] font-extrabold flex items-center gap-1">
                            <Timer className="w-3 h-3 text-[#D97706]" /> Cooking
                          </span>
                        )}
                        {order.status === 'out_for_delivery' && (
                          <span className="px-2.5 py-1 rounded-full bg-[#EEF2FF] text-[#3730A3] border border-[#C7D2FE] text-[10px] font-extrabold flex items-center gap-1">
                            <Bike className="w-3 h-3 text-[#4F46E5]" /> Dispatched
                          </span>
                        )}
                        {order.status === 'delivered' && (
                          <span className="px-2.5 py-1 rounded-full bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0] text-[10px] font-extrabold flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3 text-[#059669]" /> Done
                          </span>
                        )}
                      </div>
                    </div>

                    {order.notes && (
                      <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-2xl p-3 text-xs text-[#92400E] flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" />
                        <span className="font-semibold">"{order.notes}"</span>
                      </div>
                    )}

                    {/* Multi-Station Prep Status Pill for Mixed Orders */}
                    {(() => {
                      const orderCat = getOrderCategoryClassification(order);
                      if (orderCat !== 'mixed') return null;
                      const isPrepReady = !!order.preparingReady;

                      return (
                        <div className="p-2.5 rounded-2xl border text-xs flex items-center justify-between bg-[#F8F9FA] border-[#E5E7EB] text-[#111827]">
                          <div className="flex items-center gap-2 font-bold">
                            <PackageCheck className="w-4 h-4 text-[#4F46E5] shrink-0" />
                            <span>Prep Station</span>
                          </div>
                          <span
                            className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded-full ${
                              isPrepReady
                                ? 'bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]'
                                : 'bg-[#EEF2FF] text-[#3730A3]'
                            }`}
                          >
                            {isPrepReady ? '✓ Packed' : 'Packing'}
                          </span>
                        </div>
                      );
                    })()}

                    {/* Food Items Checklist */}
                    {(() => {
                      const foodItemsWithIndex = (order.items || [])
                        .map((item, originalIndex) => ({ item, originalIndex }))
                        .filter(({ item }) => isFoodItem(item));

                      const totalDishes = foodItemsWithIndex.length;
                      const checkedDishes = foodItemsWithIndex.filter(
                        ({ originalIndex }) => checkedItems[`${order.id}-${originalIndex}`]
                      ).length;
                      const allDone = checkedDishes === totalDishes && totalDishes > 0;

                      return (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-bold text-[#6B7280]">
                              Dishes ({checkedDishes}/{totalDishes})
                            </span>
                            {!allDone && totalDishes > 0 ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleTickAllFoodItems(order);
                                }}
                                className="text-[10px] font-bold text-[#92400E] bg-[#FFFBEB] hover:bg-[#FEF3C7] px-2.5 py-0.5 rounded-full border border-[#FDE68A] transition-colors cursor-pointer"
                              >
                                ✓ Tick All
                              </button>
                            ) : allDone && totalDishes > 0 ? (
                              <span className="text-[10px] font-extrabold text-[#065F46] bg-[#ECFDF5] px-2.5 py-0.5 rounded-full border border-[#A7F3D0]">
                                ✓ Ready
                              </span>
                            ) : null}
                          </div>

                          <div className="space-y-1.5">
                            {foodItemsWithIndex.map(({ item, originalIndex }) => {
                              const isDone = checkedItems[`${order.id}-${originalIndex}`];
                              return (
                                <button
                                  key={originalIndex}
                                  type="button"
                                  onClick={() => toggleItemCheck(order.id, originalIndex)}
                                  className={`w-full p-2.5 rounded-2xl border text-left flex items-center justify-between gap-3 transition-all cursor-pointer ${
                                    isDone
                                      ? 'bg-[#ECFDF5]/60 border-[#A7F3D0] text-[#9CA3AF] line-through'
                                      : 'bg-[#F8F9FA] border-[#E5E7EB] text-[#111827] hover:bg-[#F3F4F6]'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5">
                                    <div
                                      className={`w-5 h-5 rounded-lg border flex items-center justify-center shrink-0 ${
                                        isDone
                                          ? 'bg-[#059669] border-[#059669] text-white'
                                          : 'bg-white border-[#D1D5DB]'
                                      }`}
                                    >
                                      {isDone && <Check className="w-3.5 h-3.5" />}
                                    </div>
                                    <div className="flex flex-col">
                                      <span className="text-xs font-bold">
                                        <span className="text-[#111827] font-mono text-sm mr-1 font-black">
                                          {item.quantity}x
                                        </span>{' '}
                                        {item.name}
                                      </span>
                                      {item.selectedExtras && item.selectedExtras.length > 0 && (
                                        <div className="flex flex-wrap items-center gap-1 mt-0.5">
                                          {item.selectedExtras.map((extra: any) => (
                                            <span
                                              key={extra.id}
                                              className="text-[9px] font-extrabold text-[#92400E] bg-[#FFFBEB] px-1.5 py-0.2 rounded border border-[#FDE68A] leading-none not-italic"
                                            >
                                              +{extra.name}
                                            </span>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  </div>

                                  {item.selectedSize && (
                                    <span className="text-[10px] font-bold px-2 py-0.5 bg-white border border-[#E5E7EB] rounded-md text-[#374151] shrink-0">
                                      {item.selectedSize}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}

                    {order.assignedAgentName && (
                      <div className="p-2.5 bg-[#F8F9FA] rounded-2xl border border-[#E5E7EB] text-xs text-[#111827] flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Bike className="w-4 h-4 text-[#4F46E5]" />
                          <span className="font-bold">{order.assignedAgentName}</span>
                        </div>
                        {order.assignedAgentPhone && (
                          <a
                            href={`tel:${order.assignedAgentPhone}`}
                            className="p-1 text-[#4F46E5] hover:text-[#111827]"
                          >
                            <Phone className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Action Buttons */}
                  <div className="pt-4 mt-4 border-t border-[#F3F4F6] space-y-2">
                    {order.status === 'accepted' && (
                      <button
                        type="button"
                        onClick={() => handleStartCooking(order.id)}
                        className="w-full py-2.5 bg-[#111827] hover:bg-[#1F2937] text-white font-bold text-xs rounded-full transition-all flex items-center justify-center gap-2 active:scale-95 cursor-pointer"
                      >
                        <ChefHat className="w-3.5 h-3.5" />
                        <span>Start Cooking</span>
                      </button>
                    )}

                    {!isReadyOrDispatched &&
                      (() => {
                        const orderCat = getOrderCategoryClassification(order);
                        const isMixed = orderCat === 'mixed';
                        const isKitchenReady = !!order.kitchenReady;
                        const isPrepReady = !!order.preparingReady;

                        if (!isMixed) {
                          return (
                            <button
                              type="button"
                              onClick={() => handleOpenDispatchModal(order)}
                              className="w-full py-2.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-xs rounded-full transition-all flex items-center justify-center gap-2 active:scale-95 cursor-pointer"
                              id={`dispatch-btn-${order.orderId}`}
                            >
                              <Bike className="w-3.5 h-3.5" />
                              <span>Send to Delivery Rider</span>
                            </button>
                          );
                        }

                        if (!isKitchenReady && !isPrepReady) {
                          return (
                            <button
                              type="button"
                              onClick={() => handleKitchenMarkFinished(order)}
                              className="w-full py-2.5 bg-[#111827] hover:bg-[#1F2937] text-white font-bold text-xs rounded-full transition-all flex items-center justify-center gap-2 active:scale-95 cursor-pointer"
                            >
                              <ChefHat className="w-3.5 h-3.5 text-[#FBBF24]" />
                              <span>I Finished</span>
                            </button>
                          );
                        }

                        if (isKitchenReady && !isPrepReady) {
                          return (
                            <button
                              type="button"
                              disabled
                              className="w-full py-2.5 bg-[#F3F4F6] text-[#9CA3AF] font-bold text-xs rounded-full cursor-not-allowed flex items-center justify-center gap-2"
                            >
                              <Timer className="w-3.5 h-3.5" />
                              <span>Waiting for Prep Station</span>
                            </button>
                          );
                        }

                        return (
                          <button
                            type="button"
                            onClick={() => handleOpenDispatchModal(order)}
                            className="w-full py-2.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-xs rounded-full transition-all flex items-center justify-center gap-2 active:scale-95 cursor-pointer"
                            id={`dispatch-btn-${order.orderId}`}
                          >
                            <Bike className="w-3.5 h-3.5" />
                            <span>Send to Delivery Rider</span>
                          </button>
                        );
                      })()}

                    {isReadyOrDispatched && (
                      <div className="text-center py-1 text-xs font-bold text-[#6B7280]">
                        Dispatched
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Dispatch to Delivery Rider Modal (Live Riders Sourced from User Tab) */}
      {selectedOrderForDispatch &&
        (() => {
          const allItems = selectedOrderForDispatch.items || [];
          const isTicked = (item: any, idx: number) => {
            if (checkedItems[`${selectedOrderForDispatch.id}-${idx}`] !== undefined) {
              return !!checkedItems[`${selectedOrderForDispatch.id}-${idx}`];
            }
            if (
              isNonFoodItem(item) &&
              Array.isArray(selectedOrderForDispatch.preparingTickedItems)
            ) {
              const n = String(item.name || (item as any).product?.name || '')
                .toLowerCase()
                .trim();
              return selectedOrderForDispatch.preparingTickedItems.some(
                (p) => String(p).toLowerCase().trim() === n
              );
            }
            return true;
          };

          const foodItemsWithIndex = allItems
            .map((item, originalIndex) => ({ item, originalIndex }))
            .filter(({ item }) => isFoodItem(item));

          const totalDishes = foodItemsWithIndex.length;
          const checkedDishes = foodItemsWithIndex.filter(({ originalIndex }) =>
            isTicked(allItems[originalIndex], originalIndex)
          ).length;
          const allDone = checkedDishes === totalDishes && totalDishes > 0;

          let liveSubtotal = 0;
          allItems.forEach((item, idx) => {
            if (isTicked(item, idx)) {
              const price =
                (item as any).selectedVariant?.price ??
                (item as any).product?.price ??
                item.price ??
                0;
              liveSubtotal += price * (item.quantity || 1);
            }
          });
          const deliveryFee = Number(selectedOrderForDispatch.deliveryFee) || 0;
          const liveTotal = liveSubtotal + deliveryFee;

          return (
            <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
              <div className="bg-[#FFFFFF] rounded-[28px] max-w-lg w-full p-5 sm:p-6 shadow-2xl border border-[#E5E7EB] space-y-4 max-h-[90vh] flex flex-col justify-between">
                {/* Header */}
                <div className="flex items-center justify-between border-b border-[#F3F4F6] pb-3 shrink-0">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-2xl bg-[#2563EB] text-white flex items-center justify-center">
                      <Bike className="w-5 h-5 stroke-[2.2]" />
                    </div>
                    <h3 className="font-black text-base text-[#111827]">
                      Dispatch #{selectedOrderForDispatch.orderId}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedOrderForDispatch(null)}
                    className="w-8 h-8 rounded-full bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#4B5563] flex items-center justify-center cursor-pointer"
                  >
                    ✕
                  </button>
                </div>

                {/* Scrollable Modal Content */}
                <div className="space-y-3.5 overflow-y-auto pr-1 flex-1">
                  {/* Live Bill Box */}
                  <div className="p-3.5 bg-[#F8F9FA] border border-[#E5E7EB] rounded-2xl flex items-center justify-between text-xs">
                    <div>
                      <span className="text-[11px] font-bold text-[#6B7280] block">
                        Bill Amount
                      </span>
                      <span className="font-black text-[#111827] text-lg tabular-nums">
                        ₹{liveTotal}
                      </span>
                    </div>
                    <span className="text-xs font-bold text-[#4B5563] tabular-nums">
                      {checkedDishes}/{totalDishes} items
                    </span>
                  </div>

                  {/* Dishes Verification Checklist */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[#6B7280]">
                        Dishes ({checkedDishes}/{totalDishes})
                      </span>
                      {totalDishes > 0 && !allDone && (
                        <button
                          type="button"
                          onClick={() => {
                            setCheckedItems((prev) => {
                              const next = { ...prev };
                              foodItemsWithIndex.forEach(({ originalIndex }) => {
                                next[`${selectedOrderForDispatch.id}-${originalIndex}`] = true;
                              });
                              return next;
                            });
                          }}
                          className="text-[11px] font-bold text-[#111827] bg-[#F3F4F6] hover:bg-[#E5E7EB] px-2.5 py-1 rounded-lg cursor-pointer"
                        >
                          ✓ Tick All
                        </button>
                      )}
                    </div>
                    <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                      {foodItemsWithIndex.map(({ item, originalIndex }) => {
                        const isT = isTicked(item, originalIndex);
                        return (
                          <div
                            key={originalIndex}
                            onClick={() =>
                              toggleItemCheck(selectedOrderForDispatch.id, originalIndex)
                            }
                            className={`p-2.5 rounded-xl border flex items-center justify-between text-xs cursor-pointer transition-all ${
                              isT
                                ? 'bg-[#ECFDF5]/70 border-[#A7F3D0] text-[#111827] font-bold'
                                : 'bg-[#F8F9FA] border-[#E5E7EB] text-[#9CA3AF]'
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <div
                                className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 ${
                                  isT
                                    ? 'bg-[#059669] border-[#059669] text-white'
                                    : 'bg-white border-[#D1D5DB]'
                                }`}
                              >
                                {isT && <Check className="w-3 h-3 stroke-[3]" />}
                              </div>
                              <span className="truncate max-w-[240px]">
                                {item.quantity}x {item.name || (item as any).product?.name}
                              </span>
                            </div>

                            <span
                              className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                                isT
                                  ? 'bg-[#D1FAE5] text-[#065F46]'
                                  : 'bg-[#E5E7EB] text-[#6B7280]'
                              }`}
                            >
                              {isT ? '✓ Ready' : 'Excluded'}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Select Delivery Rider from User Tab */}
                  <div className="space-y-2 pt-2 border-t border-[#F3F4F6]">
                    <span className="text-xs font-bold text-[#6B7280] block">
                      Delivery Rider ({deliveryAgents.length})
                    </span>

                    {deliveryAgents.length === 0 ? (
                      <div className="p-3 bg-[#FFFBEB] border border-[#FDE68A] rounded-2xl text-xs font-semibold text-[#92400E]">
                        No delivery rider added in User section yet.
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                        {deliveryAgents.map((agent) => (
                          <div
                            key={agent.id}
                            onClick={() => setSelectedAgentId(agent.id)}
                            className={`flex items-center justify-between p-3 rounded-2xl border cursor-pointer transition-all ${
                              selectedAgentId === agent.id
                                ? 'border-[#2563EB] bg-[#EFF6FF]/40 ring-1 ring-[#2563EB]'
                                : 'border-[#E5E7EB] hover:border-[#D1D5DB] bg-white'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <input
                                type="radio"
                                name="kitchen-delivery-rider"
                                checked={selectedAgentId === agent.id}
                                onChange={() => setSelectedAgentId(agent.id)}
                                className="w-4 h-4 text-[#2563EB] focus:ring-[#2563EB]"
                              />
                              <div className="min-w-0">
                                <span className="text-xs font-black text-[#111827] block truncate">
                                  {agent.name}
                                </span>
                                <span className="text-[11px] text-[#6B7280] block truncate">
                                  {agent.vehicleType || 'Electric Scooter'}
                                  {agent.vehicleNumber ? ` · ${agent.vehicleNumber}` : ''}
                                </span>
                              </div>
                            </div>

                            <button
                              type="button"
                              disabled={isDispatching}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedAgentId(agent.id);
                                handleConfirmDispatch(agent);
                              }}
                              className="px-3 py-1.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-[11px] rounded-xl transition-all shrink-0 cursor-pointer"
                            >
                              Assign &amp; Send
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Actions Footer */}
                <div className="pt-3 border-t border-[#F3F4F6] flex items-center justify-between gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isDispatching}
                    onClick={() => handleConfirmDispatch(null)}
                    className="text-xs font-semibold text-[#6B7280] hover:text-[#111827] underline cursor-pointer"
                  >
                    Dispatch unassigned
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedOrderForDispatch(null)}
                      className="px-4 py-2 bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#111827] font-bold text-xs rounded-xl transition-all cursor-pointer"
                    >
                      Cancel
                    </button>

                    <button
                      type="button"
                      disabled={isDispatching}
                      onClick={() => handleConfirmDispatch()}
                      className="px-4 py-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 active:scale-95 cursor-pointer disabled:opacity-50"
                      id="confirm-dispatch-btn"
                    >
                      <Bike className="w-3.5 h-3.5" />
                      <span>{isDispatching ? 'Sending...' : 'Confirm & Send'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}
    </div>
  );
};

export default KitchenDisplayPage;
