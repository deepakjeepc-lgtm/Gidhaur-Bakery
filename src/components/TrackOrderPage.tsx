import React, { useState, useEffect } from 'react';
import { 
  Search, ArrowLeft, Package, Phone,
  ChefHat, Bike, PackageCheck, Loader2, AlertCircle, 
  RefreshCw, XCircle, Clock,
  ShoppingBag, MapPin, FileText, CheckCircle2,
  Ban, AlertTriangle, Info, Bell
} from 'lucide-react';
import { db } from '../firebase/config';
import { doc, collection, query, where, limit, updateDoc, serverTimestamp } from 'firebase/firestore';
import { guardedGetDoc, guardedGetDocs, guardedOnSnapshot } from '../services/firestoreReadGuard';
import { Order, OrderStatus } from '../types';
import { registerPushSubscription, triggerServerTestPush } from '../utils/sound';
import { subscribeToLiveSync } from '../services/syncService';
import {
  isOrderFromToday,
  getTodayDateString,
  getCustomerOwnOrders,
  getCustomerHistoryOrders,
  updateCustomerStoredOrder,
  getArchivedOrders,
  syncArchivedOrdersFromServer,
  performDailyOrderRollover,
  removeCustomerOwnOrder,
  getDeletedOrderIds,
  markOrderPermanentlyDeleted,
  clearAllTrackingHistory,
  ensureCleanSlateReset,
} from '../services/orderArchiveService';
import { useAuth } from '../context/AuthContext';
import { getCachedCustomerProfile } from './customerUserHelper';
import { triggerHaptic } from '../utils/haptics';
import { getOrderCategoryClassification } from '../utils/orderCategoryHelper';
import { checkAndNotifyCustomerOrderStatus, registerCustomerOrderForNotifications } from '../services/customerNotificationService';

interface TrackOrderPageProps {
  initialOrderId?: string;
  initialPhone?: string;
  onBackToMenu: () => void;
  onReorder?: (items: any[]) => void;
}

const getOrderTimelineSteps = (ord: Order) => {
  const cat = getOrderCategoryClassification(ord);
  let prepLabel = 'Preparing';
  let prepSublabel = 'Order in preparation';
  let prepIcon = PackageCheck;

  if (cat === 'food_only') {
    prepLabel = 'Cooking';
    prepSublabel = 'Chef is preparing your fresh food';
    prepIcon = ChefHat;
  } else if (cat === 'non_food_only') {
    prepLabel = 'Preparing';
    prepSublabel = 'Items being packed & verified';
    prepIcon = PackageCheck;
  } else {
    prepLabel = 'Cooking & Prep';
    prepSublabel = 'Food cooking & items packed';
    prepIcon = ChefHat;
  }

  return [
    { key: 'pending', label: 'Order Placed', sublabel: 'Waiting for restaurant', icon: Clock },
    { key: 'accepted', label: 'Confirmed', sublabel: 'Restaurant accepted', icon: PackageCheck },
    { key: 'preparing', label: prepLabel, sublabel: prepSublabel, icon: prepIcon },
    { key: 'out_for_delivery', label: 'On the Way', sublabel: 'Rider dispatched', icon: Bike },
    { key: 'delivered', label: 'Delivered', sublabel: 'Order completed', icon: CheckCircle2 },
  ];
};

const isItemDispatched = (ord: Order, item: any, idx: number): boolean => {
  if (ord.status !== 'out_for_delivery') return true;
  if (Array.isArray(ord.dispatchedItemIndices) && ord.dispatchedItemIndices.length > 0) {
    return ord.dispatchedItemIndices.includes(idx);
  }
  const name = String(item.product?.name || item.name || '').trim().toLowerCase();
  if (Array.isArray(ord.dispatchedItems) && ord.dispatchedItems.length > 0) {
    return ord.dispatchedItems.some((d: string) => {
      const cleanD = String(d).toLowerCase().trim();
      return name.includes(cleanD) || cleanD.includes(name);
    });
  }
  if (Array.isArray(ord.untickedItems) && ord.untickedItems.length > 0) {
    return !ord.untickedItems.some((u: string) => {
      const cleanU = String(u).toLowerCase().trim();
      return name.includes(cleanU) || cleanU.includes(name);
    });
  }
  return true;
};

