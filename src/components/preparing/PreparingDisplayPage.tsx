import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  PackageCheck,
  Clock,
  Bike,
  CheckCircle2,
  Phone,
  Search,
  Volume2,
  VolumeX,
  ArrowLeft,
  Store,
  Boxes,
  Check,
  AlertTriangle,
  ChefHat,
  LogOut,
  X
} from 'lucide-react';
import {
  doc,
  updateDoc,
  serverTimestamp
} from 'firebase/firestore';
import { db } from '../../firebase/config';
import { subscribeToSharedOrders } from '../../services/orderListenerService';
import { Order, DeliveryAgent, PreparingStaff } from '../../types';
import {
  subscribeToDeliveryAgents,
  subscribeToPreparingStaff,
  getSavedStaffSession,
  getLocalRestaurantSettings
} from '../../services/staffService';
import { sendOrderStatusEmail } from '../../services/customerEmailService';
import { deductStockForAcceptedOrder } from '../../services/inventoryService';
import { isOrderFromToday } from '../../services/orderArchiveService';
import {
  getOrderNonFoodItems,
  getOrderCategoryClassification,
  isNonFoodItem
} from '../../utils/orderCategoryHelper';
import { getCachedRegisteredUsers } from '../customerUserHelper';
import { getStaffAuthHeaders } from '../../utils/securityClient';

const DEFAULT_PREP_AVATAR = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#EEF2FF"/><stop offset="100%" stop-color="#E0E7FF"/></linearGradient></defs><rect width="120" height="120" rx="60" fill="url(#g)"/><circle cx="60" cy="46" r="20" fill="#4F46E5"/><path d="M26 104c5-20 20-30 34-30s29 10 34 30" fill="#4F46E5"/></svg>')}`;
const DEFAULT_PREP_BANNER = 'linear-gradient(135deg, #FCE7F3 0%, #FEF3C7 50%, #E0F2FE 100%)';

interface PreparingDisplayPageProps {
  currentStaff?: PreparingStaff | {
    id?: string;
    name: string;
    email: string;
    phone?: string;
    role?: string;
    profilePhoto?: string;
    bannerPhoto?: string;
  };
  onBackToAdmin?: () => void;
  onOpenStore?: () => void;
  isAdminPreview?: boolean;
  allPrepStaff?: PreparingStaff[];
  onSwitchPrepStaff?: (staff: PreparingStaff) => void;
  onExitPreview?: () => void;
}

