import React, { useState, useEffect, useMemo } from 'react';
import {
  Bike,
  Phone,
  MapPin,
  CheckCircle2,
  Navigation,
  LogOut,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  PackageCheck,
  ArrowLeft,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import confetti from 'canvas-confetti';
import { doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../../firebase/config';
import { subscribeToSharedOrders } from '../../services/orderListenerService';
import { Order, DeliveryAgent, RestaurantSettings } from '../../types';
import { getLocalRestaurantSettings } from '../../services/staffService';
import { sendOrderStatusEmail } from '../../services/customerEmailService';
import { isOrderFromToday, recordDeliveredOrderInArchive } from '../../services/orderArchiveService';
import { playOrderAlertChime } from '../../utils/sound';
import { getStaffAuthHeaders } from '../../utils/securityClient';
import { SwipeToDeliver } from './SwipeToDeliver';
import { getCachedRegisteredUsers } from '../customerUserHelper';
import { getCachedUserPresets } from '../admin/userPresetsHelper';
import {
  saveActiveDeliveryTab,
  getSavedActiveDeliveryTab,
  saveScrollPosition,
  restoreScrollPosition,
} from '../../utils/scrollStateStorage';

interface DeliveryAgentPortalProps {
  currentAgent:
    | DeliveryAgent
    | {
        id: string;
        name: string;
        email: string;
        phone?: string;
        profilePhoto?: string;
        bannerPhoto?: string;
        vehicleType?: string;
        vehicleNumber?: string;
      };
  onLogout: () => void;
  onBackToStore: () => void;
  isAdminPreview?: boolean;
  allRiders?: DeliveryAgent[];
  onSwitchRider?: (rider: DeliveryAgent) => void;
  onExitPreview?: () => void;
}

export const DeliveryAgentPortal: React.FC<DeliveryAgentPortalProps> = ({
  currentAgent,
  onLogout,
  onBackToStore,
  isAdminPreview = false,
  allRiders = [],
  onSwitchRider,
  onExitPreview,
}) => {
  const [orders, setOrders] = useState<Order[]>([]);
  const [settings] = useState<RestaurantSettings>(getLocalRestaurantSettings());
  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTabState] = useState<'active' | 'completed'>(() =>
    getSavedActiveDeliveryTab('active')
  );

  // Resolve full profile photo & banner from Registered Users cache in 0ms
  const resolvedProfile = useMemo(() => {
    const presets = getCachedUserPresets();
    const users = getCachedRegisteredUsers();
    const matched = users.find(
      (u) =>
        u.uid === currentAgent.id ||
        (currentAgent.email && u.EMAIL?.toLowerCase() === currentAgent.email.toLowerCase()) ||
        (currentAgent.phone && u.PHONE?.replace(/\D/g, '').slice(-10) === currentAgent.phone.replace(/\D/g, '').slice(-10))
    );
    const profilePhoto =
      (currentAgent as any).profilePhoto ||
      matched?.profilePhoto ||
      presets.profilePhotos[0] ||
      '';
    const bannerPhoto =
      (currentAgent as any).bannerPhoto ||
      matched?.bannerPhoto ||
      presets.banners[0] ||
      'linear-gradient(135deg, #FCE7F3 0%, #FEF3C7 50%, #E0F2FE 100%)';
    const vehicleType =
      (currentAgent as any).vehicleType || matched?.vehicleType || 'Electric Scooter';
    const vehicleNumber =
      (currentAgent as any).vehicleNumber || matched?.vehicleNumber || '';
    const phone = currentAgent.phone || matched?.PHONE || '';
    return { profilePhoto, bannerPhoto, vehicleType, vehicleNumber, phone };
  }, [currentAgent]);

  const isGradientBanner =
    resolvedProfile.bannerPhoto.startsWith('linear-gradient') ||
    resolvedProfile.bannerPhoto.startsWith('radial-gradient');

  const handleTabChange = (newTab: 'active' | 'completed') => {
    if (newTab === activeTab) return;
    saveScrollPosition(`delivery_${activeTab}`, window.scrollY);
    setActiveTabState(newTab);
    saveActiveDeliveryTab(newTab);
    restoreScrollPosition(`delivery_${newTab}`);
  };

  const setActiveTab = handleTabChange;

  useEffect(() => {
    restoreScrollPosition(`delivery_${activeTab}`, 6);
  }, []);

  useEffect(() => {
    const onScroll = () => {
      saveScrollPosition(`delivery_${activeTab}`, window.scrollY);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [activeTab]);

  const [soundEnabled] = useState(true);
  const [isOnline, setIsOnline] = useState(true);

  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<Record<string, 'upi' | 'cash'>>({});
  const [cashTendered, setCashTendered] = useState<Record<string, string>>({});
  const [expandedOrderIds, setExpandedOrderIds] = useState<Record<string, boolean>>({});
  const [selectedItemsMap, setSelectedItemsMap] = useState<Record<string, Record<number, boolean>>>({});
  const [riderDeliveryCharges, setRiderDeliveryCharges] = useState<Record<string, string>>({});
  const [isProcessingDelivery, setIsProcessingDelivery] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeToSharedOrders((fetched) => {
      setIsLoading(false);
      setOrders(fetched);
    });
    return () => unsubscribe();
  }, []);

  const myActiveOrders = orders.filter((o) => {
    if (!isOrderFromToday(o)) return false;
    if (o.status !== 'out_for_delivery') return false;
    if (!o.assignedAgentId || o.assignedAgentId === 'unassigned') return true;
    return o.assignedAgentId === currentAgent.id || o.assignedAgentName === currentAgent.name;
  });

  const myCompletedOrders = orders.filter((o) => {
    if (!isOrderFromToday(o)) return false;
    if (o.status !== 'delivered') return false;
    return o.assignedAgentId === currentAgent.id || o.assignedAgentName === currentAgent.name;
  });

  const totalCollectedToday = myCompletedOrders.reduce((sum, o) => sum + (o.totalAmount || 0), 0);

  const toggleExpand = (orderId: string) => {
    setExpandedOrderIds((prev) => ({ ...prev, [orderId]: !prev[orderId] }));
  };

  const isItemInParcel = (order: Order, item: any, idx: number): boolean => {
    if (Array.isArray(order.dispatchedItemIndices) && order.dispatchedItemIndices.length > 0) {
      return order.dispatchedItemIndices.includes(idx);
    }
    if (Array.isArray(order.untickedItems) && order.untickedItems.length > 0) {
      const name = String(item.product?.name || item.name || '').trim().toLowerCase();
      return !order.untickedItems.some((u: string) => {
        const cleanU = String(u).toLowerCase().trim();
        return name.includes(cleanU) || cleanU.includes(name);
      });
    }
    if (Array.isArray(order.dispatchedItems) && order.dispatchedItems.length > 0) {
      const name = String(item.product?.name || item.name || '').trim().toLowerCase();
      return order.dispatchedItems.some((d: string) => {
        const cleanD = String(d).toLowerCase().trim();
        return name.includes(cleanD) || cleanD.includes(name);
      });
    }
    return true;
  };

  const isItemDelivering = (order: Order, item: any, idx: number): boolean => {
    const orderSelection = selectedItemsMap[order.id];
    if (orderSelection && orderSelection[idx] !== undefined) {
      return orderSelection[idx];
    }
    return isItemInParcel(order, item, idx);
  };

  const toggleItemSelection = (order: Order, itemIdx: number) => {
    setSelectedItemsMap((prev) => {
      const currentOrderMap = prev[order.id] || {};
      const item = order.items?.[itemIdx];
      const currentVal =
        currentOrderMap[itemIdx] !== undefined
          ? currentOrderMap[itemIdx]
          : isItemInParcel(order, item, itemIdx);
      return {
        ...prev,
        [order.id]: {
          ...currentOrderMap,
          [itemIdx]: !currentVal,
        },
      };
    });
  };

  const setAllItemsSelection = (order: Order, selectAll: boolean) => {
    const nextOrderMap: Record<number, boolean> = {};
    order.items?.forEach((_, idx) => {
      nextOrderMap[idx] = selectAll;
    });
    setSelectedItemsMap((prev) => ({
      ...prev,
      [order.id]: nextOrderMap,
    }));
  };

  const getOrderDishesAmount = (order: Order): number => {
    const items = order.items || [];
    return items.reduce((sum, item, idx) => {
      if (isItemDelivering(order, item, idx)) {
        const price = (item as any).selectedVariant?.price ?? (item as any).product?.price ?? item.price ?? 0;
        return sum + price * (item.quantity || 1);
      }
      return sum;
    }, 0);
  };

  const getOrderDeliveryAmount = (order: Order): number => {
    const dishesSum = getOrderDishesAmount(order);
    const customChargeStr = riderDeliveryCharges[order.id];
    const customDeliveryFee =
      customChargeStr !== undefined && customChargeStr !== ''
        ? Math.max(0, parseInt(customChargeStr, 10) || 0)
        : 0;
    return dishesSum + customDeliveryFee;
  };

  const getSelectedItemsCount = (order: Order): number => {
    const items = order.items || [];
    return items.filter((item, idx) => isItemDelivering(order, item, idx)).length;
  };

  const handleMarkDelivered = async (order: Order, paymentType: 'upi' | 'cash') => {
    const dishesAmount = getOrderDishesAmount(order);
    const customChargeStr = riderDeliveryCharges[order.id];
    const customDeliveryFee =
      customChargeStr !== undefined && customChargeStr !== ''
        ? Math.max(0, parseInt(customChargeStr, 10) || 0)
        : 0;
    const finalAmount = dishesAmount + customDeliveryFee;
    const deliveredItems =
      order.items
        ?.filter((item, idx) => isItemDelivering(order, item, idx))
        .map((i) => i.name || (i as any).product?.name || 'Item') || [];
    const deliveredItemIndices =
      order.items
        ?.map((_, idx) => idx)
        .filter((idx) => isItemDelivering(order, order.items[idx], idx)) || [];
    const undeliveredItems =
      order.items
        ?.filter((item, idx) => !isItemDelivering(order, item, idx))
        .map((i) => i.name || (i as any).product?.name || 'Item') || [];

    const deliveredOrderSnapshot: Order = {
      ...order,
      status: 'delivered',
      paymentStatus: 'paid',
      paymentMethod: paymentType,
      deliveredAmount: finalAmount,
      deliveryFee: customDeliveryFee,
      subtotal: dishesAmount,
      totalAmount: finalAmount,
      dispatchedItems: deliveredItems,
      dispatchedItemIndices: deliveredItemIndices,
      untickedItems: undeliveredItems,
      deliveredAt: new Date().toISOString(),
      assignedAgentId: currentAgent.id,
      assignedAgentName: currentAgent.name,
    };

    setOrders((prev) =>
      prev.map((o) =>
        o.id === order.id || o.orderId === order.orderId ? deliveredOrderSnapshot : o
      )
    );
    recordDeliveredOrderInArchive(deliveredOrderSnapshot);

    try {
      fetch(`/api/orders/${order.id}`, {
        method: 'PATCH',
        headers: getStaffAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          orderId: order.orderId || order.id,
          phone: order.phone || '',
          customerName: order.customerName || '',
          status: 'delivered',
          paymentStatus: 'paid',
          paymentMethod: paymentType,
          deliveredAmount: finalAmount,
          deliveryFee: customDeliveryFee,
          subtotal: dishesAmount,
          totalAmount: finalAmount,
          dispatchedItems: deliveredItems,
          dispatchedItemIndices: deliveredItemIndices,
          untickedItems: undeliveredItems,
          deliveredAt: deliveredOrderSnapshot.deliveredAt,
          assignedAgentId: currentAgent.id,
          assignedAgentName: currentAgent.name,
        }),
      }).catch(() => {});
    } catch {}

    setIsProcessingDelivery(order.id);
    try {
      const orderRef = doc(db, 'orders', order.id);
      await updateDoc(orderRef, {
        status: 'delivered',
        paymentStatus: 'paid',
        paymentMethod: paymentType,
        deliveredAmount: finalAmount,
        deliveryFee: customDeliveryFee,
        subtotal: dishesAmount,
        totalAmount: finalAmount,
        dispatchedItems: deliveredItems,
        dispatchedItemIndices: deliveredItemIndices,
        untickedItems: undeliveredItems,
        deliveredAt: serverTimestamp(),
        'statusTimestamps.delivered': serverTimestamp(),
        assignedAgentId: currentAgent.id,
        assignedAgentName: currentAgent.name,
        assignedAgentPhone: resolvedProfile.phone || '',
        assignedAgentVehicle: resolvedProfile.vehicleType || 'Bike',
        assignedAgentVehicleNumber: resolvedProfile.vehicleNumber || '',
        updatedAt: serverTimestamp(),
      });

      if (order.customerEmail && order.customerEmail.includes('@')) {
        const curSettings = getLocalRestaurantSettings();
        if (curSettings?.emailEventToggles?.notifyDelivered !== false) {
          sendOrderStatusEmail(
            {
              ...order,
              status: 'delivered',
              subtotal: dishesAmount,
              totalAmount: finalAmount,
              deliveredAmount: finalAmount,
              dispatchedItems: deliveredItems,
              dispatchedItemIndices: deliveredItemIndices,
              untickedItems: undeliveredItems,
            },
            'delivered',
            curSettings
          ).catch(() => {});
        }
      }

      confetti({
        particleCount: 50,
        spread: 60,
        origin: { y: 0.7 },
      });

      if (soundEnabled) {
        playOrderAlertChime();
      }
    } catch (err: any) {
      console.warn('Failed to mark order as delivered in Firestore (updated locally):', err?.message || err);
      confetti({
        particleCount: 50,
        spread: 60,
        origin: { y: 0.7 },
      });
      if (soundEnabled) {
        playOrderAlertChime();
      }
    } finally {
      setIsProcessingDelivery(null);
    }
  };

  const getUpiDeepLink = (order: Order, amount: number) => {
    const upiId = settings.upiId || 'gidhaurbakery@upi';
    const payee = settings.upiPayeeName || 'Gidhaur Bakery';
    return `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(
      payee
    )}&am=${amount}&tn=Gidhaur_Order_${order.orderId}&cu=INR`;
  };

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111827] pb-20 pt-[max(env(safe-area-inset-top,0px),0px)]">
      <main className="max-w-2xl mx-auto px-3.5 sm:px-5 pt-3.5 space-y-3.5">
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
                alt={currentAgent.name}
                className="w-full h-full object-cover"
              />
            )}

            {/* Top-Left Back / Exit Pill */}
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
              {isAdminPreview && allRiders.length > 1 && onSwitchRider && (
                <select
                  value={currentAgent.id}
                  onChange={(e) => {
                    const ag = allRiders.find((a) => a.id === e.target.value);
                    if (ag) onSwitchRider(ag);
                  }}
                  className="px-2.5 py-1.5 rounded-full bg-white/95 text-[#111827] text-xs font-bold shadow-sm border border-[#E5E7EB]/80 focus:outline-none cursor-pointer"
                >
                  {allRiders.map((ag) => (
                    <option key={ag.id} value={ag.id}>
                      {ag.name}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => setIsOnline(!isOnline)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold shadow-sm border flex items-center gap-1.5 transition-all cursor-pointer ${
                  isOnline
                    ? 'bg-white/95 text-[#065F46] border-[#A7F3D0]'
                    : 'bg-white/95 text-[#6B7280] border-[#E5E7EB]'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    isOnline ? 'bg-[#10B981]' : 'bg-[#9CA3AF]'
                  }`}
                />
                <span>{isOnline ? 'Online' : 'Offline'}</span>
              </button>

              {!isAdminPreview && (
                <button
                  type="button"
                  onClick={onLogout}
                  className="w-8 h-8 rounded-full bg-white/95 hover:bg-red-50 text-[#6B7280] hover:text-red-600 shadow-sm border border-[#E5E7EB]/80 flex items-center justify-center transition-all active:scale-95 cursor-pointer"
                  title="Sign Out"
                  id="rider-logout-btn"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Overlapping Rainbow-Ring Avatar & Vehicle Pill */}
          <div className="flex items-end justify-between px-2 -mt-10 relative z-10">
            <div
              style={{ width: '80px', height: '80px', minWidth: '80px', minHeight: '80px', maxWidth: '80px', maxHeight: '80px', aspectRatio: '1 / 1' }}
              className="w-20 h-20 min-w-[80px] min-h-[80px] max-w-[80px] max-h-[80px] aspect-square rounded-full p-[3px] bg-gradient-to-tr from-[#F43F5E] via-[#F59E0B] to-[#10B981] shadow-md shrink-0 overflow-hidden"
            >
              <div
                style={{ width: '100%', height: '100%', aspectRatio: '1 / 1' }}
                className="w-full h-full aspect-square rounded-full bg-white flex items-center justify-center overflow-hidden border-2 border-white shrink-0"
              >
                {resolvedProfile.profilePhoto ? (
                  <img
                    src={resolvedProfile.profilePhoto}
                    alt={currentAgent.name}
                    style={{ width: '100%', height: '100%', aspectRatio: '1 / 1', objectFit: 'cover' }}
                    className="w-full h-full aspect-square object-cover rounded-full shrink-0"
                  />
                ) : (
                  <Bike className="w-8 h-8 text-[#111827]" />
                )}
              </div>
            </div>

            {resolvedProfile.vehicleNumber && (
              <div className="flex items-center shrink-0">
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] font-bold text-xs shadow-2xs whitespace-nowrap">
                  <Bike className="w-3.5 h-3.5 shrink-0 text-[#10B981]" />
                  <span className="font-mono text-xs font-bold text-[#111827] tracking-tight">
                    {resolvedProfile.vehicleNumber}
                  </span>
                </span>
              </div>
            )}
          </div>

          {/* Rider Identity Row (Zero Subtitles) */}
          <div className="mt-3 px-2 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <h1 className="font-black text-[20px] text-[#111827] tracking-tight leading-tight">
                {currentAgent.name}
              </h1>
              <span className="text-[10px] uppercase tracking-wider font-extrabold bg-[#111827] text-white px-2.5 py-0.5 rounded-full">
                RIDER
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
                {myActiveOrders.length}
              </div>
              <div className="text-[11px] font-bold text-[#6B7280]">Active</div>
            </div>
            <div className="py-0.5">
              <div className="font-black text-[17px] text-[#111827] tabular-nums">
                {myCompletedOrders.length}
              </div>
              <div className="text-[11px] font-bold text-[#6B7280]">Delivered</div>
            </div>
            <div className="py-0.5">
              <div className="font-black text-[17px] text-[#059669] tabular-nums">
                ₹{totalCollectedToday}
              </div>
              <div className="text-[11px] font-bold text-[#6B7280]">Collected</div>
            </div>
          </div>
        </div>

        {/* View Switcher Tabs */}
        <div className="bg-[#FFFFFF] rounded-[22px] border border-[#E5E7EB] p-1.5 flex items-center shadow-[0_2px_10px_rgba(0,0,0,0.02)]">
          <button
            type="button"
            onClick={() => setActiveTab('active')}
            className={`flex-1 py-2.5 rounded-[16px] text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
              activeTab === 'active'
                ? 'bg-[#111827] text-white shadow-xs'
                : 'text-[#6B7280] hover:text-[#111827]'
            }`}
            id="rider-tab-active"
          >
            <Bike className="w-3.5 h-3.5" />
            <span>Active ({myActiveOrders.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('completed')}
            className={`flex-1 py-2.5 rounded-[16px] text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
              activeTab === 'completed'
                ? 'bg-[#111827] text-white shadow-xs'
                : 'text-[#6B7280] hover:text-[#111827]'
            }`}
            id="rider-tab-completed"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Delivered ({myCompletedOrders.length})</span>
          </button>
        </div>

        {/* Active Deliveries List */}
        {activeTab === 'active' && (
          <div className="space-y-3">
            {isLoading ? (
              <div className="bg-[#FFFFFF] rounded-[26px] p-10 text-center text-[#9CA3AF] text-xs font-bold border border-[#E5E7EB]">
                Loading...
              </div>
            ) : myActiveOrders.length === 0 ? (
              <div className="bg-[#FFFFFF] rounded-[26px] p-10 text-center border border-[#E5E7EB] space-y-2.5">
                <div className="w-12 h-12 rounded-full bg-[#F8F9FA] border border-[#E5E7EB] text-[#111827] flex items-center justify-center mx-auto">
                  <Bike className="w-5 h-5 text-[#111827] stroke-[2.2]" />
                </div>
                <h3 className="font-bold text-sm text-[#111827]">No Active Orders</h3>
              </div>
            ) : (
              myActiveOrders.map((order) => {
                const currentPayment = selectedPaymentMethod[order.id] || 'upi';
                const isExpanded = !!expandedOrderIds[order.id];
                const dishesAmount = getOrderDishesAmount(order);
                const activeDeliveryAmount = getOrderDeliveryAmount(order);
                const customChargeStr = riderDeliveryCharges[order.id] ?? '0';
                const customCharge =
                  customChargeStr !== '' ? Math.max(0, parseInt(customChargeStr, 10) || 0) : 0;
                const selectedCount = getSelectedItemsCount(order);
                const totalItemsCount = order.items?.length || 0;
                const upiLink = getUpiDeepLink(order, activeDeliveryAmount);
                const googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                  order.address
                )}`;

                return (
                  <div
                    key={order.id}
                    className="bg-[#FFFFFF] rounded-[26px] border border-[#E5E7EB] shadow-[0_4px_20px_rgba(0,0,0,0.03)] overflow-hidden transition-all"
                    id={`rider-order-card-${order.orderId}`}
                  >
                    <div className="p-4 sm:p-5 space-y-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono font-black text-sm text-[#111827] bg-[#F3F4F6] px-2.5 py-1 rounded-xl shrink-0">
                            #{order.orderId}
                          </span>
                          <span className="font-bold text-base text-[#111827] truncate">
                            {order.customerName}
                          </span>
                        </div>

                        <span className="font-black text-lg text-[#059669] tabular-nums shrink-0">
                          ₹{order.totalAmount}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <a
                          href={`tel:${order.phone}`}
                          className="py-2.5 px-3 bg-[#059669] hover:bg-[#047857] text-white font-bold text-xs rounded-2xl transition-all flex items-center justify-center gap-1.5 active:scale-95"
                          id={`call-btn-${order.orderId}`}
                        >
                          <Phone className="w-3.5 h-3.5 shrink-0" />
                          <span>Call</span>
                        </a>

                        <a
                          href={googleMapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="py-2.5 px-3 bg-[#111827] hover:bg-[#1F2937] text-white font-bold text-xs rounded-2xl transition-all flex items-center justify-center gap-1.5 active:scale-95"
                          id={`maps-btn-${order.orderId}`}
                        >
                          <Navigation className="w-3.5 h-3.5 shrink-0" />
                          <span>Maps</span>
                        </a>
                      </div>

                      <div className="bg-[#F8F9FA] p-3 rounded-2xl border border-[#E5E7EB]/80 text-xs space-y-1.5">
                        <div className="flex items-start gap-2 text-[#111827]">
                          <MapPin className="w-3.5 h-3.5 text-[#6B7280] shrink-0 mt-0.5" />
                          <span className="font-semibold leading-relaxed">{order.address}</span>
                        </div>
                        {order.notes && (
                          <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-xl p-2 text-[11px] text-[#92400E] font-medium">
                            "{order.notes}"
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleExpand(order.id)}
                        className={`w-full py-2.5 px-3.5 rounded-2xl border text-xs font-bold transition-all flex items-center justify-between active:scale-98 cursor-pointer ${
                          isExpanded
                            ? 'bg-[#F3F4F6] border-[#D1D5DB] text-[#111827]'
                            : 'bg-[#EEF2FF] hover:bg-[#E0E7FF] border-[#C7D2FE] text-[#1E1B4B]'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <PackageCheck className="w-4 h-4 text-[#4F46E5]" />
                          <span>
                            {isExpanded
                              ? 'Hide Items & Payment'
                              : `Items (${totalItemsCount}) & Payment`}
                          </span>
                        </div>
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4 text-[#4B5563]" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-[#4F46E5]" />
                        )}
                      </button>
                    </div>

                    {isExpanded && (
                      <div className="border-t border-[#E5E7EB] bg-[#F8F9FA] p-4 sm:p-5 space-y-4">
                        {/* Item Selection Checklist */}
                        <div className="bg-[#FFFFFF] rounded-2xl p-3.5 border border-[#E5E7EB] space-y-2.5">
                          <div className="flex items-center justify-between border-b border-[#F3F4F6] pb-2">
                            <span className="text-xs font-bold text-[#111827]">
                              Items ({selectedCount}/{totalItemsCount})
                            </span>
                            <div className="flex items-center gap-2 text-[11px]">
                              <button
                                type="button"
                                onClick={() => setAllItemsSelection(order, true)}
                                className="text-[#111827] font-bold underline cursor-pointer"
                              >
                                All
                              </button>
                              <span className="text-[#D1D5DB]">•</span>
                              <button
                                type="button"
                                onClick={() => setAllItemsSelection(order, false)}
                                className="text-[#6B7280] font-bold cursor-pointer"
                              >
                                None
                              </button>
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            {order.items?.map((item, idx) => {
                              const inParcel = isItemInParcel(order, item, idx);
                              const isChecked = isItemDelivering(order, item, idx);
                              const price =
                                (item as any).selectedVariant?.price ??
                                (item as any).product?.price ??
                                item.price ??
                                0;
                              return (
                                <label
                                  key={idx}
                                  className={`flex items-center justify-between p-2.5 rounded-xl border text-xs cursor-pointer transition-colors ${
                                    isChecked
                                      ? 'bg-[#F8F9FA] border-[#E5E7EB] text-[#111827]'
                                      : 'bg-[#FFFFFF] border-dashed border-[#E5E7EB] text-[#9CA3AF] line-through'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <input
                                      type="checkbox"
                                      checked={isChecked}
                                      onChange={() => toggleItemSelection(order, idx)}
                                      className="w-4 h-4 text-[#111827] rounded focus:ring-0 cursor-pointer"
                                    />
                                    <div className="truncate">
                                      <span className="font-bold">
                                        {item.quantity}x {item.name}
                                        {item.selectedSize && ` (${item.selectedSize})`}
                                      </span>
                                      {item.selectedExtras && item.selectedExtras.length > 0 && (
                                        <span className="ml-1.5 text-[10px] text-[#92400E] bg-[#FFFBEB] px-1.5 py-0.5 rounded font-bold not-italic">
                                          +{item.selectedExtras.map((e) => e.name).join(', ')}
                                        </span>
                                      )}
                                      {!inParcel && (
                                        <span className="ml-1.5 text-[10px] text-[#B45309] bg-[#FFFBEB] px-1.5 py-0.5 rounded font-bold not-italic">
                                          Excluded
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  <span className="font-bold tabular-nums shrink-0 ml-2">
                                    ₹{price * item.quantity}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        </div>

                        {/* Payment Module */}
                        <div className="bg-[#FFFFFF] rounded-2xl p-4 border border-[#E5E7EB] space-y-3">
                          <div className="p-3 bg-[#F8F9FA] rounded-xl border border-[#E5E7EB] space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-[#111827] flex items-center gap-1.5">
                                <Bike className="w-4 h-4 text-[#059669] shrink-0" />
                                <span>Delivery Charge (₹)</span>
                              </span>
                              <div className="flex items-center gap-1.5 w-28 shrink-0">
                                <span className="text-xs font-bold text-[#6B7280]">₹</span>
                                <input
                                  type="number"
                                  min="0"
                                  max="500"
                                  placeholder="0"
                                  value={
                                    riderDeliveryCharges[order.id] !== undefined
                                      ? riderDeliveryCharges[order.id]
                                      : '0'
                                  }
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setRiderDeliveryCharges((prev) => ({
                                      ...prev,
                                      [order.id]: val,
                                    }));
                                  }}
                                  className="w-full px-2.5 py-1.5 bg-white border border-[#D1D5DB] rounded-lg text-xs font-black text-[#111827] text-right focus:outline-none focus:ring-2 focus:ring-[#111827]"
                                />
                              </div>
                            </div>
                            <div className="flex items-center justify-between text-[11px] pt-1.5 border-t border-[#E5E7EB]">
                              <span className="text-[#6B7280] font-semibold">
                                ₹{dishesAmount} + ₹{customCharge}
                              </span>
                              <span className="font-black text-[#059669] text-xs tabular-nums">
                                Total: ₹{activeDeliveryAmount}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center justify-between pt-1">
                            <span className="text-xs font-bold text-[#111827]">Payment</span>
                            <div className="flex items-center bg-[#F3F4F6] p-0.5 rounded-full border border-[#E5E7EB]">
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedPaymentMethod((prev) => ({
                                    ...prev,
                                    [order.id]: 'upi',
                                  }))
                                }
                                className={`px-3 py-1 rounded-full text-[11px] font-bold transition-all cursor-pointer ${
                                  currentPayment === 'upi'
                                    ? 'bg-[#111827] text-white'
                                    : 'text-[#6B7280] hover:text-[#111827]'
                                }`}
                              >
                                UPI QR
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedPaymentMethod((prev) => ({
                                    ...prev,
                                    [order.id]: 'cash',
                                  }))
                                }
                                className={`px-3 py-1 rounded-full text-[11px] font-bold transition-all cursor-pointer ${
                                  currentPayment === 'cash'
                                    ? 'bg-[#111827] text-white'
                                    : 'text-[#6B7280] hover:text-[#111827]'
                                }`}
                              >
                                Cash
                              </button>
                            </div>
                          </div>

                          {currentPayment === 'upi' ? (
                            <div className="bg-[#F8F9FA] rounded-2xl p-3.5 border border-[#E5E7EB] flex flex-col items-center justify-center text-center space-y-2.5">
                              <div className="p-2 bg-white rounded-xl border border-[#E5E7EB]">
                                <QRCodeSVG
                                  value={upiLink}
                                  size={140}
                                  level="M"
                                  includeMargin={true}
                                />
                              </div>

                              <span className="text-xs font-black text-[#111827] block tabular-nums">
                                ₹{activeDeliveryAmount}
                              </span>

                              <a
                                href={upiLink}
                                className="px-3.5 py-1.5 bg-white hover:bg-[#F3F4F6] border border-[#E5E7EB] text-[#111827] rounded-full text-[11px] font-bold inline-flex items-center gap-1 transition-colors"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>Open UPI App</span>
                              </a>
                            </div>
                          ) : (
                            <div className="bg-[#F8F9FA] rounded-2xl p-3.5 border border-[#E5E7EB] space-y-2.5">
                              <div className="flex items-center justify-between text-xs">
                                <span className="text-[#4B5563] font-bold">Cash to Collect</span>
                                <span className="font-black text-base text-[#111827] tabular-nums">
                                  ₹{activeDeliveryAmount}
                                </span>
                              </div>

                              <div className="pt-2 border-t border-[#E5E7EB] space-y-1.5">
                                <input
                                  type="number"
                                  placeholder="Cash received (₹)"
                                  value={cashTendered[order.id] || ''}
                                  onChange={(e) =>
                                    setCashTendered((prev) => ({
                                      ...prev,
                                      [order.id]: e.target.value,
                                    }))
                                  }
                                  className="w-full px-3 py-1.5 bg-white border border-[#D1D5DB] rounded-xl text-xs focus:outline-none font-bold"
                                />
                                {Number(cashTendered[order.id] || 0) >= activeDeliveryAmount && (
                                  <div className="p-2 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs font-bold text-[#065F46] flex items-center justify-between">
                                    <span>Return Change</span>
                                    <span className="text-sm font-black tabular-nums">
                                      ₹{Number(cashTendered[order.id]) - activeDeliveryAmount}
                                    </span>
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="pt-1">
                          <SwipeToDeliver
                            amount={activeDeliveryAmount}
                            disabled={selectedCount === 0 || isProcessingDelivery === order.id}
                            isLoading={isProcessingDelivery === order.id}
                            label={`Slide to Deliver (₹${activeDeliveryAmount})`}
                            onConfirm={() => handleMarkDelivered(order, currentPayment)}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Completed History List */}
        {activeTab === 'completed' && (
          <div className="space-y-3">
            {myCompletedOrders.length === 0 ? (
              <div className="bg-[#FFFFFF] rounded-[26px] p-10 text-center border border-[#E5E7EB] space-y-2">
                <CheckCircle2 className="w-8 h-8 text-[#9CA3AF] mx-auto" />
                <h3 className="font-bold text-sm text-[#111827]">No Completed Deliveries</h3>
              </div>
            ) : (
              myCompletedOrders.map((order) => (
                <div
                  key={order.id}
                  className="bg-[#FFFFFF] rounded-[24px] p-4 border border-[#E5E7EB] shadow-[0_2px_10px_rgba(0,0,0,0.02)] flex items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-black text-xs text-[#111827] bg-[#F3F4F6] px-2 py-0.5 rounded-lg">
                        #{order.orderId}
                      </span>
                      <h4 className="font-bold text-sm text-[#111827] truncate">
                        {order.customerName}
                      </h4>
                    </div>
                    <span className="text-xs text-[#6B7280] block truncate">
                      {order.address}
                    </span>
                  </div>

                  <div className="text-right shrink-0">
                    <span className="font-black text-base text-[#059669] block tabular-nums">
                      ₹{order.deliveredAmount || order.totalAmount}
                    </span>
                    <span className="text-[10px] text-[#065F46] bg-[#ECFDF5] px-2 py-0.5 rounded-full font-bold uppercase">
                      {order.paymentMethod || 'PAID'}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </main>
    </div>
  );
};

export default DeliveryAgentPortal;