export const TrackOrderPage: React.FC<TrackOrderPageProps> = ({
  initialOrderId = '',
  initialPhone = '',
  onBackToMenu,
  onReorder,
}) => {
  const { user } = useAuth();
  const cachedProfile = getCachedCustomerProfile();
  const isRegisteredUser = Boolean(user || cachedProfile?.uid);
  const registeredUid = user?.uid || cachedProfile?.uid || '';
  const registeredPhone = String(cachedProfile?.PHONE || user?.phoneNumber || '').replace(/\D/g, '').slice(-10);
  const registeredEmail = String(cachedProfile?.EMAIL || user?.email || '').trim().toLowerCase();

  const [activeSubTab, setActiveSubTab] = useState<'today' | 'history'>('today');
  const [searchInput, setSearchInput] = useState('');
  const [orders, setOrders] = useState<Order[]>([]);
  const [historyOrders, setHistoryOrders] = useState<Order[]>([]);
  const [expandedOrders, setExpandedOrders] = useState<Set<string>>(new Set());
  const [itemsModalOrder, setItemsModalOrder] = useState<Order | null>(null);
  const [orderToCancel, setOrderToCancel] = useState<Order | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSearchBoxOpen, setIsSearchBoxOpen] = useState<boolean>(() => {
    const initialToday = getCustomerOwnOrders();
    return initialToday.length === 0;
  });
  const [pushNotificationStatus, setPushNotificationStatus] = useState<string>(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return Notification.permission;
    }
    return 'default';
  });
  const [isPushBannerDismissed, setIsPushBannerDismissed] = useState(false);

  const handleEnablePushAlerts = async () => {
    triggerHaptic('medium');
    const activeIds = orders.map((o) => o.orderId || o.id).filter(Boolean);
    const ok = await registerPushSubscription('customer', {
      orderIds: activeIds,
      phone: registeredPhone || (orders[0]?.phone ? String(orders[0].phone).replace(/\D/g, '').slice(-10) : ''),
      email: registeredEmail,
    });
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setPushNotificationStatus(Notification.permission);
    }
    if (ok) {
      triggerHaptic('success');
      triggerServerTestPush('customer', 4).catch(() => {});
      setIsPushBannerDismissed(true);
    }
  };
  const unsubscribeRef = React.useRef<(() => void) | null>(null);
  const orderListenersMapRef = React.useRef<Map<string, () => void>>(new Map());

  const clearAllActiveListeners = React.useCallback(() => {
    if (unsubscribeRef.current) {
      try {
        unsubscribeRef.current();
      } catch {}
      unsubscribeRef.current = null;
    }
    orderListenersMapRef.current.forEach((unsub) => {
      try {
        unsub();
      } catch {}
    });
    orderListenersMapRef.current.clear();
  }, []);

  // Overall component unmount cleanup: kill all pending order listeners
  useEffect(() => {
    ensureCleanSlateReset();
    return () => {
      clearAllActiveListeners();
    };
  }, [clearAllActiveListeners]);

  // Monitor order status updates and notify customer on phone/browser
  useEffect(() => {
    if (orders && orders.length > 0) {
      orders.forEach((o) => {
        registerCustomerOrderForNotifications(o.orderId || o.id, o.phone);
        checkAndNotifyCustomerOrderStatus(o);
      });
    }
  }, [orders]);

  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  const normalizeOrder = (data: any): Order => {
    const ordId = data.orderId || data.id || 'ORDER';
    return {
      id: data.id || ordId,
      orderId: ordId,
      customerUid: data.customerUid || data.userId,
      customerEmail: data.customerEmail,
      customerName: data.customerName || 'Customer',
      phone: data.phone || '',
      address: data.address || '',
      notes: data.notes || '',
      items: Array.isArray(data.items) ? data.items : [],
      subtotal: typeof data.subtotal === 'number' ? data.subtotal : 0,
      deliveryFee: typeof data.deliveryFee === 'number' ? data.deliveryFee : 0,
      totalAmount: typeof data.totalAmount === 'number' ? data.totalAmount : 0,
      status: (data.status as OrderStatus) || 'pending',
      paymentMethod: data.paymentMethod || 'cod',
      paymentStatus: data.paymentStatus || 'unpaid',
      assignedAgentId: data.assignedAgentId,
      assignedAgentName: data.assignedAgentName,
      assignedAgentPhone: data.assignedAgentPhone,
      assignedAgentVehicle: data.assignedAgentVehicle,
      assignedAgentVehicleNumber: data.assignedAgentVehicleNumber,
      customerLocation: data.customerLocation,
      riderLocation: data.riderLocation,
      createdAt: data.createdAt?.toDate ? data.createdAt.toDate() : (data.createdAt instanceof Date ? data.createdAt : (data.createdAt ? new Date(data.createdAt) : new Date())),
      updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate() : (data.updatedAt instanceof Date ? data.updatedAt : (data.updatedAt ? new Date(data.updatedAt) : undefined)),
      statusTimestamps: data.statusTimestamps,
      kitchenSentAt: data.kitchenSentAt?.toDate ? data.kitchenSentAt.toDate() : data.kitchenSentAt,
      acceptedAt: data.acceptedAt?.toDate ? data.acceptedAt.toDate() : data.acceptedAt,
      dispatchedAt: data.dispatchedAt?.toDate ? data.dispatchedAt.toDate() : data.dispatchedAt,
      deliveredAt: data.deliveredAt?.toDate ? data.deliveredAt.toDate() : data.deliveredAt,
      cancellationRequested: data.cancellationRequested,
      cancellationStatus: data.cancellationStatus,
      cancellationReason: data.cancellationReason,
      cancellationRequestedAt: data.cancellationRequestedAt,
      cancellationResolvedAt: data.cancellationResolvedAt,
    };
  };

  /**
   * Deduplicates orders and sorts newest-first (latest order always at index 0).
   * Excludes any order marked as permanently deleted by Admin.
   */
  const dedupeAndSortNewestFirst = React.useCallback((list: Order[]): Order[] => {
    const deletedSet = getDeletedOrderIds();
    const map = new Map<string, Order>();
    list.forEach((o) => {
      if (!o || (!o.orderId && !o.id)) return;
      if (!Array.isArray(o.items) || o.items.length === 0) return;
      if ((o as any).isDeleted) return;
      const id1 = String(o.id || '').toLowerCase();
      const id2 = String(o.orderId || '').toLowerCase();
      if ((id1 && deletedSet.has(id1)) || (id2 && deletedSet.has(id2))) return;
      const key = id2 || id1;
      const existing = map.get(key);
      map.set(key, existing ? { ...existing, ...o } : o);
    });
    return Array.from(map.values()).sort((a, b) => {
      const tA = a.createdAt instanceof Date ? a.createdAt.getTime() : new Date(a.createdAt || 0).getTime();
      const tB = b.createdAt instanceof Date ? b.createdAt.getTime() : new Date(b.createdAt || 0).getTime();
      return tB - tA;
    });
  }, []);

  /**
   * Checks if an order belongs to the current Registered User or was placed on this device.
   */
  const doesOrderBelongToCustomer = React.useCallback(
    (rawOrd: any, deviceOrderIds: Set<string>): boolean => {
      if (!rawOrd) return false;
      const id1 = String(rawOrd.id || '').toLowerCase();
      const id2 = String(rawOrd.orderId || '').toLowerCase();
      if ((id1 && deviceOrderIds.has(id1)) || (id2 && deviceOrderIds.has(id2))) {
        return true;
      }
      if (rawOrd.placedOnThisDevice === true) {
        return true;
      }
      if (!isRegisteredUser) return false;

      const ordUid = String(rawOrd.customerUid || rawOrd.userId || '');
      if (registeredUid && ordUid && ordUid === registeredUid) return true;

      const ordPhone = String(rawOrd.phone || '').replace(/\D/g, '').slice(-10);
      if (registeredPhone.length >= 10 && ordPhone === registeredPhone) return true;

      const ordEmail = String(rawOrd.customerEmail || '').trim().toLowerCase();
      if (registeredEmail && ordEmail && ordEmail === registeredEmail) return true;

      return false;
    },
    [isRegisteredUser, registeredUid, registeredPhone, registeredEmail]
  );

  const [currentDateStr, setCurrentDateStr] = useState(() => getTodayDateString());

  // Helper to purge deleted orders from local storage
  const purgeOrderFromLocalCache = (identifier: string, extraKeys: string[] = []) => {
    try {
      removeCustomerOwnOrder(identifier, extraKeys);
    } catch (e) {
      console.warn('Error purging order from cache:', e);
    }
  };

  const fetchFallbackOrders = async (
    identifier: string,
    isPhone: boolean
  ): Promise<Order[]> => {
    const clean = identifier.trim().toLowerCase().replace(/^#+/, '');
    const cleanNoHyphen = clean.replace(/-/g, '');
    const cleanDigits = identifier.replace(/\D/g, '');
    const deletedSet = getDeletedOrderIds();
    const todayStr = getTodayDateString();
    const results: Order[] = [];

    const isEligibleOrder = (o: any): boolean => {
      if (!o || (!o.orderId && !o.id)) return false;
      if (!Array.isArray(o.items) || o.items.length === 0) return false;
      if (o.isDeleted) return false;
      const id1 = String(o.id || '').toLowerCase();
      const id2 = String(o.orderId || '').toLowerCase();
      if ((id1 && deletedSet.has(id1)) || (id2 && deletedSet.has(id2))) return false;
      if (!isRegisteredUser) {
        return isOrderFromToday(o, todayStr);
      }
      return true;
    };

    const matchesIdentifier = (o: any): boolean => {
      const oPhone = String(o.phone || '').replace(/\D/g, '');
      const oId = String(o.orderId || o.id || '').toLowerCase().replace(/^#+/, '');
      const oIdNoHyphen = oId.replace(/-/g, '');
      return isPhone
        ? oPhone === cleanDigits || (cleanDigits.length >= 10 && oPhone.endsWith(cleanDigits))
        : oId === clean ||
          oIdNoHyphen === cleanNoHyphen ||
          (cleanDigits.length > 0 && (oId === cleanDigits || oId.endsWith(cleanDigits)));
    };

    // 1. Check customer's own device orders & history first
    try {
      const combinedLocal = [...getCustomerOwnOrders(), ...(isRegisteredUser ? getCustomerHistoryOrders() : [])];
      combinedLocal.forEach((o) => {
        if (!isEligibleOrder(o)) return;
        if (matchesIdentifier(o) && !results.some((r) => r.orderId === (o.orderId || o.id))) {
          results.push(normalizeOrder(o));
        }
      });
    } catch (err) {
      console.warn('LocalStorage orders fallback notice:', err);
    }

    // 2. Check local backend Express API
    try {
      const res = await fetch('/api/orders');
      if (res.ok) {
        const apiOrders = (await res.json()) as any[];
        if (Array.isArray(apiOrders)) {
          apiOrders.forEach((o) => {
            if (!isEligibleOrder(o)) return;
            if (matchesIdentifier(o) && !results.some((r) => r.orderId === (o.orderId || o.id))) {
              results.push(normalizeOrder(o));
            }
          });
        }
      }
    } catch (err) {
      console.warn('API orders fetch notice:', err);
    }

    return dedupeAndSortNewestFirst(results);
  };

  // Automatic Midnight Date Rollover on Customer Side:
  // As soon as the calendar date changes at 12:00 AM:
  // 1) All previous-day orders (in ANY status) move into Admin Archive.
  // 2) For Guest users: previous-day orders permanently disappear from the Guest screen.
  // 3) For Registered users: previous-day orders automatically shift from Today sub-tab into History sub-tab.
  useEffect(() => {
    const checkDateRollover = () => {
      const today = getTodayDateString();
      if (today !== currentDateStr) {
        setCurrentDateStr(today);
        // Trigger rollover in storage (moves past-day CUSTOMER_OWN_ORDERS into Admin Archive & CUSTOMER_HISTORY_ORDERS)
        getCustomerOwnOrders();

        setOrders((prevToday) => {
          if (prevToday.length > 0) {
            performDailyOrderRollover(prevToday);
          }
          const stillToday = prevToday.filter((o) => isOrderFromToday(o, today));
          const rolledToPast = prevToday.filter((o) => !isOrderFromToday(o, today));

          if (isRegisteredUser && rolledToPast.length > 0) {
            setHistoryOrders((prevHist) => dedupeAndSortNewestFirst([...rolledToPast, ...prevHist]));
          }

          if (stillToday.length === 0) {
            clearAllActiveListeners();
            if (!isRegisteredUser) {
              setIsSearchBoxOpen(true);
            }
            setErrorMessage(null);
            setItemsModalOrder(null);
            setOrderToCancel(null);
          }
          return dedupeAndSortNewestFirst(stillToday);
        });
      }
    };

    const timer = setInterval(checkDateRollover, 10000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkDateRollover();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [currentDateStr, isRegisteredUser, clearAllActiveListeners, dedupeAndSortNewestFirst]);

  // Real-time SSE live updates & 0ms instant Admin deletion sync across Guest, Today, and History
  useEffect(() => {
    const removeDeletedIdsFromState = (rawIds: string[]) => {
      const validIds = rawIds.filter(Boolean);
      if (validIds.length === 0) return;
      markOrderPermanentlyDeleted(validIds[0], validIds.slice(1));
      purgeOrderFromLocalCache(validIds[0], validIds.slice(1));

      const delLower = new Set(validIds.map((id) => String(id).toLowerCase()));
      validIds.forEach((id) => {
        const unsub = orderListenersMapRef.current.get(id);
        if (unsub) {
          try {
            unsub();
          } catch {}
          orderListenersMapRef.current.delete(id);
        }
      });

      setOrders((prev) => {
        const next = prev.filter(
          (o) =>
            !delLower.has(String(o.id || '').toLowerCase()) &&
            !delLower.has(String(o.orderId || '').toLowerCase())
        );
        if (next.length === 0 && !isRegisteredUser) {
          clearAllActiveListeners();
          setIsSearchBoxOpen(true);
        }
        return next;
      });

      setHistoryOrders((prev) =>
        prev.filter(
          (o) =>
            !delLower.has(String(o.id || '').toLowerCase()) &&
            !delLower.has(String(o.orderId || '').toLowerCase())
        )
      );

      setItemsModalOrder((prev) =>
        prev && (delLower.has(String(prev.id || '').toLowerCase()) || delLower.has(String(prev.orderId || '').toLowerCase()))
          ? null
          : prev
      );
      setOrderToCancel((prev) =>
        prev && (delLower.has(String(prev.id || '').toLowerCase()) || delLower.has(String(prev.orderId || '').toLowerCase()))
          ? null
          : prev
      );
    };

    const unsub = subscribeToLiveSync({
      onOrdersUpdate: (incomingOrders) => {
        if (!Array.isArray(incomingOrders)) return;
        const deletedSet = getDeletedOrderIds();
        const todayStr = getTodayDateString();

        setOrders((prev) => {
          if (prev.length === 0) return prev;
          const rolledOverForHistory: Order[] = [];

          const next = prev
            .filter((ord) => {
              const id1 = String(ord.id || '').toLowerCase();
              const id2 = String(ord.orderId || '').toLowerCase();
              if (deletedSet.has(id1) || deletedSet.has(id2)) {
                purgeOrderFromLocalCache(ord.id, [ord.orderId]);
                return false;
              }
              const match = incomingOrders.find(
                (io) => io.id === ord.id || io.orderId === ord.orderId
              );
              if (match && (match as any).isDeleted) {
                markOrderPermanentlyDeleted(ord.id, [ord.orderId]);
                purgeOrderFromLocalCache(ord.id, [ord.orderId]);
                return false;
              }
              const targetToCheck = match ? normalizeOrder(match) : ord;
              if (!isOrderFromToday(targetToCheck, todayStr)) {
                if (isRegisteredUser) {
                  rolledOverForHistory.push(targetToCheck);
                } else {
                  purgeOrderFromLocalCache(ord.id, [ord.orderId]);
                }
                return false;
              }
              return true;
            })
            .map((ord) => {
              const updated = incomingOrders.find(
                (io) => io.id === ord.id || io.orderId === ord.orderId
              );
              if (updated) {
                const norm = normalizeOrder(updated);
                updateCustomerStoredOrder(norm);
                return norm;
              }
              return ord;
            });

          if (isRegisteredUser && rolledOverForHistory.length > 0) {
            setHistoryOrders((prevHist) => dedupeAndSortNewestFirst([...rolledOverForHistory, ...prevHist]));
          }

          return dedupeAndSortNewestFirst(next);
        });

        if (isRegisteredUser) {
          setHistoryOrders((prevHist) => {
            if (prevHist.length === 0) return prevHist;
            return prevHist
              .filter((ord) => {
                const id1 = String(ord.id || '').toLowerCase();
                const id2 = String(ord.orderId || '').toLowerCase();
                return !deletedSet.has(id1) && !deletedSet.has(id2);
              })
              .map((ord) => {
                const updated = incomingOrders.find(
                  (io) => io.id === ord.id || io.orderId === ord.orderId
                );
                return updated ? normalizeOrder(updated) : ord;
              });
          });
        }
      },
      onOrdersDeleted: (payload) => {
        if (!payload) return;
        if (payload.clearAll) {
          clearAllTrackingHistory();
          clearAllActiveListeners();
          setOrders([]);
          setHistoryOrders([]);
          setIsSearchBoxOpen(true);
          setErrorMessage(null);
          setSearchInput('');
          setItemsModalOrder(null);
          setOrderToCancel(null);
          return;
        }

        if (Array.isArray(payload.deletedIds) && payload.deletedIds.length > 0) {
          removeDeletedIdsFromState(payload.deletedIds);
        }
      },
    });

    const handleOrderRemoved = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (!detail) return;
      const allIds = [detail.orderId, detail.id, ...(Array.isArray(detail.extraIds) ? detail.extraIds : [])].filter(Boolean);
      if (allIds.length > 0) {
        removeDeletedIdsFromState(allIds);
      }
    };

    const handleTrackingCleared = () => {
      clearAllActiveListeners();
      setOrders([]);
      setHistoryOrders([]);
      setIsSearchBoxOpen(true);
      setItemsModalOrder(null);
      setOrderToCancel(null);
    };

    const handleArchiveUpdated = () => {
      const deletedSet = getDeletedOrderIds();
      setOrders((prev) =>
        prev.filter((o) => {
          const id1 = String(o.id || '').toLowerCase();
          const id2 = String(o.orderId || '').toLowerCase();
          return !deletedSet.has(id1) && !deletedSet.has(id2);
        })
      );
      setHistoryOrders((prev) =>
        prev.filter((o) => {
          const id1 = String(o.id || '').toLowerCase();
          const id2 = String(o.orderId || '').toLowerCase();
          return !deletedSet.has(id1) && !deletedSet.has(id2);
        })
      );
    };

    window.addEventListener('swadeep_order_removed', handleOrderRemoved);
    window.addEventListener('gidhaur_tracking_history_cleared', handleTrackingCleared);
    window.addEventListener('gidhaur_order_history_updated', handleArchiveUpdated);
    window.addEventListener('storage', handleArchiveUpdated);

    return () => {
      unsub();
      window.removeEventListener('swadeep_order_removed', handleOrderRemoved);
      window.removeEventListener('gidhaur_tracking_history_cleared', handleTrackingCleared);
      window.removeEventListener('gidhaur_order_history_updated', handleArchiveUpdated);
      window.removeEventListener('storage', handleArchiveUpdated);
    };
  }, [clearAllActiveListeners, isRegisteredUser, dedupeAndSortNewestFirst]);

  const mapDocToOrder = (docSnap: any): Order => {
    const data = docSnap.data();
    return {
      id: docSnap.id,
      orderId: data.orderId || docSnap.id,
      customerUid: data.customerUid || data.userId,
      customerEmail: data.customerEmail,
      customerName: data.customerName || 'Customer',
      phone: data.phone || '',
      address: data.address || '',
      notes: data.notes || '',
      items: data.items || [],
      subtotal: data.subtotal || 0,
      deliveryFee: data.deliveryFee || 0,
      totalAmount: data.totalAmount || 0,
      status: data.status || 'pending',
      createdAt: data.createdAt?.toDate?.() || (data.createdAt ? new Date(data.createdAt) : new Date()),
      updatedAt: data.updatedAt?.toDate?.() || (data.updatedAt ? new Date(data.updatedAt) : undefined),
      acceptedAt: data.acceptedAt?.toDate?.() || (data.acceptedAt ? new Date(data.acceptedAt) : undefined),
      kitchenSentAt: data.kitchenSentAt?.toDate?.() || (data.kitchenSentAt ? new Date(data.kitchenSentAt) : undefined),
      dispatchedAt: data.dispatchedAt?.toDate?.() || (data.dispatchedAt ? new Date(data.dispatchedAt) : undefined),
      deliveredAt: data.deliveredAt?.toDate?.() || (data.deliveredAt ? new Date(data.deliveredAt) : undefined),
      statusTimestamps: data.statusTimestamps || {},
      assignedAgentId: data.assignedAgentId,
      assignedAgentName: data.assignedAgentName,
      assignedAgentPhone: data.assignedAgentPhone,
      assignedAgentVehicle: data.assignedAgentVehicle,
      assignedAgentVehicleNumber: data.assignedAgentVehicleNumber,
      customerLocation: data.customerLocation,
      riderLocation: data.riderLocation,
      paymentMethod: data.paymentMethod,
      paymentStatus: data.paymentStatus,
      cancellationRequested: data.cancellationRequested,
      cancellationStatus: data.cancellationStatus,
      cancellationReason: data.cancellationReason,
      cancellationRequestedAt: data.cancellationRequestedAt,
      cancellationResolvedAt: data.cancellationResolvedAt,
    };
  };

  /**
   * Attaches real-time Firestore onSnapshot listeners to active today orders for the current user.
   * Immediately removes any order deleted by Admin (!snap.exists() or liveData.isDeleted),
   * and shifts any order that rolled over past midnight into History (for registered users) or purges it (for guests).
   */
  const attachRealtimeListenersForOrders = React.useCallback(
    (targetOrders: Order[], extraAliases: string[] = []) => {
      targetOrders.slice(0, 15).forEach((ord) => {
        const docId = ord.id || ord.orderId;
        if (!docId || orderListenersMapRef.current.has(docId)) return;

        const unsub = guardedOnSnapshot(
          doc(db, 'orders', docId),
          `TrackOrderPage.liveDoc.${docId}`,
          (snap: any) => {
            const handlePermanentDelete = () => {
              const singleUnsub = orderListenersMapRef.current.get(docId);
              if (singleUnsub) {
                try {
                  singleUnsub();
                } catch {}
                orderListenersMapRef.current.delete(docId);
              }
              const allKeys = [docId, ord.id, ord.orderId, ...extraAliases].filter(Boolean);
              markOrderPermanentlyDeleted(docId, allKeys);
              purgeOrderFromLocalCache(docId, allKeys);

              const keySet = new Set(allKeys.map((k) => String(k).toLowerCase()));
              setOrders((prev) => {
                const next = prev.filter(
                  (o) =>
                    !keySet.has(String(o.id || '').toLowerCase()) &&
                    !keySet.has(String(o.orderId || '').toLowerCase())
                );
                if (next.length === 0 && !isRegisteredUser) {
                  setIsSearchBoxOpen(true);
                }
                return next;
              });
              setHistoryOrders((prev) =>
                prev.filter(
                  (o) =>
                    !keySet.has(String(o.id || '').toLowerCase()) &&
                    !keySet.has(String(o.orderId || '').toLowerCase())
                )
              );
            };

            if (!snap.exists()) {
              handlePermanentDelete();
              return;
            }

            const liveData = snap.data();
            if (liveData.isDeleted) {
              handlePermanentDelete();
              return;
            }

            const updatedOrder = mapDocToOrder(snap);
            updateCustomerStoredOrder(updatedOrder);

            // Check if date rolled over past midnight
            if (!isOrderFromToday(updatedOrder)) {
              const singleUnsub = orderListenersMapRef.current.get(docId);
              if (singleUnsub) {
                try {
                  singleUnsub();
                } catch {}
                orderListenersMapRef.current.delete(docId);
              }
              performDailyOrderRollover([updatedOrder]);
              setOrders((prev) =>
                prev.filter((o) => o.id !== docId && o.orderId !== ord.orderId && o.id !== ord.id)
              );
              if (isRegisteredUser) {
                setHistoryOrders((prevHist) => dedupeAndSortNewestFirst([updatedOrder, ...prevHist]));
              } else {
                purgeOrderFromLocalCache(docId, [ord.id, ord.orderId]);
              }
              return;
            }

            setOrders((prev) =>
              dedupeAndSortNewestFirst(
                prev.map((o) =>
                  o.id === docId || o.orderId === ord.orderId || o.id === ord.id ? updatedOrder : o
                )
              )
            );
          },
          (err: any) => {
            console.warn('Direct order doc listener note (offline/quota):', err);
          }
        );

        orderListenersMapRef.current.set(docId, unsub);
      });
    },
    [isRegisteredUser, dedupeAndSortNewestFirst]
  );

  // Unified Multi-Order Initializer for both Guest Users and Registered Users
  useEffect(() => {
    let mounted = true;

    const loadAllUserOrders = async () => {
      try {
        ensureCleanSlateReset();
        const todayStr = getTodayDateString();
        const deletedSet = getDeletedOrderIds();

        // 1. Synchronous 0ms load of all device orders from today
        const ownTodayRaw = getCustomerOwnOrders();
        const deviceOrderIds = new Set<string>();
        ownTodayRaw.forEach((o: any) => {
          if (o?.id) deviceOrderIds.add(String(o.id).toLowerCase());
          if (o?.orderId) deviceOrderIds.add(String(o.orderId).toLowerCase());
        });

        if (!isRegisteredUser) {
          // GUEST USER: Load ALL orders placed on this device today (newest on top)
          const initialGuestToday = dedupeAndSortNewestFirst(ownTodayRaw.map(normalizeOrder));
          if (mounted && initialGuestToday.length > 0) {
            setOrders(initialGuestToday);
            setExpandedOrders(new Set(initialGuestToday.map((o) => o.orderId)));
            setIsSearchBoxOpen(false);
            setErrorMessage(null);
            attachRealtimeListenersForOrders(initialGuestToday);
          }

          // If initialOrderId or initialPhone was also passed (e.g. right after placing a new order),
          // merge it with existing today orders instead of overwriting!
          if (initialOrderId) {
            await subscribeToSingleOrder(initialOrderId, true, true);
          } else if (initialPhone) {
            await subscribeToPhoneOrders(initialPhone, true, true);
          } else if (initialGuestToday.length === 0 && mounted) {
            setOrders([]);
            setIsSearchBoxOpen(true);
            setErrorMessage(null);
          }
          return;
        }

        // REGISTERED USER: Load both Today orders and History (past-day) orders immediately in 0ms
        const ownHistoryRaw = getCustomerHistoryOrders();
        ownHistoryRaw.forEach((o: any) => {
          if (o?.id) deviceOrderIds.add(String(o.id).toLowerCase());
          if (o?.orderId) deviceOrderIds.add(String(o.orderId).toLowerCase());
        });

        const localArchiveRaw = getArchivedOrders();
        const combinedLocalRaw = [...ownTodayRaw, ...ownHistoryRaw, ...localArchiveRaw].filter((o) =>
          doesOrderBelongToCustomer(o, deviceOrderIds)
        );

        const initToday: Order[] = [];
        const initHistory: Order[] = [];

        combinedLocalRaw.forEach((raw) => {
          const id1 = String(raw?.id || '').toLowerCase();
          const id2 = String(raw?.orderId || '').toLowerCase();
          if ((id1 && deletedSet.has(id1)) || (id2 && deletedSet.has(id2))) return;
          const norm = normalizeOrder(raw);
          if (isOrderFromToday(norm, todayStr)) {
            initToday.push(norm);
          } else {
            initHistory.push(norm);
          }
        });

        const sortedInitToday = dedupeAndSortNewestFirst(initToday);
        const sortedInitHistory = dedupeAndSortNewestFirst(initHistory);

        if (mounted) {
          setOrders(sortedInitToday);
          setHistoryOrders(sortedInitHistory);
          if (sortedInitToday.length > 0) {
            setExpandedOrders(new Set(sortedInitToday.map((o) => o.orderId)));
            setIsSearchBoxOpen(false);
          } else if (sortedInitHistory.length > 0) {
            setIsSearchBoxOpen(false);
          }
          if (sortedInitToday.length > 0) {
            attachRealtimeListenersForOrders(sortedInitToday);
          }
        }

        // 2. Sync with backend /api/orders & /api/orders/archive (0 Firestore reads)
        try {
          const [liveRes, syncedArchive] = await Promise.all([
            fetch('/api/orders').then((r) => (r.ok ? r.json() : [])).catch(() => []),
            syncArchivedOrdersFromServer().catch(() => []),
          ]);

          if (!mounted) return;
          const freshDeleted = getDeletedOrderIds();
          const allFromServer = [
            ...(Array.isArray(liveRes) ? liveRes : []),
            ...(Array.isArray(syncedArchive) ? syncedArchive : []),
          ].filter((o) => doesOrderBelongToCustomer(o, deviceOrderIds));

          if (allFromServer.length > 0) {
            const nextToday: Order[] = [...sortedInitToday];
            const nextHist: Order[] = [...sortedInitHistory];

            allFromServer.forEach((raw) => {
              const id1 = String(raw?.id || '').toLowerCase();
              const id2 = String(raw?.orderId || '').toLowerCase();
              if ((id1 && freshDeleted.has(id1)) || (id2 && freshDeleted.has(id2))) return;
              const norm = normalizeOrder(raw);
              if (isOrderFromToday(norm, todayStr)) {
                nextToday.push(norm);
              } else {
                nextHist.push(norm);
              }
            });

            const mergedToday = dedupeAndSortNewestFirst(nextToday);
            const mergedHist = dedupeAndSortNewestFirst(nextHist);

            setOrders(mergedToday);
            setHistoryOrders(mergedHist);
            if (mergedToday.length > 0) {
              setIsSearchBoxOpen(false);
              setExpandedOrders((prev) => {
                const s = new Set(prev);
                mergedToday.forEach((o) => s.add(o.orderId));
                return s;
              });
              attachRealtimeListenersForOrders(mergedToday);
            }
          }
        } catch {}

        // 3. If initialOrderId or registeredPhone is available, also sync any missing orders
        if (initialOrderId) {
          await subscribeToSingleOrder(initialOrderId, true, true);
        } else if (registeredPhone.length === 10) {
          await subscribeToPhoneOrders(registeredPhone, true, true);
        }
      } catch (e) {
        console.warn('Order tracking initialization note:', e);
      }
    };

    loadAllUserOrders();
    return () => {
      mounted = false;
    };
  }, [
    initialOrderId,
    initialPhone,
    isRegisteredUser,
    registeredUid,
    registeredPhone,
    dedupeAndSortNewestFirst,
    doesOrderBelongToCustomer,
    attachRealtimeListenersForOrders,
  ]);

  const getStepTime = (ord: Order, stepKey: string, stepIndex: number, currentStepIndex: number): string | null => {
    // 1. Check statusTimestamps map
    const rawFromMap = ord.statusTimestamps?.[stepKey];
    if (rawFromMap) {
      const d = rawFromMap.toDate ? rawFromMap.toDate() : new Date(rawFromMap);
      if (!isNaN(d.getTime())) {
        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
      }
    }

    // 2. Check dedicated fields
    let directDate: Date | null = null;
    if (stepKey === 'pending') {
      directDate = ord.createdAt instanceof Date ? ord.createdAt : (ord.createdAt ? new Date(ord.createdAt) : null);
    } else if (stepKey === 'accepted') {
      directDate = ord.acceptedAt instanceof Date ? ord.acceptedAt : (ord.acceptedAt ? new Date(ord.acceptedAt) : null);
    } else if (stepKey === 'preparing') {
      directDate = ord.kitchenSentAt instanceof Date ? ord.kitchenSentAt : (ord.kitchenSentAt ? new Date(ord.kitchenSentAt) : null);
    } else if (stepKey === 'out_for_delivery') {
      directDate = ord.dispatchedAt instanceof Date ? ord.dispatchedAt : (ord.dispatchedAt ? new Date(ord.dispatchedAt) : null);
    } else if (stepKey === 'delivered') {
      directDate = ord.deliveredAt instanceof Date ? ord.deliveredAt : (ord.deliveredAt ? new Date(ord.deliveredAt) : null);
    }

    if (directDate && !isNaN(directDate.getTime())) {
      return directDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    }

    // 3. If step is completed or current, calculate reasonable offset relative to createdAt if direct date not found
    if (stepIndex <= currentStepIndex) {
      const baseDate = ord.createdAt instanceof Date ? ord.createdAt : (ord.createdAt ? new Date(ord.createdAt) : null);
      if (baseDate && !isNaN(baseDate.getTime())) {
        if (stepIndex === 0) {
          return baseDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
        }
        // Estimated step delta for smooth historical visual
        const deltaMinutes = stepIndex === 1 ? 2 : stepIndex === 2 ? 6 : stepIndex === 3 ? 14 : 25;
        const simDate = new Date(baseDate.getTime() + deltaMinutes * 60 * 1000);
        return simDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
      }
    }

    return null;
  };

  const subscribeToSingleOrder = async (
    rawId: string,
    isSilentAutoLoad = false,
    mergeWithExisting = true
  ) => {
    const rawClean = rawId.trim();
    if (!rawClean) return;

    const cleanNoHash = rawClean.replace(/^#+/, '').trim();
    const deletedSet = getDeletedOrderIds();
    if (
      deletedSet.has(rawClean.toLowerCase()) ||
      (cleanNoHash && deletedSet.has(cleanNoHash.toLowerCase()))
    ) {
      purgeOrderFromLocalCache(rawClean, [cleanNoHash]);
      if (!isSilentAutoLoad) {
        setErrorMessage(`No order found with ID "${rawClean}".`);
      }
      return;
    }

    if (!isSilentAutoLoad) {
      setIsLoading(true);
      setErrorMessage(null);
    }

    const todayStr = getTodayDateString();
    const ownDeviceToday = getCustomerOwnOrders().map(normalizeOrder);

    // 1. Check local customer storage and backend for instant feedback
    const localMatches = await fetchFallbackOrders(rawClean, false);
    if (localMatches.length > 0) {
      const todayMatches = localMatches.filter((o) => isOrderFromToday(o, todayStr));
      const pastMatches = localMatches.filter((o) => !isOrderFromToday(o, todayStr));

      if (todayMatches.length > 0) {
        setOrders((prev) =>
          dedupeAndSortNewestFirst(
            mergeWithExisting ? [...todayMatches, ...ownDeviceToday, ...prev] : [...todayMatches, ...ownDeviceToday]
          )
        );
        setExpandedOrders((prev) => {
          const s = new Set(prev);
          todayMatches.forEach((o) => s.add(o.orderId));
          return s;
        });
        setActiveSubTab('today');
        setIsSearchBoxOpen(false);
      } else if (isRegisteredUser && pastMatches.length > 0) {
        setHistoryOrders((prev) => dedupeAndSortNewestFirst([...pastMatches, ...prev]));
        setExpandedOrders((prev) => {
          const s = new Set(prev);
          pastMatches.forEach((o) => s.add(o.orderId));
          return s;
        });
        setActiveSubTab('history');
        setIsSearchBoxOpen(false);
      }
      setIsLoading(false);
      setErrorMessage(null);
    }

    // 2. Fetch single exact order document from Firestore
    try {
      let targetSnap = await guardedGetDoc(doc(db, 'orders', rawClean), 'TrackOrderPage.singleOrder');
      if (!targetSnap.exists() && cleanNoHash && cleanNoHash !== rawClean) {
        targetSnap = await guardedGetDoc(doc(db, 'orders', cleanNoHash), 'TrackOrderPage.singleOrderNoHash');
      }

      if (targetSnap.exists()) {
        const data = targetSnap.data();
        const mapped = mapDocToOrder(targetSnap);

        if (!data.isDeleted) {
          if (isOrderFromToday(mapped, todayStr)) {
            setOrders((prev) => {
              const merged = dedupeAndSortNewestFirst(
                mergeWithExisting ? [mapped, ...ownDeviceToday, ...prev] : [mapped, ...ownDeviceToday]
              );
              attachRealtimeListenersForOrders(merged, [rawClean, cleanNoHash]);
              return merged;
            });
            setExpandedOrders((prev) => new Set([...Array.from(prev), mapped.orderId]));
            setActiveSubTab('today');
            setIsSearchBoxOpen(false);
            setIsLoading(false);
            setErrorMessage(null);
            return;
          } else if (isRegisteredUser) {
            setHistoryOrders((prev) => dedupeAndSortNewestFirst([mapped, ...prev]));
            setExpandedOrders((prev) => new Set([...Array.from(prev), mapped.orderId]));
            setActiveSubTab('history');
            setIsSearchBoxOpen(false);
            setIsLoading(false);
            setErrorMessage(null);
            return;
          }
        }
      }

      // If document was not found in Firestore (deleted by Admin or rolled over)
      purgeOrderFromLocalCache(rawClean, [cleanNoHash]);
      setIsLoading(false);
      if (!isSilentAutoLoad && localMatches.length === 0) {
        setErrorMessage(`No active order found with ID "${rawClean}".`);
      }
    } catch (e: any) {
      setIsLoading(false);
      if (localMatches.length > 0) {
        attachRealtimeListenersForOrders(localMatches.filter((o) => isOrderFromToday(o, todayStr)), [
          rawClean,
          cleanNoHash,
        ]);
      } else if (!isSilentAutoLoad) {
        setErrorMessage(e?.message || `No order found with ID "${rawClean}".`);
      }
    }
  };

  const subscribeToPhoneOrders = async (
    rawPhone: string,
    isSilentAutoLoad = false,
    mergeWithExisting = true
  ) => {
    const cleanPhone = rawPhone.trim().replace(/\D/g, '').slice(-10);
    if (!cleanPhone || cleanPhone.length < 10) return;

    if (!isSilentAutoLoad) {
      setIsLoading(true);
      setErrorMessage(null);
    }

    const todayStr = getTodayDateString();
    const ownDeviceToday = getCustomerOwnOrders().map(normalizeOrder);

    // 1. Check local customer storage and backend for instant feedback
    const localMatches = await fetchFallbackOrders(cleanPhone, true);
    if (localMatches.length > 0) {
      const todayMatches = localMatches.filter((o) => isOrderFromToday(o, todayStr));
      const pastMatches = localMatches.filter((o) => !isOrderFromToday(o, todayStr));

      if (todayMatches.length > 0) {
        setOrders((prev) =>
          dedupeAndSortNewestFirst(
            mergeWithExisting ? [...todayMatches, ...ownDeviceToday, ...prev] : [...todayMatches, ...ownDeviceToday]
          )
        );
        setExpandedOrders((prev) => new Set([...Array.from(prev), todayMatches[0].orderId]));
        setIsSearchBoxOpen(false);
      }
      if (isRegisteredUser && pastMatches.length > 0) {
        setHistoryOrders((prev) => dedupeAndSortNewestFirst([...pastMatches, ...prev]));
      }
      setIsLoading(false);
      setErrorMessage(null);
    }

    // 2. One-time getDocs query with limit(15)
    try {
      const ordersCol = collection(db, 'orders');
      const q = query(ordersCol, where('phone', '==', cleanPhone), limit(15));
      const querySnapshot = await guardedGetDocs(q, 'TrackOrderPage.phoneOrdersOneTime');

      setIsLoading(false);
      const deletedSet = getDeletedOrderIds();
      const fetchedToday: Order[] = [];
      const fetchedPast: Order[] = [];

      if (!querySnapshot.empty) {
        querySnapshot.forEach((docSnap) => {
          const data = docSnap.data();
          if (data.isDeleted) return;
          const id1 = String(docSnap.id || '').toLowerCase();
          const id2 = String(data.orderId || '').toLowerCase();
          if (deletedSet.has(id1) || deletedSet.has(id2)) return;
          const mapped = mapDocToOrder(docSnap);
          if (isOrderFromToday(mapped, todayStr)) {
            fetchedToday.push(mapped);
          } else {
            fetchedPast.push(mapped);
          }
        });
      }

      if (fetchedToday.length === 0 && (!isRegisteredUser || fetchedPast.length === 0) && localMatches.length === 0) {
        if (!isSilentAutoLoad) {
          setErrorMessage(`No active orders from today found for mobile "${cleanPhone}".`);
        }
        return;
      }

      if (fetchedToday.length > 0) {
        setOrders((prev) => {
          const merged = dedupeAndSortNewestFirst(
            mergeWithExisting ? [...fetchedToday, ...ownDeviceToday, ...prev] : [...fetchedToday, ...ownDeviceToday]
          );
          attachRealtimeListenersForOrders(merged);
          return merged;
        });
        setIsSearchBoxOpen(false);
        setErrorMessage(null);
        setExpandedOrders((prev) => {
          const newSet = new Set(prev);
          fetchedToday.forEach((o) => newSet.add(o.orderId));
          return newSet;
        });
      }

      if (isRegisteredUser && fetchedPast.length > 0) {
        setHistoryOrders((prev) => dedupeAndSortNewestFirst([...fetchedPast, ...prev]));
      }
    } catch (e: any) {
      setIsLoading(false);
      if (localMatches.length > 0) {
        attachRealtimeListenersForOrders(localMatches.filter((o) => isOrderFromToday(o, todayStr)));
      } else if (!isSilentAutoLoad) {
        setErrorMessage(e?.message || `No orders found for mobile "${cleanPhone}".`);
      }
    }
  };

  const handleSmartSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const queryStr = searchInput.trim();
    if (!queryStr) {
      setErrorMessage('Please enter your 5-digit Order ID or 10-digit Phone Number.');
      return;
    }

    const digitsOnly = queryStr.replace(/\D/g, '');
    if (digitsOnly.length === 10) {
      await subscribeToPhoneOrders(digitsOnly, false, true);
    } else {
      await subscribeToSingleOrder(queryStr, false, true);
    }
  };

  const handleConfirmCancelRequest = async () => {
    if (!orderToCancel) return;
    const targetOrder = orderToCancel;
    const nowIso = new Date().toISOString();
    const updatedOrder: OrderData = {
      ...targetOrder,
      cancellationRequested: true,
      cancellationStatus: 'requested',
      cancellationRequestedAt: nowIso,
    };

    try {
      setIsCancelling(true);
      triggerHaptic('medium');

      // 0ms optimistic UI & local storage update
      updateCustomerStoredOrder(updatedOrder);
      setOrders((prev) =>
        prev.map((o) =>
          o.orderId === targetOrder.orderId || o.id === targetOrder.id ? updatedOrder : o
        )
      );
      setHistoryOrders((prev) =>
        prev.map((o) =>
          o.orderId === targetOrder.orderId || o.id === targetOrder.id ? updatedOrder : o
        )
      );
      setSuccessNotice(`Cancellation requested for Order #${targetOrder.orderId}. Restaurant is reviewing.`);
      setOrderToCancel(null);

      // Sync with Express backend
      try {
        fetch(`/api/orders/${targetOrder.id || targetOrder.orderId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cancellationRequested: true,
            cancellationStatus: 'requested',
            cancellationRequestedAt: nowIso,
          }),
        }).catch(() => {});
      } catch {}

      // Best-effort Firestore sync (non-fatal if doc is local-only or blocked by rules/quota)
      if (targetOrder.id && !String(targetOrder.id).startsWith('local-')) {
        const orderDocRef = doc(db, 'orders', targetOrder.id);
        await updateDoc(orderDocRef, {
          cancellationRequested: true,
          cancellationStatus: 'requested',
          cancellationRequestedAt: serverTimestamp(),
          totalAmount: Number(targetOrder.totalAmount) || 0,
        }).catch(() => {});
      }
    } catch {
      // Optimistic update already applied
    } finally {
      setIsCancelling(false);
    }
  };

  const getStatusBadge = (status: OrderStatus) => {
    switch (status) {
      case 'delivered': return { text: 'Delivered', bg: 'bg-emerald-500/15 text-emerald-600 border-emerald-500/20' };
      case 'out_for_delivery': return { text: 'On the Way', bg: 'bg-sky-500/15 text-sky-600 border-sky-500/20' };
      case 'preparing': return { text: 'Preparing', bg: 'bg-amber-500/15 text-amber-600 border-amber-500/20' };
      case 'accepted': return { text: 'Confirmed', bg: 'bg-indigo-500/15 text-indigo-600 border-indigo-500/20' };
      case 'rejected': return { text: 'Cancelled', bg: 'bg-red-500/15 text-red-600 border-red-500/20' };
      default: return { text: 'Order Placed', bg: 'bg-slate-500/15 text-slate-600 border-slate-500/20' };
    }
  };

  const displayedOrders = isRegisteredUser && activeSubTab === 'history' ? historyOrders : orders;

  return (
    <div className="max-w-2xl mx-auto px-3 sm:px-6 pt-1 sm:pt-4 pb-8 space-y-3">
      {/* Top Bar Header Capsule — Single row for Guest, Expanded 2-row with Today & History sub-tabs for Registered Users */}
      <div
        className={`bg-white/80 p-2 sm:p-2.5 border border-slate-200/80 backdrop-blur-md shadow-xs mb-3 ${
          isRegisteredUser ? 'rounded-[28px] space-y-2' : 'rounded-full flex items-center justify-between'
        }`}
      >
        <div className={`flex items-center justify-between gap-2 ${isRegisteredUser ? 'w-full' : 'w-full'}`}>
          <button
            onClick={onBackToMenu}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-white hover:bg-slate-50 border border-slate-200/80 rounded-full text-[13px] font-bold text-slate-700 transition-all shadow-xs active:scale-95 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Menu</span>
          </button>

          {(orders.length > 0 || historyOrders.length > 0 || isRegisteredUser) && (
            <button
              onClick={() => {
                triggerHaptic('selection');
                setIsSearchBoxOpen(!isSearchBoxOpen);
              }}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-[13px] font-bold transition-all shadow-xs active:scale-95 border cursor-pointer ${
                isSearchBoxOpen
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200/80'
              }`}
            >
              <Search className={`w-4 h-4 ${isSearchBoxOpen ? 'text-white/70' : 'text-slate-400'}`} />
              <span>{isSearchBoxOpen ? 'Close Search' : 'Track Another'}</span>
            </button>
          )}
        </div>

        {/* Row 2: Registered User Today & History Sub-Tabs */}
        {isRegisteredUser && (
          <div className="grid grid-cols-2 gap-1.5 bg-slate-100/90 p-1 rounded-full border border-slate-200/70">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setActiveSubTab('today');
                setErrorMessage(null);
              }}
              className={`py-2 px-4 rounded-full text-[13px] font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                activeSubTab === 'today'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              id="track-subtab-today"
            >
              <span>Today</span>
              {orders.length > 0 && (
                <span
                  className={`text-[11px] font-mono px-1.5 py-0.2 rounded-full ${
                    activeSubTab === 'today' ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-700'
                  }`}
                >
                  {orders.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setActiveSubTab('history');
                setIsSearchBoxOpen(false);
                setErrorMessage(null);
              }}
              className={`py-2 px-4 rounded-full text-[13px] font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                activeSubTab === 'history'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              id="track-subtab-history"
            >
              <span>History</span>
              {historyOrders.length > 0 && (
                <span
                  className={`text-[11px] font-mono px-1.5 py-0.2 rounded-full ${
                    activeSubTab === 'history' ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-700'
                  }`}
                >
                  {historyOrders.length}
                </span>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Success Notification Banner */}
      {successNotice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-2xl text-emerald-800 text-xs font-semibold flex items-center justify-between gap-2 animate-in fade-in slide-in-from-top-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{successNotice}</span>
          </div>
          <button
            onClick={() => setSuccessNotice(null)}
            className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* Optional Lock Screen Push Notification Banner (Appears if permission not granted yet) */}
      {pushNotificationStatus !== 'granted' && orders.length > 0 && !isPushBannerDismissed && (
        <div className="p-3 bg-amber-50 border border-amber-200/80 rounded-2xl flex items-center justify-between gap-3 shadow-2xs animate-in fade-in slide-in-from-top-1">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <Bell className="w-4 h-4 stroke-[2]" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-amber-950 truncate">Lock Screen Alerts</p>
              <p className="text-[11px] font-medium text-amber-700 truncate">Get updates when app is closed</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleEnablePushAlerts}
              className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-full shadow-2xs active:scale-95 transition-all cursor-pointer"
              id="enable-lock-screen-push-btn"
            >
              Enable
            </button>
            <button
              type="button"
              onClick={() => setIsPushBannerDismissed(true)}
              className="w-6 h-6 rounded-full text-amber-600 hover:text-amber-800 flex items-center justify-center cursor-pointer"
              aria-label="Dismiss banner"
            >
              <XCircle className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Search / Track Box */}
      {(isSearchBoxOpen || (!isRegisteredUser && orders.length === 0)) && (
        <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200/80 shadow-2xl text-center relative overflow-hidden flex flex-col items-center justify-center mb-6 animate-in slide-in-from-top-4 fade-in duration-300">
          <div className="absolute top-0 left-0 right-0 h-24 bg-gradient-to-b from-slate-50 to-white pointer-events-none" />
          
          <div className="relative z-10 w-14 h-14 rounded-full bg-slate-50 text-slate-900 flex items-center justify-center mx-auto mb-4 border border-slate-100 shadow-sm">
            <Package className="w-6 h-6" />
          </div>

          <h1 className="relative z-10 font-heading font-extrabold text-2xl sm:text-3xl text-slate-900 mb-2">
            Track Your Order
          </h1>
          <p className="relative z-10 text-xs sm:text-sm text-slate-500 max-w-sm mx-auto mb-6 leading-relaxed">
            Enter your <strong className="text-slate-800 font-semibold">5-Digit Order ID</strong> or <strong className="text-slate-800 font-semibold">Mobile Number</strong>.
          </p>

          <form onSubmit={handleSmartSearch} className="relative z-10 w-full max-w-md mx-auto space-y-3">
            <div className="relative group">
              <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 group-focus-within:text-slate-800 transition-colors" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="e.g. 58291 or 9876543210"
                className="w-full pl-11 pr-4 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-sm text-slate-900 font-medium tracking-wide focus:bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/10 focus:border-slate-400 transition-all placeholder:text-slate-400"
              />
            </div>

            <button
              type="submit"
              disabled={isLoading || !searchInput.trim()}
              className="w-full py-3.5 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold text-sm rounded-2xl shadow-sm transition-all flex items-center justify-center gap-2 active:scale-[0.98]"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>Searching...</span>
                </>
              ) : (
                <span>Track Status</span>
              )}
            </button>
          </form>

          {errorMessage && (
            <div className="max-w-md mx-auto mt-4 p-3 bg-red-50 border border-red-200 rounded-2xl text-red-700 text-xs flex items-center gap-2 text-left w-full">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <span className="font-medium leading-relaxed">{errorMessage}</span>
            </div>
          )}
        </div>
      )}

      {/* Registered User Empty State for Today / History Sub-Tab */}
      {isRegisteredUser && !isSearchBoxOpen && displayedOrders.length === 0 && (
        <div className="bg-white rounded-3xl p-8 border border-slate-200/80 shadow-xs text-center flex flex-col items-center justify-center my-4">
          <div className="w-12 h-12 rounded-full bg-slate-50 text-slate-700 flex items-center justify-center mx-auto mb-3 border border-slate-200/70">
            <Package className="w-5 h-5" />
          </div>
          <h3 className="font-heading font-extrabold text-base text-slate-900">
            {activeSubTab === 'today' ? 'No Orders Placed Today' : 'No Past Orders in History'}
          </h3>
        </div>
      )}

      {/* Orders List (Stacked Newest on Top, Previous Below) */}
      <div className="space-y-4">
        {displayedOrders
          .filter((ord) => ord && ord.orderId && Array.isArray(ord.items) && ord.items.length > 0)
          .map((ord) => {
          const isExpanded = expandedOrders.has(ord.orderId);
          const badge = getStatusBadge(ord.status);
          const isDelivered = ord.status === 'delivered';
          const isCancelled = ord.status === 'rejected';
          const orderSteps = getOrderTimelineSteps(ord);
          const currentStepIndex = orderSteps.findIndex((s) => s.key === ord.status);
          const hasPartialUnticked =
            ord.status === 'out_for_delivery' &&
            Array.isArray(ord.untickedItems) &&
            ord.untickedItems.length > 0;
          
          return (
            <div 
              key={ord.orderId} 
              className={`bg-white rounded-3xl border shadow-sm overflow-hidden transition-all duration-300 ${isDelivered ? 'border-emerald-200/60 shadow-emerald-900/5' : isCancelled ? 'border-red-200/60 shadow-red-900/5' : 'border-slate-200/80 shadow-slate-900/5'} ${isExpanded ? 'ring-2 ring-slate-900/5 ring-offset-2' : 'hover:border-slate-300/80 hover:shadow-md'}`}
            >
              {/* Order Summary Header */}
              <div 
                className={`p-4 sm:p-5 flex flex-col justify-between gap-2.5 relative overflow-hidden transition-colors ${isDelivered ? 'bg-emerald-50/30' : isCancelled ? 'bg-red-50/30' : 'bg-white'}`}
              >
                <div className="flex items-center justify-between gap-3 w-full">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-extrabold text-[13px] text-slate-900 bg-white px-2.5 py-1 rounded-lg border border-slate-200/80 tracking-wide shadow-xs">
                      #{ord.orderId}
                    </span>
                    <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full border shadow-xs ${badge.bg}`}>
                      {badge.text}
                    </span>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-amount font-extrabold text-slate-900 text-lg sm:text-xl">
                      ₹{ord.totalAmount}
                    </span>
                  </div>
                </div>
                
                {/* Polished Interactive Items Capsule & Creation Timestamp */}
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setItemsModalOrder(ord);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-50 hover:bg-slate-100 active:bg-slate-200 border border-slate-200/90 text-xs font-bold text-slate-800 transition-all active:scale-95 shadow-2xs group cursor-pointer"
                    title="View ordered items popup"
                  >
                    <Package className="w-3.5 h-3.5 text-slate-500 group-hover:text-slate-900 transition-colors" />
                    <span>{ord.items?.length || 0} {ord.items?.length === 1 ? 'item' : 'items'}</span>
                  </button>

                  <div className="text-[11px] text-slate-400 font-medium flex items-center gap-1.5">
                     <Clock className="w-3 h-3" />
                     <span className="font-mono">{ord.createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}</span>
                     <span>•</span>
                     <span>{ord.createdAt.toLocaleDateString()}</span>
                  </div>
                </div>

                {/* Cancellation & Reorder Action Bar */}
                <div className="pt-2 border-t border-slate-100/80 flex flex-col gap-2">
                  {/* Status Banner when Cancellation is Requested */}
                  {ord.cancellationStatus === 'requested' && ord.status !== 'rejected' && (
                    <div className="w-full bg-amber-50 border border-amber-200/90 rounded-2xl p-2.5 px-3 flex items-center justify-between gap-2 animate-in fade-in duration-200">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse shrink-0" />
                        <span className="text-xs font-bold text-amber-950 truncate">
                          Cancellation Requested • Waiting for restaurant confirmation
                        </span>
                      </div>
                      <span className="text-[10px] font-bold text-amber-800 bg-amber-100/80 px-2.5 py-0.5 rounded-full border border-amber-200 shrink-0">
                        In Review
                      </span>
                    </div>
                  )}

                  {/* Status Banner when Cancellation was Declined by Restaurant */}
                  {ord.cancellationStatus === 'rejected' && ord.status !== 'rejected' && (
                    <div className="w-full bg-slate-50 border border-slate-200/80 rounded-2xl p-2.5 px-3 flex items-center gap-2 text-xs text-slate-600 animate-in fade-in duration-200">
                      <Info className="w-4 h-4 text-slate-500 shrink-0" />
                      <span>Cancellation request was declined by restaurant — your order is being prepared!</span>
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2 w-full flex-wrap">
                    {/* Beautiful Capsule Style Cancel Button - ONLY when order placed (pending) or confirmed (accepted) and NOT sent to kitchen (preparing+) */}
                    {(ord.status === 'pending' || ord.status === 'accepted') &&
                      ord.cancellationStatus !== 'requested' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            triggerHaptic('light');
                            setOrderToCancel(ord);
                          }}
                          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-rose-50 hover:bg-rose-100/90 text-rose-700 active:scale-95 border border-rose-200/90 rounded-full text-xs font-bold transition-all shadow-2xs cursor-pointer flex-1 sm:flex-none"
                          id={`cancel-order-btn-${ord.orderId}`}
                        >
                          <Ban className="w-3.5 h-3.5 text-rose-600" />
                          <span>Cancel Order</span>
                        </button>
                      )}

                    {/* Reorder Button */}
                    {onReorder && ord.items?.length > 0 && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onReorder(ord.items);
                        }}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-full text-xs font-bold transition-all shadow-2xs active:scale-95 cursor-pointer flex-1 sm:flex-none"
                      >
                        <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
                        <span>Reorder Items</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Order Tracking Timeline (Clean, unified spacing, scaled 25%) */}
              <div className="border-t border-slate-100 bg-white">
                  
                  {/* Partial Parcel Delivery Notice */}
                  {hasPartialUnticked && (
                    <div className="mx-5 sm:mx-6 mt-4 p-3 bg-amber-50 border border-amber-200/90 rounded-2xl flex items-start gap-2.5 text-xs text-amber-950">
                      <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
                      <div>
                        <span className="font-bold block">Parcel Dispatch Notice</span>
                        <span className="text-[11px] text-amber-900 leading-relaxed">
                          Your rider is on the way with verified parcel items. Unticked items are pending and will follow. Tap "View Items" to check item-level delivery status.
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Stepper Timeline */}
                  <div className="p-5 sm:p-6 bg-white">
                    {isCancelled ? (
                      <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-red-800 flex items-center gap-3.5">
                        <div className="w-11 h-11 rounded-full bg-red-100 flex items-center justify-center shrink-0">
                          <XCircle className="w-5 h-5 text-red-600" />
                        </div>
                        <div>
                          <p className="font-bold text-sm sm:text-base text-red-900">Order Cancelled</p>
                          <p className="text-xs sm:text-sm text-red-700 mt-0.5 font-medium">This order could not be fulfilled.</p>
                        </div>
                      </div>
                    ) : (
                      <div className="relative">
                        <div className="absolute left-[23px] sm:left-[27px] top-5 bottom-6 w-0.5 bg-slate-200 rounded-full" />
                        <div className="space-y-5 sm:space-y-6 relative">
                          {orderSteps.map((step, index) => {
                            const isCompleted = currentStepIndex >= index;
                            // When delivered, all steps are completed (green). Active pulse is only for in-progress orders.
                            const isCurrent = !isDelivered && currentStepIndex === index;
                            const Icon = step.icon;
                            const stepTime = getStepTime(ord, step.key, index, currentStepIndex);

                            return (
                              <React.Fragment key={step.key}>
                                <div className="flex items-center gap-4 sm:gap-5 relative group">
                                  <div className="relative flex-shrink-0 z-10 flex items-center justify-center">
                                    <div className={`w-12 h-12 sm:w-14 sm:h-14 rounded-2xl flex items-center justify-center transition-all duration-300 ${
                                      isCurrent 
                                        ? 'bg-slate-900 text-white shadow-md ring-3 ring-slate-900/10 scale-105' 
                                        : isCompleted 
                                        ? 'bg-emerald-500 text-white shadow-2xs' 
                                        : 'bg-white text-slate-400 border-2 border-slate-200'
                                    }`}>
                                      <Icon className="w-5.5 h-5.5 sm:w-6 sm:h-6" />
                                    </div>
                                    {isCurrent && (
                                      <div className="absolute inset-0 rounded-2xl border-2 border-slate-900 animate-ping opacity-20" />
                                    )}
                                  </div>
                                  <div className={`flex-1 min-w-0 ${isCurrent ? 'opacity-100' : isCompleted ? 'opacity-90' : 'opacity-40'}`}>
                                    <div className="flex items-center justify-between gap-2">
                                      <h4 className={`text-sm sm:text-base font-bold ${isCurrent ? 'text-slate-900 font-extrabold' : isCompleted ? 'text-slate-800' : 'text-slate-500'}`}>
                                        {step.label}
                                      </h4>
                                      {/* Monospace Timestamp pill next to progress */}
                                      {stepTime && (
                                        <span className="text-[11px] sm:text-xs font-mono font-medium text-slate-500 shrink-0 bg-slate-50 px-2.5 py-1 rounded-lg border border-slate-200/80 shadow-2xs">
                                          {stepTime}
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-xs sm:text-sm text-slate-500 font-medium truncate mt-0.5">
                                      {step.sublabel}
                                    </p>
                                  </div>
                                </div>

                                {/* Direct Rider Info & Call Option (between On the Way & Delivered) */}
                                {step.key === 'out_for_delivery' && ord.status === 'out_for_delivery' && (
                                  <div className="ml-16 sm:ml-18 -mt-1 mb-2 flex items-center justify-between gap-3 bg-emerald-50/70 border border-emerald-200/80 rounded-2xl p-3 px-3.5">
                                    <div className="min-w-0">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="font-extrabold text-xs sm:text-sm text-slate-900 truncate">
                                          {ord.assignedAgentName || 'Delivery Partner'}
                                        </span>
                                        {ord.assignedAgentVehicleNumber && (
                                          <span className="text-[10px] font-mono font-bold text-slate-600 bg-white px-2 py-0.5 rounded-md border border-slate-200">
                                            {ord.assignedAgentVehicleNumber}
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[11px] sm:text-xs text-emerald-700 font-medium flex items-center gap-1 mt-0.5">
                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                                        <span>Rider is on the way 🛵</span>
                                      </p>
                                    </div>

                                    {ord.assignedAgentPhone && (
                                      <a
                                        href={`tel:${ord.assignedAgentPhone}`}
                                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold text-xs shadow-2xs transition-all shrink-0"
                                      >
                                        <Phone className="w-3.5 h-3.5 fill-current" />
                                        <span>Call</span>
                                      </a>
                                    )}
                                  </div>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
            </div>
          );
        })}
      </div>

      {/* Order Items Detail Popup Modal */}
      {itemsModalOrder && (
        <div 
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 animate-fadeIn"
          onClick={() => setItemsModalOrder(null)}
        >
          <div 
            className="relative bg-white rounded-3xl max-w-md w-full overflow-hidden shadow-2xl border border-slate-200/80 z-10 flex flex-col my-auto max-h-[90vh] sm:max-h-[85vh] transform transition-all animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-slate-50/70">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-slate-900 text-white flex items-center justify-center shadow-xs">
                  <ShoppingBag className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-heading font-extrabold text-base text-slate-900 leading-tight">
                    Order Items
                  </h3>
                  <span className="font-mono text-[11px] font-bold text-slate-500">
                    #{itemsModalOrder.orderId} • {itemsModalOrder.items?.length || 0} {itemsModalOrder.items?.length === 1 ? 'item' : 'items'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setItemsModalOrder(null)}
                className="w-8 h-8 rounded-full bg-white hover:bg-slate-100 border border-slate-200/80 flex items-center justify-center text-slate-400 hover:text-slate-700 transition-colors shadow-2xs cursor-pointer"
                aria-label="Close"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body: Scrollable Itemized List & Pricing Breakdown */}
            <div className="overflow-y-auto p-4 sm:p-5 space-y-4">
              {/* Dishes list */}
              <div className="space-y-3">
                {itemsModalOrder.items?.map((item, idx) => (
                  <div key={`${item.productId}-${idx}`} className="flex items-center justify-between gap-3 py-1">
                    <div className="flex items-center gap-3 min-w-0">
                      {item.imageUrl ? (
                        <img
                          src={item.imageUrl}
                          alt={item.name}
                          className="w-16 h-12 aspect-[4/3] rounded-xl object-contain sm:object-contain border border-slate-200/80 shrink-0 bg-white shadow-2xs p-0.5"
                          loading="lazy"
                        />
                      ) : (
                        <div className="w-16 h-12 aspect-[4/3] rounded-xl bg-slate-100 border border-slate-200/80 flex items-center justify-center shrink-0 text-slate-400 shadow-2xs">
                          <Package className="w-5 h-5" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <h4 className="font-heading font-bold text-sm text-slate-900 truncate">
                          {item.name}
                        </h4>
                        <div className="flex items-center gap-2 mt-1 text-xs text-slate-500 flex-wrap">
                          {item.selectedSize && (
                            <span className="bg-slate-100 text-slate-700 font-medium px-2 py-0.5 rounded-md text-[11px] border border-slate-200">
                              {item.selectedSize}
                            </span>
                          )}
                          <span className="font-semibold text-slate-700 bg-slate-50 px-2 py-0.5 rounded-md border border-slate-200/60">
                            Qty: {item.quantity}
                          </span>
                        </div>

                        {itemsModalOrder.status === 'out_for_delivery' && (
                          <div className="mt-1.5">
                            {isItemDispatched(itemsModalOrder, item, idx) ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">
                                ✓ Out for Delivery (In Parcel)
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                                ⏳ Pending / Unticked
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    
                    <div className="text-right shrink-0">
                      <span className="font-mono font-extrabold text-sm text-slate-900">
                        ₹{item.price * item.quantity}
                      </span>
                      {item.quantity > 1 && (
                        <p className="text-[10px] text-slate-400 font-mono">
                          ₹{item.price} each
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Bill summary breakdown */}
              <div className="border-t border-slate-100 pt-3.5 space-y-2 bg-slate-50/70 p-3.5 rounded-2xl border border-slate-200/60 text-xs">
                <div className="flex items-center justify-between text-slate-600">
                  <span>Items Subtotal</span>
                  <span className="font-mono font-bold text-slate-800">
                    ₹{itemsModalOrder.subtotal || itemsModalOrder.totalAmount}
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-600">
                  <span>Delivery Fee</span>
                  <span className="font-mono font-bold text-emerald-600">
                    {itemsModalOrder.deliveryFee ? `₹${itemsModalOrder.deliveryFee}` : 'FREE'}
                  </span>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-slate-200/60 text-sm font-extrabold text-slate-900">
                  <span>Total Payable Amount</span>
                  <span className="font-mono text-base text-slate-900">₹{itemsModalOrder.totalAmount}</span>
                </div>
              </div>

              {/* Delivery Details */}
              {(itemsModalOrder.address || itemsModalOrder.notes) && (
                <div className="space-y-2 text-xs">
                  {itemsModalOrder.address && (
                    <div className="flex items-start gap-2.5 text-slate-600 bg-slate-50 p-3 rounded-2xl border border-slate-100">
                      <MapPin className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
                      <div>
                        <span className="font-bold text-slate-800 block text-[11px]">Delivery Address</span>
                        <span className="leading-relaxed text-slate-600">{itemsModalOrder.address}</span>
                      </div>
                    </div>
                  )}
                  {itemsModalOrder.notes && (
                    <div className="flex items-start gap-2.5 text-slate-600 bg-amber-50/60 p-3 rounded-2xl border border-amber-200/50">
                      <FileText className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
                      <div>
                        <span className="font-bold text-amber-900 block text-[11px]">Cooking / Delivery Instructions</span>
                        <span className="text-amber-800 leading-relaxed">{itemsModalOrder.notes}</span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-slate-100 bg-slate-50/50 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setItemsModalOrder(null)}
                className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 active:scale-[0.98] text-white font-bold text-xs rounded-xl shadow-xs transition-all text-center cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cancellation Confirmation Modal */}
      {orderToCancel && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 animate-fadeIn"
          onClick={() => setOrderToCancel(null)}
        >
          <div
            className="relative bg-white rounded-3xl max-w-sm w-full overflow-hidden shadow-2xl border border-slate-200/80 z-10 p-5 sm:p-6 text-center space-y-4 animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto shadow-2xs border border-rose-100">
              <AlertTriangle className="w-6 h-6" />
            </div>

            <div>
              <h3 className="font-heading font-extrabold text-lg text-slate-900">
                Cancel Order #{orderToCancel.orderId}?
              </h3>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Are you sure you want to cancel this order? The restaurant will review and confirm your cancellation request.
              </p>
            </div>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setOrderToCancel(null)}
                disabled={isCancelling}
                className="flex-1 py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-full transition-all cursor-pointer"
              >
                No, Keep Order
              </button>
              <button
                type="button"
                onClick={handleConfirmCancelRequest}
                disabled={isCancelling}
                className="flex-1 py-2.5 px-4 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white font-bold text-xs rounded-full shadow-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isCancelling ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Sending...</span>
                  </>
                ) : (
                  <>
                    <Ban className="w-3.5 h-3.5" />
                    <span>Yes, Cancel</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