export const PreparingDisplayPage: React.FC<PreparingDisplayPageProps> = ({
  currentStaff,
  onBackToAdmin,
  onOpenStore,
  isAdminPreview = false,
  allPrepStaff = [],
  onSwitchPrepStaff,
  onExitPreview,
}) => {
  const [orders, setOrders] = useState<Order[]>([]);
  const [deliveryAgents, setDeliveryAgents] = useState<DeliveryAgent[]>([]);
  const [staffList, setStaffList] = useState<PreparingStaff[]>([]);
  const [activeStaff, setActiveStaff] = useState<PreparingStaff | null>(null);

  // Sound & Filter State
  const [isMuted, setIsMuted] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<'active' | 'dispatched' | 'all'>('active');

  // Interactive Checklist Tracking (Persisted locally per order)
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('swadeep_preparing_checked_items');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  // Modal States
  const [dispatchOrder, setDispatchOrder] = useState<Order | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string>('');
  const [isDispatching, setIsDispatching] = useState(false);

  // Audio for incoming order notification
  const audioContextRef = useRef<AudioContext | null>(null);
  const previousOrdersCountRef = useRef<number>(0);

  // Initialize active staff session
  useEffect(() => {
    if (currentStaff) {
      setActiveStaff(currentStaff as PreparingStaff);
      return;
    }
    const session = getSavedStaffSession();
    const staffId = session?.data?.id || (session as any)?.staffId;
    if (session && (session.role === 'preparing' || session.role === 'kitchen') && staffList.length > 0) {
      const found = staffList.find((s) => s.id === staffId);
      if (found) setActiveStaff(found);
    } else if (staffList.length > 0 && !activeStaff) {
      setActiveStaff(staffList[0]);
    }
  }, [currentStaff, staffList]);

  // Subscribe to Delivery Agents from User tab
  useEffect(() => {
    const unsub = subscribeToDeliveryAgents((agents) => {
      setDeliveryAgents(agents.filter((a) => a.status === 'active'));
    });
    return () => unsub();
  }, []);

  // Subscribe to Preparing Staff from User tab
  useEffect(() => {
    const unsub = subscribeToPreparingStaff((staff) => {
      setStaffList(staff);
      if (!currentStaff && !activeStaff && staff.length > 0) {
        setActiveStaff(staff[0]);
      }
    });
    return () => unsub();
  }, [currentStaff]);

  // Resolve full staff profile with photo/banner from cached User tab
  const resolvedStaffProfile = useMemo(() => {
    const target = currentStaff || activeStaff;
    const users = getCachedRegisteredUsers();
    const matched = users.find(
      (u) =>
        (target?.id && u.uid === target.id) ||
        (target?.email && u.EMAIL?.toLowerCase() === target.email.toLowerCase()) ||
        (target?.phone && u.PHONE?.replace(/\D/g, '').slice(-10) === target.phone.replace(/\D/g, '').slice(-10))
    );
    return {
      id: target?.id || matched?.uid || 'prep',
      name: target?.name || matched?.NAME || 'Prep Station',
      phone: target?.phone || matched?.PHONE || '',
      email: target?.email || matched?.EMAIL || '',
      profilePhoto: (target as any)?.profilePhoto || matched?.profilePhoto || DEFAULT_PREP_AVATAR,
      bannerPhoto: (target as any)?.bannerPhoto || matched?.bannerPhoto || DEFAULT_PREP_BANNER,
    };
  }, [currentStaff, activeStaff, staffList]);

  const isGradientBanner =
    resolvedStaffProfile.bannerPhoto.startsWith('linear-gradient') ||
    resolvedStaffProfile.bannerPhoto.startsWith('radial-gradient');

  // Sound chime helper
  const playAlertChime = () => {
    if (isMuted) return;
    try {
      const ctx = audioContextRef.current || new (window.AudioContext || (window as any).webkitAudioContext)();
      audioContextRef.current = ctx;
      if (ctx.state === 'suspended') ctx.resume();

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15);

      gain.gain.setValueAtTime(0.3, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.5);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.5);
    } catch (e) {
      console.warn('Audio chime warning:', e);
    }
  };

  // Subscribe to Realtime Orders via Singleton Shared Listener (Strictly today's orders only)
  useEffect(() => {
    const unsub = subscribeToSharedOrders((list) => {
      const nonFoodOrders = list.filter((ord) => {
        if (!isOrderFromToday(ord)) return false;
        const nonFoodItems = getOrderNonFoodItems(ord);
        return nonFoodItems.length > 0;
      });

      const activePending = nonFoodOrders.filter(
        (o) => o.status === 'accepted' || o.status === 'preparing'
      );
      if (
        previousOrdersCountRef.current > 0 &&
        activePending.length > previousOrdersCountRef.current
      ) {
        playAlertChime();
      }
      previousOrdersCountRef.current = activePending.length;

      setOrders(nonFoodOrders);
    });

    return () => unsub();
  }, [isMuted]);

  // Toggle item checkmark
  const toggleItemCheck = (orderId: string, itemIdx: number) => {
    const key = `${orderId}-${itemIdx}`;
    setCheckedItems((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem('swadeep_preparing_checked_items', JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  // Quick tick all items in order
  const handleTickAllItems = (orderId: string, itemsCount: number) => {
    setCheckedItems((prev) => {
      const next = { ...prev };
      for (let i = 0; i < itemsCount; i++) {
        next[`${orderId}-${i}`] = true;
      }
      try {
        localStorage.setItem('swadeep_preparing_checked_items', JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  // Untick all items in order
  const handleUntickAllItems = (orderId: string, itemsCount: number) => {
    setCheckedItems((prev) => {
      const next = { ...prev };
      for (let i = 0; i < itemsCount; i++) {
        next[`${orderId}-${i}`] = false;
      }
      try {
        localStorage.setItem('swadeep_preparing_checked_items', JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  // Check if all non-food items in an order are ticked
  const getOrderItemsProgress = (order: Order) => {
    const items = getOrderNonFoodItems(order);
    if (items.length === 0) return { total: 0, checked: 0, allDone: true };

    let checked = 0;
    items.forEach((_, idx) => {
      if (checkedItems[`${order.id}-${idx}`]) {
        checked++;
      }
    });

    return {
      total: items.length,
      checked,
      allDone: checked === items.length
    };
  };

  // Mark Prep items as ready for mixed order (I Finished button)
  const handlePrepMarkFinished = async (order: Order) => {
    const nonFoodItems = getOrderNonFoodItems(order);
    handleTickAllItems(order.id, nonFoodItems.length);

    try {
      const tickedNames = nonFoodItems.map((i) => i.name || (i as any).product?.name || 'Item');
      fetch(`/api/orders/${order.id}`, {
        method: 'PATCH',
        headers: getStaffAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          orderId: order.orderId || order.id,
          phone: order.phone || '',
          preparingReady: true,
          preparingStatus: 'ready',
          preparingTickedItems: tickedNames,
        }),
      }).catch(() => {});

      const orderRef = doc(db, 'orders', order.id);
      await updateDoc(orderRef, {
        preparingReady: true,
        preparingStatus: 'ready',
        preparingTickedItems: tickedNames,
        updatedAt: serverTimestamp()
      });

      if (!isMuted) {
        playAlertChime();
      }
    } catch (err: any) {
      console.warn('Failed to mark prep ready:', err?.message || err);
    }
  };

  // Open dispatch modal
  const handleInitiateDispatch = (order: Order) => {
    setDispatchOrder(order);
    const active = deliveryAgents.filter((a) => a.status === 'active');
    if (active.length > 0) {
      setSelectedAgentId(active[0].id);
    } else {
      setSelectedAgentId('');
    }
  };

  // Execute Dispatch with optional overrideAgentId
  const handleExecuteDispatch = async (overrideAgentId?: string) => {
    if (!dispatchOrder) return;
    setIsDispatching(true);

    try {
      const allItems = dispatchOrder.items || [];
      const nonFoodItems = getOrderNonFoodItems(dispatchOrder);

      const isTicked = (item: any) => {
        if (isNonFoodItem(item)) {
          const nfIdx = nonFoodItems.indexOf(item);
          if (nfIdx >= 0) {
            if (checkedItems[`${dispatchOrder.id}-${nfIdx}`] !== undefined) {
              return !!checkedItems[`${dispatchOrder.id}-${nfIdx}`];
            }
            return true;
          }
        }
        if (Array.isArray(dispatchOrder.kitchenTickedItems) && dispatchOrder.kitchenTickedItems.length > 0) {
          const n = String(item.name || (item as any).product?.name || '').toLowerCase().trim();
          return dispatchOrder.kitchenTickedItems.some((k) => String(k).toLowerCase().trim() === n);
        }
        return true;
      };

      const tickedItems = allItems.filter((item) => isTicked(item));
      const untickedItems = allItems.filter((item) => !isTicked(item));

      const dispatchedList = tickedItems.length > 0 ? tickedItems : allItems;
      const excludedList = tickedItems.length > 0 ? untickedItems : [];

      let dispatchedSubtotal = 0;
      dispatchedList.forEach((item: any) => {
        const price = item.selectedVariant?.price ?? (item as any).product?.price ?? item.price ?? 0;
        const qty = item.quantity || 1;
        dispatchedSubtotal += price * qty;
      });

      const deliveryFee = Number(dispatchOrder.deliveryFee) || 0;
      const dispatchedTotalAmount = dispatchedSubtotal + deliveryFee;

      const dispatchedItemNames = dispatchedList.map((i) => i.name || (i as any).product?.name || 'Item');
      const untickedItemNames = excludedList.map((i) => i.name || (i as any).product?.name || 'Item');
      const dispatchedIndices = allItems
        .map((_, idx) => idx)
        .filter((idx) => isTicked(allItems[idx]));

      const targetAgentId = overrideAgentId !== undefined ? overrideAgentId : selectedAgentId;
      const assignedAgent = deliveryAgents.find((a) => a.id === targetAgentId);
      const updates: any = {
        status: 'out_for_delivery',
        preparingStatus: 'dispatched',
        kitchenStatus: 'ready',
        kitchenReady: true,
        preparingReady: true,
        subtotal: dispatchedSubtotal,
        totalAmount: dispatchedTotalAmount,
        originalTotalAmount: dispatchOrder.originalTotalAmount || dispatchOrder.totalAmount,
        originalSubtotal: dispatchOrder.originalSubtotal || dispatchOrder.subtotal,
        dispatchedAt: serverTimestamp(),
        dispatchedItems: dispatchedItemNames,
        untickedItems: untickedItemNames,
        dispatchedItemIndices: dispatchedIndices,
        'statusTimestamps.out_for_delivery': serverTimestamp(),
        updatedAt: serverTimestamp()
      };

      if (assignedAgent) {
        updates.assignedAgentId = assignedAgent.id;
        updates.assignedAgentName = assignedAgent.name;
        updates.assignedAgentPhone = assignedAgent.phone;
        updates.assignedAgentVehicle = assignedAgent.vehicleType;
        updates.assignedAgentVehicleNumber = assignedAgent.vehicleNumber;
      }

      setOrders((prev) =>
        prev.map((o) =>
          o.id === dispatchOrder.id || o.orderId === dispatchOrder.orderId ? { ...o, ...updates } : o
        )
      );
      setDispatchOrder(null);

      try {
        fetch(`/api/orders/${dispatchOrder.id}`, {
          method: 'PATCH',
          headers: getStaffAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            orderId: dispatchOrder.orderId || dispatchOrder.id,
            phone: dispatchOrder.phone || '',
            customerName: dispatchOrder.customerName || '',
            status: 'out_for_delivery',
            preparingStatus: 'dispatched',
            kitchenStatus: 'ready',
            kitchenReady: true,
            preparingReady: true,
            subtotal: dispatchedSubtotal,
            totalAmount: dispatchedTotalAmount,
            originalTotalAmount: dispatchOrder.originalTotalAmount || dispatchOrder.totalAmount,
            originalSubtotal: dispatchOrder.originalSubtotal || dispatchOrder.subtotal,
            dispatchedAt: new Date().toISOString(),
            dispatchedItems: dispatchedItemNames,
            untickedItems: untickedItemNames,
            dispatchedItemIndices: dispatchedIndices,
            ...(assignedAgent
              ? {
                  assignedAgentId: assignedAgent.id,
                  assignedAgentName: assignedAgent.name,
                  assignedAgentPhone: assignedAgent.phone,
                }
              : {}),
          }),
        }).catch(() => {});
      } catch {}

      updateDoc(doc(db, 'orders', dispatchOrder.id), updates).catch((err) => {
        console.warn('Dispatch updateDoc notice:', err);
      });

      if (dispatchOrder.customerEmail && dispatchOrder.customerEmail.includes('@')) {
        const curSettings = getLocalRestaurantSettings();
        if (curSettings?.emailEventToggles?.notifyOutForDelivery !== false) {
          sendOrderStatusEmail(
            {
              ...dispatchOrder,
              status: 'out_for_delivery',
              subtotal: dispatchedSubtotal,
              totalAmount: dispatchedTotalAmount,
              originalTotalAmount: dispatchOrder.originalTotalAmount || dispatchOrder.totalAmount,
              originalSubtotal: dispatchOrder.originalSubtotal || dispatchOrder.subtotal,
              dispatchedItems: dispatchedItemNames,
              untickedItems: untickedItemNames,
              dispatchedItemIndices: dispatchedIndices,
              assignedAgentName: assignedAgent?.name,
              assignedAgentPhone: assignedAgent?.phone
            },
            'out_for_delivery',
            curSettings
          ).catch(() => {});
        }
      }
    } catch (err) {
      console.error('Dispatch error:', err);
      setDispatchOrder(null);
    } finally {
      setIsDispatching(false);
    }
  };

  // Mark status as preparing (start packing)
  const handleStartPacking = async (orderId: string) => {
    const targetOrder = orders.find((o) => o.id === orderId || o.orderId === orderId);
    if (targetOrder) {
      deductStockForAcceptedOrder(targetOrder);
    }

    try {
      fetch(`/api/orders/${orderId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'preparing',
          preparingStatus: 'preparing',
          preparingSentAt: new Date().toISOString(),
        }),
      }).catch(() => {});

      await updateDoc(doc(db, 'orders', orderId), {
        status: 'preparing',
        preparingStatus: 'preparing',
        preparingSentAt: serverTimestamp()
      });
    } catch (err) {
      console.error('Start packing error:', err);
    }
  };

  // Filter orders based on active tab and search
  const filteredOrders = orders.filter((order) => {
    const q = searchQuery.toLowerCase().trim();
    const matchesSearch =
      !q ||
      order.orderId.toLowerCase().includes(q) ||
      order.customerName.toLowerCase().includes(q) ||
      order.phone.includes(q);

    if (!matchesSearch) return false;

    if (activeTab === 'active') {
      return order.status === 'accepted' || order.status === 'preparing';
    }
    if (activeTab === 'dispatched') {
      return order.status === 'out_for_delivery' || order.status === 'delivered';
    }
    return true;
  });

  const activePreparingCount = orders.filter(
    (o) => o.status === 'accepted' || o.status === 'preparing'
  ).length;

  const dispatchedOrdersCount = orders.filter(
    (o) => o.status === 'out_for_delivery' || o.status === 'delivered'
  ).length;

  const staffOptions = allPrepStaff.length > 0 ? allPrepStaff : staffList;

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111827] pb-20 font-sans">
      <div className="max-w-5xl mx-auto px-3.5 sm:px-6 pt-3.5 space-y-4">
        {/* Profile Section Design Language Hero Card */}
        <div className="bg-[#FFFFFF] rounded-[28px] p-3.5 shadow-[0_8px_30px_rgba(0,0,0,0.04)] border border-[#E5E7EB]/80">
          {/* Top Banner with Integrated Controls */}
          <div
            className="aspect-[16/5] min-h-[108px] w-full rounded-[22px] overflow-hidden relative transition-all duration-300"
            style={{
              background: isGradientBanner ? resolvedStaffProfile.bannerPhoto : undefined,
            }}
          >
            {!isGradientBanner && (
              <img
                src={resolvedStaffProfile.bannerPhoto}
                alt="Prep Banner"
                className="w-full h-full object-cover"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-b from-black/30 via-transparent to-black/20 pointer-events-none" />

            {/* Top-Left: Back (Admin Preview) or Store (Direct Staff) */}
            {isAdminPreview && onExitPreview ? (
              <button
                type="button"
                onClick={onExitPreview}
                className="absolute top-3 left-3 bg-white/95 backdrop-blur-md text-[#111827] hover:bg-white rounded-full px-3.5 py-1.5 text-xs font-bold shadow-sm flex items-center gap-1.5 cursor-pointer transition-transform active:scale-95 z-10"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            ) : (
              onOpenStore && (
                <button
                  type="button"
                  onClick={onOpenStore}
                  className="absolute top-3 left-3 bg-white/95 backdrop-blur-md text-[#111827] hover:bg-white rounded-full px-3.5 py-1.5 text-xs font-bold shadow-sm flex items-center gap-1.5 cursor-pointer transition-transform active:scale-95 z-10"
                >
                  <Store className="w-3.5 h-3.5" />
                  <span>Store</span>
                </button>
              )
            )}

            {/* Top-Right: Sound Toggle + Staff Switcher (Admin Preview) or Logout */}
            <div className="absolute top-3 right-3 flex items-center gap-2 z-10">
              {isAdminPreview && staffOptions.length > 1 && onSwitchPrepStaff && (
                <select
                  value={resolvedStaffProfile.id}
                  onChange={(e) => {
                    const found = staffOptions.find((s) => s.id === e.target.value);
                    if (found) onSwitchPrepStaff(found);
                  }}
                  className="bg-white/95 backdrop-blur-md text-[#111827] rounded-full px-3 py-1.5 text-xs font-bold shadow-sm border border-black/5 focus:outline-none cursor-pointer"
                >
                  {staffOptions.map((s) => (
                    <option key={s.id} value={s.id} className="bg-white text-[#111827]">
                      {s.name}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => setIsMuted(!isMuted)}
                className={`w-8 h-8 rounded-full backdrop-blur-md shadow-sm flex items-center justify-center cursor-pointer transition-transform active:scale-95 ${
                  isMuted
                    ? 'bg-[#FFF1F2]/95 text-[#E11D48]'
                    : 'bg-white/95 text-[#111827] hover:bg-white'
                }`}
                title={isMuted ? 'Unmute Sound' : 'Mute Sound'}
              >
                {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>

              {!isAdminPreview && onBackToAdmin && (
                <button
                  type="button"
                  onClick={onBackToAdmin}
                  className="w-8 h-8 rounded-full bg-white/95 backdrop-blur-md text-[#111827] hover:bg-[#FFF1F2] hover:text-[#E11D48] shadow-sm flex items-center justify-center cursor-pointer transition-colors"
                  title="Sign Out"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Overlapping Rainbow-Ring Avatar + Live Status Pill */}
          <div className="flex items-end justify-between px-2 -mt-9 relative z-10">
            <div className="w-20 h-20 rounded-full p-[3px] bg-gradient-to-tr from-[#F43F5E] via-[#F59E0B] to-[#10B981] shadow-md">
              <div className="w-full h-full rounded-full bg-white flex items-center justify-center overflow-hidden border-2 border-white">
                <img
                  src={resolvedStaffProfile.profilePhoto}
                  alt={resolvedStaffProfile.name}
                  className="w-full h-full object-cover rounded-full"
                />
              </div>
            </div>

            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#EEF2FF] text-[#4F46E5] border border-[#C7D2FE]">
              <Boxes className="w-3.5 h-3.5" />
              <span className="text-xs font-bold">Live Station</span>
            </div>
          </div>

          {/* Staff Name + Role Pill */}
          <div className="mt-3 px-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="font-bold text-[20px] text-[#111827] tracking-tight leading-tight">
                {resolvedStaffProfile.name}
              </h1>
              <span className="text-[10px] uppercase tracking-wider font-extrabold bg-[#111827] text-white px-2.5 py-0.5 rounded-full">
                PREP
              </span>
            </div>

            {resolvedStaffProfile.phone && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F8F9FA] border border-[#E5E7EB] text-xs font-semibold text-[#374151]">
                <Phone className="w-3 h-3 text-[#6B7280]" />
                {resolvedStaffProfile.phone}
              </span>
            )}
          </div>

          {/* 3-Column Summary Stats Box */}
          <div className="mt-3.5 bg-[#F8F9FA] border border-[#E5E7EB]/80 rounded-[18px] py-2.5 px-2 grid grid-cols-3 divide-x divide-[#E5E7EB] text-center">
            <div className="py-0.5">
              <div className="font-bold text-[17px] text-[#111827]">{activePreparingCount}</div>
              <div className="text-[11px] font-medium text-[#6B7280]">Packing</div>
            </div>
            <div className="py-0.5">
              <div className="font-bold text-[17px] text-[#10B981]">{dispatchedOrdersCount}</div>
              <div className="text-[11px] font-medium text-[#6B7280]">Dispatched</div>
            </div>
            <div className="py-0.5">
              <div className="font-bold text-[17px] text-[#4F46E5]">{orders.length}</div>
              <div className="text-[11px] font-medium text-[#6B7280]">Tickets</div>
            </div>
          </div>
        </div>

        {/* Filter Bar + Search */}
        <div className="bg-[#FFFFFF] rounded-[22px] p-2.5 border border-[#E5E7EB]/80 shadow-[0_4px_20px_rgba(0,0,0,0.03)] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setActiveTab('active')}
              className={`px-4 py-2 rounded-full font-bold text-xs flex items-center gap-2 transition-all whitespace-nowrap cursor-pointer ${
                activeTab === 'active'
                  ? 'bg-[#111827] text-white shadow-xs'
                  : 'bg-[#F8F9FA] text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              <Boxes className="w-3.5 h-3.5" />
              <span>Packing</span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                  activeTab === 'active'
                    ? 'bg-white/20 text-white'
                    : 'bg-[#E5E7EB] text-[#111827]'
                }`}
              >
                {activePreparingCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('dispatched')}
              className={`px-4 py-2 rounded-full font-bold text-xs flex items-center gap-2 transition-all whitespace-nowrap cursor-pointer ${
                activeTab === 'dispatched'
                  ? 'bg-[#111827] text-white shadow-xs'
                  : 'bg-[#F8F9FA] text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              <Bike className="w-3.5 h-3.5" />
              <span>Dispatched ({dispatchedOrdersCount})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('all')}
              className={`px-4 py-2 rounded-full font-bold text-xs flex items-center gap-2 transition-all whitespace-nowrap cursor-pointer ${
                activeTab === 'all'
                  ? 'bg-[#111827] text-white shadow-xs'
                  : 'bg-[#F8F9FA] text-[#4B5563] hover:text-[#111827]'
              }`}
            >
              <span>All ({orders.length})</span>
            </button>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search ticket # or name..."
              className="w-full pl-9 pr-3.5 py-2 rounded-full bg-[#F8F9FA] border border-[#E5E7EB] text-xs font-medium text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#111827]"
            />
          </div>
        </div>

        {/* Orders Grid */}
        {filteredOrders.length === 0 ? (
          <div className="bg-[#FFFFFF] rounded-[28px] border border-[#E5E7EB]/80 p-10 text-center shadow-[0_4px_20px_rgba(0,0,0,0.03)]">
            <div className="w-14 h-14 rounded-full bg-[#F8F9FA] border border-[#E5E7EB] flex items-center justify-center mx-auto mb-3 text-[#6B7280]">
              <PackageCheck className="w-6 h-6" />
            </div>
            <h3 className="font-bold text-base text-[#111827]">
              {activeTab === 'active' ? 'No Active Packing Tickets' : 'No Tickets Found'}
            </h3>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredOrders.map((order) => {
              const nonFoodItems = getOrderNonFoodItems(order);
              const progress = getOrderItemsProgress(order);
              const isPreparing = order.status === 'preparing';
              const isOut = order.status === 'out_for_delivery' || order.status === 'delivered';
              const classification = getOrderCategoryClassification(order);

              return (
                <div
                  key={order.id}
                  className="bg-[#FFFFFF] rounded-[24px] border border-[#E5E7EB] shadow-[0_6px_24px_rgba(0,0,0,0.04)] overflow-hidden flex flex-col justify-between transition-all"
                >
                  {/* Ticket Header */}
                  <div className="p-4 border-b border-[#F3F4F6] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="px-3 py-1 rounded-full bg-[#F8F9FA] border border-[#E5E7EB] font-mono font-extrabold text-sm text-[#111827]">
                        #{order.orderId}
                      </span>
                      <h3 className="font-bold text-sm text-[#111827] truncate">
                        {order.customerName}
                      </h3>
                    </div>

                    <div>
                      {order.status === 'accepted' && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#FEF3C7] text-[#B45309] text-[11px] font-bold">
                          <Clock className="w-3 h-3" />
                          New
                        </span>
                      )}
                      {isPreparing && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#EEF2FF] text-[#4F46E5] text-[11px] font-bold">
                          <Boxes className="w-3 h-3" />
                          Packing
                        </span>
                      )}
                      {isOut && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#ECFDF5] text-[#047857] text-[11px] font-bold">
                          <CheckCircle2 className="w-3 h-3" />
                          Dispatched
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Mixed Order Kitchen Sync Status */}
                  {classification.isMixedOrder && !isOut && (
                    <div className="px-4 pt-3">
                      <div
                        className={`p-2.5 rounded-[14px] border flex items-center justify-between gap-2 text-xs font-semibold ${
                          order.kitchenReady
                            ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
                            : 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <ChefHat className="w-4 h-4 shrink-0" />
                          <span>
                            {order.kitchenReady
                              ? 'Kitchen finished cooking'
                              : 'Kitchen is cooking food items'}
                          </span>
                        </div>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-white/80">
                          {order.kitchenReady ? 'Ready' : 'Cooking'}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Items Checklist */}
                  <div className="p-4 flex-1 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
                        Items ({progress.checked}/{progress.total})
                      </span>
                      {!isOut && !progress.allDone && (
                        <button
                          type="button"
                          onClick={() => handleTickAllItems(order.id, nonFoodItems.length)}
                          className="text-[11px] font-bold text-[#4F46E5] hover:bg-[#EEF2FF] px-2.5 py-1 rounded-full border border-[#C7D2FE] transition-colors cursor-pointer"
                        >
                          ✓ Tick All
                        </button>
                      )}
                    </div>

                    <div className="space-y-2">
                      {nonFoodItems.map((item, idx) => {
                        const isChecked = !!checkedItems[`${order.id}-${idx}`] || isOut;
                        return (
                          <div
                            key={idx}
                            onClick={() => !isOut && toggleItemCheck(order.id, idx)}
                            className={`p-3 rounded-[16px] border transition-all flex items-center justify-between gap-3 ${
                              isOut ? 'cursor-default' : 'cursor-pointer'
                            } ${
                              isChecked
                                ? 'bg-[#ECFDF5]/60 border-[#A7F3D0]'
                                : 'bg-[#F8F9FA] border-[#E5E7EB] hover:border-[#D1D5DB]'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div
                                className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-all ${
                                  isChecked
                                    ? 'bg-[#10B981] text-white'
                                    : 'bg-white border-2 border-[#D1D5DB]'
                                }`}
                              >
                                {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                              </div>
                              <div className="min-w-0">
                                <span
                                  className={`font-bold text-xs sm:text-sm block truncate ${
                                    isChecked ? 'line-through text-[#6B7280]' : 'text-[#111827]'
                                  }`}
                                >
                                  {item.quantity}x {item.name}
                                </span>
                              </div>
                            </div>

                            {item.selectedVariant && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white text-[#374151] border border-[#E5E7EB] shrink-0">
                                {item.selectedVariant.size}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {order.cookingInstructions && (
                      <div className="p-2.5 rounded-[14px] bg-[#FFFBEB] border border-[#FDE68A] text-xs font-medium text-[#92400E]">
                        Note: {order.cookingInstructions}
                      </div>
                    )}
                  </div>

                  {/* Card Footer Action */}
                  <div className="p-4 pt-0">
                    {!isOut ? (
                      <div className="space-y-2">
                        {order.status === 'accepted' && (
                          <button
                            type="button"
                            onClick={() => handleStartPacking(order.id)}
                            className="w-full py-2.5 px-4 rounded-full bg-[#EEF2FF] hover:bg-[#E0E7FF] text-[#4F46E5] font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                          >
                            <Boxes className="w-3.5 h-3.5" />
                            <span>Start Packing</span>
                          </button>
                        )}

                        {classification.isMixedOrder && !order.kitchenReady ? (
                          order.preparingReady ? (
                            <div className="w-full py-2.5 px-4 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[#047857] font-bold text-xs flex items-center justify-center gap-1.5">
                              <CheckCircle2 className="w-4 h-4" />
                              <span>Items Packed • Waiting for Kitchen</span>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handlePrepMarkFinished(order)}
                              className="w-full py-3 px-4 rounded-full bg-[#111827] hover:bg-black text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer"
                            >
                              <Boxes className="w-4 h-4 text-[#818CF8]" />
                              <span>I Finished (Items Packed)</span>
                            </button>
                          )
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleInitiateDispatch(order)}
                            className="w-full py-3 px-4 rounded-full bg-[#10B981] hover:bg-[#059669] text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer"
                          >
                            <Bike className="w-4 h-4" />
                            <span>Send to Delivery Rider</span>
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="w-full py-2.5 px-3.5 rounded-full bg-[#F8F9FA] border border-[#E5E7EB] flex items-center justify-between text-xs">
                        <span className="font-bold text-[#047857] flex items-center gap-1.5">
                          <Bike className="w-3.5 h-3.5" />
                          {order.assignedAgentName
                            ? `Rider: ${order.assignedAgentName}`
                            : 'Dispatched'}
                        </span>
                        <span className="font-bold text-[#111827]">₹{order.totalAmount}</span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Unified Dispatch to Delivery Rider Modal (Matches Admin Orders & Kitchen KDS) */}
      {dispatchOrder && (() => {
        const allItems = dispatchOrder.items || [];
        const nonFoodItems = getOrderNonFoodItems(dispatchOrder);

        const isItemTicked = (item: any) => {
          if (isNonFoodItem(item)) {
            const nfIdx = nonFoodItems.indexOf(item);
            if (nfIdx >= 0) {
              if (checkedItems[`${dispatchOrder.id}-${nfIdx}`] !== undefined) {
                return !!checkedItems[`${dispatchOrder.id}-${nfIdx}`];
              }
              return false;
            }
          }
          if (Array.isArray(dispatchOrder.kitchenTickedItems) && dispatchOrder.kitchenTickedItems.length > 0) {
            const n = String(item.name || (item as any).product?.name || '').toLowerCase().trim();
            return dispatchOrder.kitchenTickedItems.some((k) => String(k).toLowerCase().trim() === n);
          }
          return !!dispatchOrder.kitchenReady;
        };

        const tickedItems = allItems.filter((i) => isItemTicked(i));
        const allVerified = tickedItems.length === allItems.length && allItems.length > 0;

        let verifiedSubtotal = 0;
        const effectiveCharged = tickedItems.length > 0 ? tickedItems : allItems;
        effectiveCharged.forEach((i: any) => {
          const p = i.selectedVariant?.price ?? (i as any).product?.price ?? i.price ?? 0;
          verifiedSubtotal += p * (i.quantity || 1);
        });
        const finalCollectable = verifiedSubtotal + (Number(dispatchOrder.deliveryFee) || 0);

        return (
          <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-[#FFFFFF] rounded-[28px] max-w-md w-full border border-[#E5E7EB] shadow-2xl overflow-hidden">
              {/* Modal Header */}
              <div className="px-5 py-4 border-b border-[#F3F4F6] flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-[#2563EB] text-white flex items-center justify-center shrink-0">
                    <Bike className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-bold text-base text-[#111827]">
                      Dispatch to Delivery Agent
                    </h3>
                    <span className="text-xs font-medium text-[#6B7280]">
                      Order #{dispatchOrder.orderId} · {dispatchOrder.customerName}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDispatchOrder(null)}
                  className="w-8 h-8 rounded-full bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#4B5563] flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4 max-h-[78vh] overflow-y-auto">
                {/* Packing Verification Banner */}
                <div
                  className={`p-3 rounded-[16px] border flex items-center justify-between gap-2 ${
                    allVerified
                      ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
                      : 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-bold">
                    {allVerified ? (
                      <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0" />
                    )}
                    <span>
                      {allVerified
                        ? `All Items Packed (${tickedItems.length}/${allItems.length})`
                        : `Partial Packing (${tickedItems.length}/${allItems.length})`}
                    </span>
                  </div>
                  {!allVerified && (
                    <button
                      type="button"
                      onClick={() => handleTickAllItems(dispatchOrder.id, nonFoodItems.length)}
                      className="px-3 py-1 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer shrink-0"
                    >
                      ✓ Tick All
                    </button>
                  )}
                </div>

                {/* Bill Amount to Collect */}
                <div className="p-3.5 rounded-[16px] bg-[#F8F9FA] border border-[#E5E7EB] flex items-center justify-between">
                  <div>
                    <span className="text-[11px] font-medium text-[#6B7280] block">
                      Bill Amount to Collect
                    </span>
                    <span className="text-xl font-extrabold text-[#111827]">
                      ₹{finalCollectable}
                    </span>
                  </div>
                  <span className="text-xs font-medium text-[#6B7280]">
                    {tickedItems.length}/{allItems.length} items in parcel
                  </span>
                </div>

                {/* Parcel Item Verification List */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#6B7280]">
                      Parcel Item Verification ({tickedItems.length}/{allItems.length})
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleTickAllItems(dispatchOrder.id, nonFoodItems.length)}
                        className="px-2.5 py-1 rounded-lg bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#111827] text-[11px] font-bold cursor-pointer"
                      >
                        ✓ Tick All
                      </button>
                      <button
                        type="button"
                        onClick={() => handleUntickAllItems(dispatchOrder.id, nonFoodItems.length)}
                        className="px-2.5 py-1 rounded-lg bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#4B5563] text-[11px] font-semibold cursor-pointer"
                      >
                        Untick All
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                    {allItems.map((item: any, idx: number) => {
                      const isNF = isNonFoodItem(item);
                      const nfIdx = isNF ? nonFoodItems.indexOf(item) : -1;
                      const checked = isItemTicked(item);

                      return (
                        <div
                          key={idx}
                          onClick={() => {
                            if (isNF && nfIdx >= 0) {
                              toggleItemCheck(dispatchOrder.id, nfIdx);
                            }
                          }}
                          className={`p-2.5 rounded-[14px] border flex items-center justify-between gap-2 transition-all ${
                            isNF ? 'cursor-pointer' : 'cursor-default'
                          } ${
                            checked
                              ? 'bg-[#ECFDF5]/50 border-[#A7F3D0]'
                              : 'bg-[#F8F9FA] border-[#E5E7EB]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div
                              className={`w-4 h-4 rounded flex items-center justify-center shrink-0 ${
                                checked
                                  ? 'bg-[#10B981] text-white'
                                  : 'bg-white border border-[#D1D5DB]'
                              }`}
                            >
                              {checked && <Check className="w-3 h-3 stroke-[3]" />}
                            </div>
                            <span
                              className={`text-xs font-semibold truncate ${
                                checked ? 'text-[#111827]' : 'text-[#6B7280] line-through'
                              }`}
                            >
                              {item.quantity || 1}x {item.name || item.product?.name}
                            </span>
                          </div>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                              checked
                                ? 'bg-[#D1FAE5] text-[#065F46]'
                                : 'bg-[#F3F4F6] text-[#6B7280]'
                            }`}
                          >
                            {checked ? 'Packed' : 'Excluded'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Choose Delivery Rider from User Tab */}
                <div className="space-y-2 pt-1 border-t border-[#F3F4F6]">
                  <span className="text-xs font-semibold text-[#6B7280] block">
                    Choose Delivery Rider ({deliveryAgents.length} available)
                  </span>

                  {deliveryAgents.length === 0 ? (
                    <div className="p-3.5 rounded-[16px] bg-[#FFFBEB] border border-[#FDE68A] text-xs font-medium text-[#92400E]">
                      No Delivery Rider saved in User tab. Assign role "Rider" in the Admin User section to list riders here.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {deliveryAgents.map((agent) => {
                        const isSelected = selectedAgentId === agent.id;
                        return (
                          <div
                            key={agent.id}
                            onClick={() => setSelectedAgentId(agent.id)}
                            className={`p-3 rounded-[16px] border flex items-center justify-between gap-3 cursor-pointer transition-all ${
                              isSelected
                                ? 'border-[#2563EB] bg-[#EFF6FF]/60'
                                : 'border-[#E5E7EB] bg-[#FFFFFF] hover:border-[#D1D5DB]'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div
                                className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                  isSelected ? 'border-[#2563EB]' : 'border-[#9CA3AF]'
                                }`}
                              >
                                {isSelected && (
                                  <div className="w-2 h-2 rounded-full bg-[#2563EB]" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="font-bold text-xs sm:text-sm text-[#111827] truncate">
                                  {agent.name}
                                </div>
                                <div className="text-[11px] text-[#6B7280] truncate">
                                  {agent.vehicleType || 'Electric Scooter'}
                                  {agent.vehicleNumber ? ` · ${agent.vehicleNumber}` : ''}
                                </div>
                              </div>
                            </div>

                            <button
                              type="button"
                              disabled={isDispatching}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedAgentId(agent.id);
                                handleExecuteDispatch(agent.id);
                              }}
                              className="px-3.5 py-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-xs shrink-0 cursor-pointer transition-colors"
                            >
                              Assign & Send
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Modal Footer */}
                <div className="pt-2 border-t border-[#F3F4F6] flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={isDispatching}
                    onClick={() => handleExecuteDispatch('')}
                    className="text-xs font-semibold text-[#6B7280] hover:text-[#111827] underline cursor-pointer"
                  >
                    Dispatch unassigned
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setDispatchOrder(null)}
                      className="px-4 py-2 rounded-xl bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#111827] font-bold text-xs cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isDispatching}
                      onClick={() => handleExecuteDispatch()}
                      className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      <Bike className="w-3.5 h-3.5" />
                      <span>{isDispatching ? 'Sending...' : 'Confirm & Send'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};

export default PreparingDisplayPage;

