import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  ShoppingBag,
  CheckCircle2,
  XCircle,
  ChefHat,
  Bike,
  PackageCheck,
  Phone,
  MapPin,
  Volume2,
  VolumeX,
  LogOut,
  Search,
  Bell,
  TrendingUp,
  Store,
  ChevronDown,
  ArrowLeft,
  X,
  Trash2,
  Check,
  Loader2,
  Sliders,
  AlertTriangle,
  Archive,
  Boxes,
  ArrowUpRight
} from 'lucide-react';
import {
  doc,
  updateDoc,
  deleteDoc,
  writeBatch,
  serverTimestamp
} from 'firebase/firestore';
import { db } from '../../firebase/config';
import { subscribeToSharedOrders } from '../../services/orderListenerService';
import { useAuth } from '../../context/AuthContext';
import { Order, OrderStatus, Product, DeliveryAgent, KitchenStaff, PreparingStaff, RestaurantSettings } from '../../types';
import { ProductManagement } from './ProductManagement';
import { PaymentSettings } from './PaymentSettings';
import { DatabaseStatusIndicator } from './DatabaseStatusIndicator';
import { InventoryManagementView } from './InventoryManagementView';
import { HeroManagementView } from './HeroManagementView';
import { UserPresetsTab } from './UserPresetsTab';
import { CustomerProfileView } from '../CustomerProfileView';
import {
  CustomerProfileData,
  getCachedRegisteredUsers,
  deriveRoleStaffFromRegisteredUsers,
  purgeLegacyStaffAccountsOnce,
  creditCoinsOnOrderDelivered,
  refundCoinsOnOrderRejected,
} from '../customerUserHelper';
import { deductStockForAcceptedOrder, isItemLowStock } from '../../services/inventoryService';
import { syncCatalogFromNetwork } from '../../services/productService';
import { OrderHistoryView } from './OrderHistoryView';
import {
  ARCHIVE_STORAGE_KEYS,
  performDailyOrderRollover,
  partitionDailyOrdersPure,
  getDeletedOrderIds,
  getArchivedOrders,
  deleteArchivedOrder,
  clearAllArchivedOrders,
  archiveSingleOrder,
  recordDeliveredOrderInArchive,
  syncArchivedOrdersFromServer,
  getTodayDateString,
  isOrderFromToday,
  removeCustomerOwnOrder,
  markOrderPermanentlyDeleted,
  clearAllTrackingHistory
} from '../../services/orderArchiveService';
import { KitchenDisplayPage } from '../kitchen/KitchenDisplayPage';
import { PreparingDisplayPage } from '../preparing/PreparingDisplayPage';
import { DeliveryAgentPortal } from '../delivery/DeliveryAgentPortal';
import { SoundSettingsModal } from './SoundSettingsModal';
import { useOrderSoundAlert } from '../../hooks/useOrderSoundAlert';
import {
  subscribeToRestaurantSettings,
  getLocalRestaurantSettings,
} from '../../services/staffService';
import {
  getOrderCategoryClassification,
  isFoodItem,
  isNonFoodItem
} from '../../utils/orderCategoryHelper';
import { sendOrderStatusEmail } from '../../services/customerEmailService';
import {
  playOrderAlertChime,
  sendNativeNotification,
  registerPushSubscription,
  triggerServerTestPush,
} from '../../utils/sound';
import { getStaffAuthHeaders } from '../../utils/securityClient';
import {
  saveActiveAdminTab,
  getSavedActiveAdminTab,
  restoreScrollPosition
} from '../../utils/scrollStateStorage';
import { triggerHaptic } from '../../utils/haptics';

interface AdminDashboardProps {
  products: Product[];
  onBackToStore: () => void;
  onLogout?: () => void;
  onUpdateProducts?: (products: Product[]) => void;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  products,
  onBackToStore,
  onLogout,
  onUpdateProducts
}) => {
  const { user, signOut } = useAuth();
  const [activeTab, setActiveTabState] = useState<
    'orders' | 'products' | 'hero' | 'settings' | 'stats' | 'usage' | 'user'
  >(() => {
    const saved = getSavedActiveAdminTab<string>('orders');
    if (
      saved === 'staff' ||
      saved === 'kitchen_staff' ||
      saved === 'preparing_staff' ||
      saved === 'delivery_agents'
    ) {
      return 'user';
    }
    if (saved === 'usage') return 'orders';
    return (saved as any) || 'orders';
  });

  const handleTabChange = (
    newTab: 'orders' | 'products' | 'hero' | 'staff' | 'delivery_agents' | 'kitchen_staff' | 'preparing_staff' | 'settings' | 'stats' | 'usage' | 'user'
  ) => {
    let targetTab: 'orders' | 'products' | 'hero' | 'settings' | 'stats' | 'usage' | 'user' =
      newTab === 'staff' ||
      newTab === 'kitchen_staff' ||
      newTab === 'preparing_staff' ||
      newTab === 'delivery_agents'
        ? 'user'
        : newTab === 'usage'
        ? 'orders'
        : newTab;

    if (targetTab === activeTab) return;
    try {
      triggerHaptic('selection');
    } catch {}
    setActiveTabState(targetTab);
    saveActiveAdminTab(targetTab);
    if (window.scrollY > 200) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  };

  const setActiveTab = handleTabChange;

  // Restore scroll position on initial load of AdminDashboard
  useEffect(() => {
    restoreScrollPosition(`admin_${activeTab}`, 1);
  }, []);

  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersSubTab, setOrdersSubTab] = useState<'today' | 'history'>('today');
  const [archivedOrders, setArchivedOrders] = useState<Order[]>(() => getArchivedOrders());
  const purgedPastOrderIdsRef = useRef<Set<string>>(new Set());

  // Live Inventory & Catalog Reactive State
  const mergeAdminRecentSaved = useCallback((list: Product[]): Product[] => {
    try {
      const raw = localStorage.getItem('swadeep_recent_saved_products_v1');
      if (!raw) return list;
      const recent = JSON.parse(raw);
      if (!Array.isArray(recent) || recent.length === 0) return list;
      let deletedIds = new Set<string>();
      try {
        const delRaw = localStorage.getItem('swadeep_deleted_product_ids');
        if (delRaw) deletedIds = new Set(JSON.parse(delRaw));
      } catch {}
      const validRecent = recent.filter((p: any) => p && p.id && !deletedIds.has(String(p.id)));
      if (validRecent.length === 0) return list;
      const merged = [...list];
      for (let i = validRecent.length - 1; i >= 0; i--) {
        const saved = validRecent[i];
        const idx = merged.findIndex((p) => String(p.id) === String(saved.id));
        if (idx === -1) {
          merged.unshift(saved);
          // Self-heal server catalog in background if missing
          fetch('/api/products', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(saved),
          }).catch(() => {});
        } else {
          merged[idx] = {
            ...saved,
            ...merged[idx],
            imageUrl: merged[idx].imageUrl || saved.imageUrl,
            images: (merged[idx].images && merged[idx].images!.length > 0) ? merged[idx].images : saved.images,
          };
        }
      }
      return merged;
    } catch {
      return list;
    }
  }, []);

  const [liveProducts, setLiveProducts] = useState<Product[]>(() => mergeAdminRecentSaved(products));
  const [analyticsSubView, setAnalyticsSubView] = useState<'stock' | 'revenue'>('stock');

  useEffect(() => {
    setLiveProducts((prev) => {
      const merged = mergeAdminRecentSaved(products);
      // Preserve full images from prev if any item in merged had its base64 stripped
      const prevMap = new Map(prev.map((p) => [String(p.id), p]));
      return merged.map((p) => {
        const old = prevMap.get(String(p.id));
        if (old && !p.imageUrl && old.imageUrl) {
          return { ...p, imageUrl: old.imageUrl, images: (p.images && p.images.length > 0) ? p.images : old.images };
        }
        return p;
      });
    });
  }, [products, mergeAdminRecentSaved]);

  useEffect(() => {
    const handleProductsUpdate = (e: any) => {
      if (e.detail && Array.isArray(e.detail)) {
        setLiveProducts((prev) => {
          const merged = mergeAdminRecentSaved(e.detail);
          const prevMap = new Map(prev.map((p) => [String(p.id), p]));
          return merged.map((p) => {
            const old = prevMap.get(String(p.id));
            if (old && !p.imageUrl && old.imageUrl) {
              return { ...p, imageUrl: old.imageUrl, images: (p.images && p.images.length > 0) ? p.images : old.images };
            }
            return p;
          });
        });
      }
    };
    window.addEventListener('swadeep_products_updated', handleProductsUpdate);
    return () => window.removeEventListener('swadeep_products_updated', handleProductsUpdate);
  }, [mergeAdminRecentSaved]);

  const lowStockCount = useMemo(() => {
    return liveProducts.filter((p) => isItemLowStock(p)).length;
  }, [liveProducts]);

  // Listen to background history updates and sync server archive once on mount
  useEffect(() => {
    syncArchivedOrdersFromServer().then((merged) => {
      setArchivedOrders(merged);
    });
    const handleHistoryUpdate = (e: any) => {
      if (e.detail && Array.isArray(e.detail)) {
        setArchivedOrders(e.detail);
      } else {
        setArchivedOrders(getArchivedOrders());
      }
    };
    window.addEventListener('gidhaur_order_history_updated', handleHistoryUpdate);
    return () => window.removeEventListener('gidhaur_order_history_updated', handleHistoryUpdate);
  }, []);

  // Daily Order Rollover Rule:
  // As soon as date changes, all orders from previous days (pending, accepted, preparing, out_for_delivery, delivered, rejected)
  // are automatically cleared from today's live queue and moved into the Order History Archive.
  const [currentDateStr, setCurrentDateStr] = useState(() => getTodayDateString());

  // Check every 15 seconds and on tab wake if calendar date rolled over (midnight auto-reset)
  useEffect(() => {
    const checkRollover = () => {
      const today = getTodayDateString();
      if (today !== currentDateStr) {
        setCurrentDateStr(today);
      }
    };
    const timer = setInterval(checkRollover, 15000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkRollover();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [currentDateStr]);

  // Pure render-safe computation of todayOrders (zero synchronous localStorage writes during render)
  const todayOrders = useMemo(() => {
    const { todayOrders: activeToday } = partitionDailyOrdersPure(
      orders,
      currentDateStr,
      getDeletedOrderIds()
    );
    return activeToday;
  }, [orders, currentDateStr]);

  // Side-effect effect: persist rolled-over past-day orders & delivered orders to Archive,
  // and remove previous-day orders from active Firestore queue so they only live in Archive
  useEffect(() => {
    const { archivedOrders: updatedArchive, pastOrderIdsToPurge } = performDailyOrderRollover(orders);
    setArchivedOrders((prev) => {
      if (
        prev.length === updatedArchive.length &&
        (prev[0]?.id === updatedArchive[0]?.id || prev[0]?.orderId === updatedArchive[0]?.orderId) &&
        prev[0]?.status === updatedArchive[0]?.status
      ) {
        return prev;
      }
      return updatedArchive;
    });

    if (pastOrderIdsToPurge.length > 0) {
      const unpurgedIds = pastOrderIdsToPurge.filter(
        (id) => id && !purgedPastOrderIdsRef.current.has(id)
      );
      if (unpurgedIds.length > 0) {
        unpurgedIds.forEach((id) => purgedPastOrderIdsRef.current.add(id));
        unpurgedIds.forEach((docId) => {
          deleteDoc(doc(db, 'orders', docId)).catch(() => {});
          try {
            fetch(`/api/orders/${docId}`, { method: 'DELETE' }).catch(() => {});
          } catch {}
        });
      }
    }
  }, [orders, currentDateStr]);

  const initialDerivedStaff = useMemo(
    () => deriveRoleStaffFromRegisteredUsers(getCachedRegisteredUsers()),
    []
  );
  const [deliveryAgents, setDeliveryAgents] = useState<DeliveryAgent[]>(initialDerivedStaff.deliveryAgents);
  const [kitchenStaff, setKitchenStaff] = useState<KitchenStaff[]>(initialDerivedStaff.kitchenStaff);
  const [preparingStaff, setPreparingStaff] = useState<PreparingStaff[]>(initialDerivedStaff.preparingStaff);
  const [settings, setSettings] = useState<RestaurantSettings>(getLocalRestaurantSettings());

  // Direct Live Screen Preview Mode for Admin
  const [previewAgent, setPreviewAgent] = useState<DeliveryAgent | null>(null);
  const [previewChef, setPreviewChef] = useState<KitchenStaff | null>(null);
  const [previewPreparingStaff, setPreviewPreparingStaff] = useState<PreparingStaff | null>(null);
  const [previewCustomerUser, setPreviewCustomerUser] = useState<CustomerProfileData | null>(null);
  const [isScreenSwitcherOpen, setIsScreenSwitcherOpen] = useState(false);

  const [isLoadingOrders, setIsLoadingOrders] = useState(true);
  const [selectedStatusFilter, setSelectedStatusFilter] = useState<string>('all');
  const [orderSearchQuery, setOrderSearchQuery] = useState('');

  // Audio Alerts hook - Handles repeating chime for today's active pending orders
  const soundAlert = useOrderSoundAlert(todayOrders);

  const [notificationTestToast, setNotificationTestToast] = useState<{ message: string; type: 'success' | 'warn' } | null>(null);

  const handleTestNotificationClick = async () => {
    triggerHaptic('medium');
    let perm = soundAlert.permissionStatus;
    if (perm !== 'granted') {
      perm = await soundAlert.handleRequestPermission();
    } else {
      registerPushSubscription('admin', {
        email: user?.email || '',
        isAdminDevice: true,
      }).catch(() => {});
    }

    if (perm === 'granted') {
      try {
        await sendNativeNotification(
          '🔔 Test Order Alert - Gidhaur Bakery',
          'Phone notification & alert sound working! Lock your phone now for 4s lock-screen test.',
          {
            tag: 'admin-test-order-alert',
            vibrate: [500, 250, 500, 250, 500],
          }
        );
      } catch (err) {
        console.warn('Failed to send test notification:', err);
      }
      triggerServerTestPush('admin', 4).catch(() => {});
      playOrderAlertChime();
      setNotificationTestToast({
        message: '✓ Test Notification sent! Lock your phone now—lock screen alert arriving in 4s.',
        type: 'success',
      });
    } else if (perm === 'denied') {
      setNotificationTestToast({
        message: '⚠️ Notification blocked. Please allow notifications in phone/browser site settings.',
        type: 'warn',
      });
    } else {
      setNotificationTestToast({
        message: 'ℹ️ Notification permission required to ring your phone on new orders.',
        type: 'warn',
      });
    }

    setTimeout(() => {
      setNotificationTestToast(null);
    }, 4500);
  };

  const [dispatchingOrder, setDispatchingOrder] = useState<Order | null>(null);
  const [adminCheckedItems, setAdminCheckedItems] = useState<Record<string, boolean>>({});
  const [adminSelectedRiderId, setAdminSelectedRiderId] = useState<string>('');

  const handleOpenAdminDispatch = (order: Order) => {
    setDispatchingOrder(order);
    const active = deliveryAgents.filter((a) => a.status === 'active');
    setAdminSelectedRiderId(active.length > 0 ? active[0].id : (deliveryAgents[0]?.id || ''));

    const initialChecked: Record<string, boolean> = {};
    const items = order.items || [];

    const hasAnyStationProgress =
      order.kitchenReady ||
      order.preparingReady ||
      (Array.isArray(order.kitchenTickedItems) && order.kitchenTickedItems.length > 0) ||
      (Array.isArray(order.preparingTickedItems) && order.preparingTickedItems.length > 0);

    items.forEach((item, idx) => {
      const isKitchen = isFoodItem(item);
      const isPrep = isNonFoodItem(item);
      const itemName = String(item.name || (item as any).product?.name || '').toLowerCase().trim();

      if (hasAnyStationProgress) {
        if (isKitchen) {
          if (order.kitchenReady) {
            initialChecked[`${order.id}-${idx}`] = true;
          } else if (Array.isArray(order.kitchenTickedItems)) {
            initialChecked[`${order.id}-${idx}`] = order.kitchenTickedItems.some(
              (k) => String(k).toLowerCase().trim() === itemName
            );
          } else {
            initialChecked[`${order.id}-${idx}`] = false;
          }
        } else if (isPrep) {
          if (order.preparingReady) {
            initialChecked[`${order.id}-${idx}`] = true;
          } else if (Array.isArray(order.preparingTickedItems)) {
            initialChecked[`${order.id}-${idx}`] = order.preparingTickedItems.some(
              (p) => String(p).toLowerCase().trim() === itemName
            );
          } else {
            initialChecked[`${order.id}-${idx}`] = false;
          }
        } else {
          initialChecked[`${order.id}-${idx}`] = true;
        }
      } else {
        initialChecked[`${order.id}-${idx}`] = true;
      }
    });

    setAdminCheckedItems((prev) => ({ ...prev, ...initialChecked }));
  };

  const toggleAdminItemCheck = (orderId: string, itemIdx: number) => {
    setAdminCheckedItems((prev) => ({
      ...prev,
      [`${orderId}-${itemIdx}`]: !prev[`${orderId}-${itemIdx}`]
    }));
  };

  const handleAdminTickAllItems = (orderId: string, count: number) => {
    setAdminCheckedItems((prev) => {
      const next = { ...prev };
      for (let i = 0; i < count; i++) {
        next[`${orderId}-${i}`] = true;
      }
      return next;
    });
  };

  const handleAdminUntickAllItems = (orderId: string, count: number) => {
    setAdminCheckedItems((prev) => {
      const next = { ...prev };
      for (let i = 0; i < count; i++) {
        next[`${orderId}-${i}`] = false;
      }
      return next;
    });
  };

  // Deletion and confirmation modals state
  const [deletingOrder, setDeletingOrder] = useState<Order | null>(null);
  const [isClearingAllModalOpen, setIsClearingAllModalOpen] = useState(false);
  const [isDeletingLoading, setIsDeletingLoading] = useState(false);
  const [isLogoutConfirmOpen, setIsLogoutConfirmOpen] = useState(false);

  // Stable memoized callbacks to prevent heavy child re-renders on tab switch or dropdown toggle
  const onUpdateProductsRef = useRef(onUpdateProducts);
  useEffect(() => {
    onUpdateProductsRef.current = onUpdateProducts;
  }, [onUpdateProducts]);

  const handleUpdateProductsStable = useCallback((updated: Product[]) => {
    setLiveProducts(updated);
    if (onUpdateProductsRef.current) onUpdateProductsRef.current(updated);
  }, []);

  const handleRefreshCatalogStable = useCallback(() => {
    syncCatalogFromNetwork(true)
      .then((synced) => {
        if (Array.isArray(synced) && synced.length > 0) {
          const merged = mergeAdminRecentSaved(synced);
          setLiveProducts(merged);
          if (onUpdateProductsRef.current) onUpdateProductsRef.current(merged);
        }
      })
      .catch(() => {
        try {
          window.dispatchEvent(new CustomEvent('swadeep_products_updated', { detail: liveProducts }));
        } catch {}
      });
  }, [liveProducts, mergeAdminRecentSaved]);

  const handleSettingsUpdateStable = useCallback((newSettings: any) => {
    setSettings(newSettings);
  }, []);

  const handlePreviewUserScreenStable = useCallback((u: CustomerProfileData) => {
    const role = u.role || 'user';
    if (role === 'rider') {
      setPreviewAgent({
        id: u.uid,
        name: u.NAME || 'Delivery Rider',
        phone: u.PHONE || '',
        email: u.EMAIL || '',
        vehicleType: u.vehicleType || 'Electric Scooter',
        vehicleNumber: u.vehicleNumber || '',
        status: 'active',
        activeOrdersCount: 0,
        profilePhoto: u.profilePhoto,
        bannerPhoto: u.bannerPhoto,
      });
    } else if (role === 'kitchen') {
      setPreviewChef({
        id: u.uid,
        name: u.NAME || 'Kitchen Chef',
        phone: u.PHONE || '',
        email: u.EMAIL || '',
        role: 'Kitchen Chef',
        status: 'active',
        profilePhoto: u.profilePhoto,
        bannerPhoto: u.bannerPhoto,
      });
    } else if (role === 'prep') {
      setPreviewPreparingStaff({
        id: u.uid,
        name: u.NAME || 'Prep Staff',
        phone: u.PHONE || '',
        email: u.EMAIL || '',
        role: 'Order Prep',
        status: 'active',
        profilePhoto: u.profilePhoto,
        bannerPhoto: u.bannerPhoto,
      });
    } else {
      setPreviewCustomerUser(u);
    }
  }, []);


  const handleDeleteArchivedOrder = async (orderId: string) => {
    const match =
      orders.find((o) => (o.orderId || o.id) === orderId || o.id === orderId) ||
      archivedOrders.find((o) => (o.orderId || o.id) === orderId || o.id === orderId);
    const docId = match?.id || orderId;
    const displayOrderId = match?.orderId || orderId;

    deleteArchivedOrder(orderId, docId);
    if (displayOrderId !== orderId) {
      deleteArchivedOrder(displayOrderId, docId);
    }
    setArchivedOrders((prev) =>
      prev.filter((o) => o.orderId !== orderId && o.id !== orderId && o.id !== docId)
    );
    setOrders((prev) =>
      prev.filter((o) => o.orderId !== orderId && o.id !== orderId && o.id !== docId)
    );

    try {
      window.dispatchEvent(
        new CustomEvent('swadeep_order_removed', { detail: { orderId: displayOrderId, id: docId } })
      );
    } catch {}

    try {
      fetch(`/api/orders/${docId}`, { method: 'DELETE' }).catch(() => {});
      if (displayOrderId && displayOrderId !== docId) {
        fetch(`/api/orders/${displayOrderId}`, { method: 'DELETE' }).catch(() => {});
      }
    } catch {}

    try {
      await deleteDoc(doc(db, 'orders', docId));
      if (displayOrderId && displayOrderId !== docId) {
        await deleteDoc(doc(db, 'orders', displayOrderId)).catch(() => {});
      }
    } catch (e) {
      console.warn('Firestore order deletion note:', e);
    }
  };

  const handleClearAllHistory = async () => {
    const toDelete = [...archivedOrders];
    clearAllArchivedOrders();
    setArchivedOrders([]);
    setOrders((prev) => prev.filter((o) => isOrderFromToday(o)));

    try {
      fetch('/api/orders/clear-archive', { method: 'POST' }).catch(() => {});
    } catch {}

    try {
      const batch = writeBatch(db);
      toDelete.forEach((ord) => {
        const docId = ord.id || ord.orderId;
        if (docId) batch.delete(doc(db, 'orders', docId));
      });
      await batch.commit();
    } catch (e) {
      toDelete.forEach((ord) => {
        const docId = ord.id || ord.orderId;
        if (docId) deleteDoc(doc(db, 'orders', docId)).catch(() => {});
      });
    }
  };

  const handleArchiveSingleOrder = async (order: Order) => {
    archiveSingleOrder(order);
    const orderKey = order.orderId || order.id;
    setOrders((prev) => prev.filter((o) => (o.orderId || o.id) !== orderKey));
    setArchivedOrders((prev) => {
      const filtered = prev.filter((o) => (o.orderId || o.id) !== orderKey);
      return [{ ...order, archivedAt: new Date().toISOString(), isManualArchive: true }, ...filtered];
    });

    // 1. Delete from active Firestore orders collection so customer view updates in real-time
    try {
      const docId = order.id || order.orderId;
      await deleteDoc(doc(db, 'orders', docId));
      if (order.orderId && order.orderId !== order.id) {
        await deleteDoc(doc(db, 'orders', order.orderId)).catch(() => {});
      }
    } catch (e) {
      console.warn('Firestore order archive note:', e);
    }

    // 2. Delete from server backend
    try {
      const docId = order.id || order.orderId;
      fetch(`/api/orders/${docId}`, { method: 'DELETE' }).catch(() => {});
      if (order.orderId && order.orderId !== order.id) {
        fetch(`/api/orders/${order.orderId}`, { method: 'DELETE' }).catch(() => {});
      }
    } catch {}

    // 3. Purge from customer recent orders in local storage
    try {
      removeCustomerOwnOrder(order.orderId || order.id, [order.id, order.orderId]);
      window.dispatchEvent(new CustomEvent('swadeep_order_removed', { detail: { orderId: order.orderId, id: order.id } }));
    } catch {}
  };

  // Initial subscriptions: Sync role-based Riders, Kitchen & Prep staff directly from Registered Users
  useEffect(() => {
    purgeLegacyStaffAccountsOnce();

    const syncStaffFromUsers = (usersList: CustomerProfileData[]) => {
      const derived = deriveRoleStaffFromRegisteredUsers(usersList);
      setDeliveryAgents(derived.deliveryAgents);
      setKitchenStaff(derived.kitchenStaff);
      setPreparingStaff(derived.preparingStaff);
    };

    const cachedUsers = getCachedRegisteredUsers();
    if (cachedUsers.length > 0) {
      syncStaffFromUsers(cachedUsers);
    }

    const handleUsersUpdated = (e: Event) => {
      const detail = (e as CustomEvent<CustomerProfileData[]>).detail;
      if (Array.isArray(detail)) {
        syncStaffFromUsers(detail);
      } else {
        syncStaffFromUsers(getCachedRegisteredUsers());
      }
    };

    const unsubSettings = subscribeToRestaurantSettings((data) => {
      setSettings(data);
    });

    window.addEventListener('swadeep_registered_users_updated', handleUsersUpdated);

    return () => {
      unsubSettings();
      window.removeEventListener('swadeep_registered_users_updated', handleUsersUpdated);
    };
  }, []);

  // Shared Singleton Real-time listener for Orders (deduplicated, bounded, zero leak)
  useEffect(() => {
    const unsubscribe = subscribeToSharedOrders((fetchedOrders) => {
      setIsLoadingOrders(false);

      // One-time complete clean-slate wipe of legacy Firestore orders & server store
      try {
        if (localStorage.getItem(ARCHIVE_STORAGE_KEYS.FIRESTORE_CLEAN_SLATE_V2) !== 'done') {
          localStorage.setItem(ARCHIVE_STORAGE_KEYS.FIRESTORE_CLEAN_SLATE_V2, 'done');
          clearAllArchivedOrders();
          clearAllTrackingHistory();
          setArchivedOrders([]);
          setOrders([]);
          try {
            fetch('/api/orders/clear-all', { method: 'POST' }).catch(() => {});
          } catch {}
          if (fetchedOrders.length > 0) {
            const batch = writeBatch(db);
            fetchedOrders.forEach((o) => {
              const docId = o.id || o.orderId;
              if (docId) {
                markOrderPermanentlyDeleted(docId, [o.orderId, o.id]);
                batch.delete(doc(db, 'orders', docId));
              }
            });
            batch.commit().catch(() => {});
          }
          return;
        }
      } catch {}

      setOrders(fetchedOrders);
    });

    return () => unsubscribe();
  }, []);

  const handleUpdateStatus = async (
    orderId: string,
    nextStatus: OrderStatus,
    extraUpdates: Record<string, any> = {}
  ) => {
    const targetOrder = orders.find((o) => o.id === orderId || o.orderId === orderId);
    const mergedExtra: Record<string, any> = { ...extraUpdates };

    if (nextStatus === 'delivered' && targetOrder && !targetOrder.pointsCredited) {
      mergedExtra.pointsCredited = true;
    }
    if (
      nextStatus === 'rejected' &&
      targetOrder &&
      (targetOrder.pointsRedeemed || 0) > 0 &&
      !targetOrder.pointsRefunded
    ) {
      mergedExtra.pointsRefunded = true;
    }

    // 1. Immediate optimistic UI state update for instant 0ms feedback
    setOrders((prev) =>
      prev.map((o) =>
        o.id === orderId || o.orderId === orderId ? { ...o, status: nextStatus, ...mergedExtra } : o
      )
    );

    // 2. If marked as delivered, immediately record in Admin Archive for counting & revenue audit
    // while keeping it in Today's Delivered list until midnight
    if (nextStatus === 'delivered' && targetOrder) {
      const updatedArchive = recordDeliveredOrderInArchive({
        ...targetOrder,
        status: 'delivered',
        deliveredAt: new Date().toISOString(),
        ...mergedExtra,
      });
      setArchivedOrders(updatedArchive);
    }

    // Sync to backend API immediately
    try {
      fetch(`/api/orders/${orderId}`, {
        method: 'PATCH',
        headers: getStaffAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          orderId: targetOrder?.orderId || orderId,
          phone: targetOrder?.phone || '',
          customerName: targetOrder?.customerName || '',
          customerEmail: targetOrder?.customerEmail || '',
          totalAmount: targetOrder?.totalAmount || 0,
          items: targetOrder?.items || [],
          status: nextStatus,
          ...mergedExtra,
        }),
      }).catch(() => {});
    } catch {}

    try {
      // 3. Auto-Credit Loyalty Coins when order is marked Delivered (Admin-Only Security Trigger)
      if (nextStatus === 'delivered' && targetOrder && !targetOrder.pointsCredited) {
        try {
          const creditRes = await creditCoinsOnOrderDelivered({
            order: targetOrder,
            allOrders: [...orders, ...archivedOrders],
            rules: settings?.rewardRules,
          });
          if (creditRes.creditedPoints > 0) {
            mergedExtra.pointsCreditedAmount = creditRes.creditedPoints;
          }
        } catch (coinErr) {
          console.warn('Coin credit on delivery note:', coinErr);
        }
      }

      // 4. Auto-Refund Redeemed Coins if order is Rejected
      if (
        nextStatus === 'rejected' &&
        targetOrder &&
        (targetOrder.pointsRedeemed || 0) > 0 &&
        !targetOrder.pointsRefunded
      ) {
        try {
          await refundCoinsOnOrderRejected({ order: targetOrder });
        } catch (refundErr) {
          console.warn('Coin refund on rejection note:', refundErr);
        }
      }

      const orderDoc = doc(db, 'orders', orderId);
      const timestampField = 
        nextStatus === 'accepted' ? { acceptedAt: serverTimestamp() } :
        nextStatus === 'preparing' ? { kitchenSentAt: serverTimestamp() } :
        nextStatus === 'out_for_delivery' ? { dispatchedAt: serverTimestamp() } :
        nextStatus === 'delivered' ? { deliveredAt: serverTimestamp() } : {};

      await updateDoc(orderDoc, {
        status: nextStatus,
        updatedAt: serverTimestamp(),
        [`statusTimestamps.${nextStatus}`]: serverTimestamp(),
        ...timestampField,
        ...mergedExtra
      });

      // Auto Stock Deduction when order is accepted
      if (nextStatus === 'accepted' && targetOrder) {
        deductStockForAcceptedOrder(targetOrder);
      }

      // Send branded order status update email to customer based on admin notification toggles
      if (targetOrder?.customerEmail) {
        const toggles = settings?.emailEventToggles || {};
        let shouldSend = false;

        if (nextStatus === 'accepted' && toggles.notifyOrderConfirmed !== false) shouldSend = true;
        else if (nextStatus === 'preparing' && toggles.notifyKitchenSent === true) shouldSend = true;
        else if (nextStatus === 'out_for_delivery' && toggles.notifyOutForDelivery !== false) shouldSend = true;
        else if (nextStatus === 'delivered' && toggles.notifyDelivered !== false) shouldSend = true;
        else if (nextStatus === 'rejected' && toggles.notifyCancellationAccepted !== false) shouldSend = true;

        if (shouldSend) {
          sendOrderStatusEmail(
            { ...targetOrder, status: nextStatus, ...mergedExtra },
            nextStatus,
            settings
          ).catch(() => {});
        }
      }
    } catch (err: any) {
      console.warn('Failed to update order status in Firestore (updated locally):', err?.message || err);
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId || o.orderId === orderId ? { ...o, status: nextStatus, ...mergedExtra } : o
        )
      );
    }
  };

  const handleAcceptCancellation = async (orderId: string) => {
    try {
      const targetOrder = orders.find((o) => o.id === orderId || o.orderId === orderId);
      const shouldRefundCoins =
        targetOrder && (targetOrder.pointsRedeemed || 0) > 0 && !targetOrder.pointsRefunded;

      fetch(`/api/orders/${orderId}`, {
        method: 'PATCH',
        headers: getStaffAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          orderId: targetOrder?.orderId || orderId,
          phone: targetOrder?.phone || '',
          customerName: targetOrder?.customerName || '',
          status: 'rejected',
          cancellationStatus: 'accepted',
          cancellationResolvedAt: new Date().toISOString(),
          rejectedAt: new Date().toISOString(),
          ...(shouldRefundCoins ? { pointsRefunded: true } : {}),
        }),
      }).catch(() => {});

      if (shouldRefundCoins && targetOrder) {
        await refundCoinsOnOrderRejected({ order: targetOrder }).catch(() => {});
      }

      const orderDoc = doc(db, 'orders', orderId);
      await updateDoc(orderDoc, {
        status: 'rejected',
        cancellationStatus: 'accepted',
        cancellationResolvedAt: serverTimestamp(),
        rejectedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        'statusTimestamps.rejected': serverTimestamp(),
        ...(shouldRefundCoins ? { pointsRefunded: true } : {}),
      });

      if (targetOrder?.customerEmail && settings?.emailEventToggles?.notifyCancellationAccepted !== false) {
        sendOrderStatusEmail({ ...targetOrder, status: 'rejected' }, 'rejected', settings).catch(() => {});
      }
    } catch (err: any) {
      console.warn('Failed to accept cancellation in Firestore:', err);
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId || o.orderId === orderId
            ? { ...o, status: 'rejected', cancellationStatus: 'accepted' }
            : o
        )
      );
    }
  };

  const handleDeclineCancellation = async (orderId: string) => {
    try {
      const targetOrder = orders.find((o) => o.id === orderId || o.orderId === orderId);
      fetch(`/api/orders/${orderId}`, {
        method: 'PATCH',
        headers: getStaffAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          orderId: targetOrder?.orderId || orderId,
          phone: targetOrder?.phone || '',
          customerName: targetOrder?.customerName || '',
          cancellationStatus: 'rejected',
          cancellationResolvedAt: new Date().toISOString(),
        }),
      }).catch(() => {});

      const orderDoc = doc(db, 'orders', orderId);
      await updateDoc(orderDoc, {
        cancellationStatus: 'rejected',
        cancellationResolvedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (targetOrder?.customerEmail && settings?.emailEventToggles?.notifyCancellationDeclined !== false) {
        sendOrderStatusEmail({ ...targetOrder, status: 'cancellation_declined' as any }, 'cancellation_declined' as any, settings).catch(() => {});
      }
    } catch (err: any) {
      console.warn('Failed to decline cancellation in Firestore:', err);
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId || o.orderId === orderId
            ? { ...o, cancellationStatus: 'rejected' }
            : o
        )
      );
    }
  };

  const handleDeleteOrder = async (order: Order) => {
    const docId = order.id || order.orderId;
    const ordId = order.orderId || order.id;

    // 1. Immediately mark permanently deleted and remove from local/archive/customer state
    markOrderPermanentlyDeleted(docId, [ordId]);
    deleteArchivedOrder(docId, ordId);
    removeCustomerOwnOrder(docId, [ordId]);
    setOrders((prev) => prev.filter((o) => o.id !== order.id && o.orderId !== order.orderId));
    setArchivedOrders((prev) => prev.filter((o) => o.id !== order.id && o.orderId !== order.orderId));

    try {
      window.dispatchEvent(
        new CustomEvent('swadeep_order_removed', { detail: { orderId: ordId, id: docId } })
      );
    } catch {}

    try {
      setIsDeletingLoading(true);
      // 2. Delete from server backend (which also broadcasts orders_deleted via SSE)
      try {
        fetch(`/api/orders/${docId}`, { method: 'DELETE' }).catch(() => {});
        if (ordId && ordId !== docId) {
          fetch(`/api/orders/${ordId}`, { method: 'DELETE' }).catch(() => {});
        }
      } catch {}

      // 3. Delete from Firestore so customer's single-doc onSnapshot immediately fires !snap.exists()
      await deleteDoc(doc(db, 'orders', docId));
      if (ordId && ordId !== docId) {
        await deleteDoc(doc(db, 'orders', ordId)).catch(() => {});
      }
      setDeletingOrder(null);
    } catch (err: any) {
      console.warn('Failed to delete order in Firestore (removed locally):', err?.message || err);
      setDeletingOrder(null);
    } finally {
      setIsDeletingLoading(false);
    }
  };

  const handleClearAllOrders = async () => {
    const allToClear = [...orders, ...archivedOrders];
    allToClear.forEach((o) => {
      markOrderPermanentlyDeleted(o.id || o.orderId, [o.orderId, o.id]);
    });
    clearAllArchivedOrders();
    clearAllTrackingHistory();
    setOrders([]);
    setArchivedOrders([]);

    try {
      setIsDeletingLoading(true);
      try {
        fetch('/api/orders/clear-all', { method: 'POST' }).catch(() => {});
      } catch {}

      const batch = writeBatch(db);
      orders.forEach((o) => {
        const docId = o.id || o.orderId;
        if (docId) batch.delete(doc(db, 'orders', docId));
      });
      await batch.commit();
      setIsClearingAllModalOpen(false);
    } catch (err: any) {
      console.warn('Failed to clear orders in Firestore (clearing locally):', err?.message || err);
      setIsClearingAllModalOpen(false);
    } finally {
      setIsDeletingLoading(false);
    }
  };

  // Memoized Stats Calculations for Today's Active Live Queue (smooth 60fps UI, 0 extra reads/writes)
  const {
    pendingOrders,
    inKitchenOrders,
    outOrders,
    inProgressOrders,
    deliveredOrders,
    rejectedOrders,
    cancellationRequestedOrders,
    totalRevenue,
  } = useMemo(() => {
    const pending: Order[] = [];
    const inKitchen: Order[] = [];
    const out: Order[] = [];
    const inProgress: Order[] = [];
    const delivered: Order[] = [];
    const rejected: Order[] = [];
    const cancelReqs: Order[] = [];
    let revenue = 0;

    for (let i = 0; i < todayOrders.length; i++) {
      const o = todayOrders[i];
      if (o.status === 'pending') pending.push(o);
      else if (o.status === 'accepted' || o.status === 'preparing') {
        inKitchen.push(o);
        inProgress.push(o);
      } else if (o.status === 'out_for_delivery') {
        out.push(o);
        inProgress.push(o);
      } else if (o.status === 'delivered') {
        delivered.push(o);
        revenue += o.totalAmount || 0;
      } else if (o.status === 'rejected') {
        rejected.push(o);
      }
      if (o.cancellationStatus === 'requested' && o.status !== 'rejected') {
        cancelReqs.push(o);
      }
    }

    return {
      pendingOrders: pending,
      inKitchenOrders: inKitchen,
      outOrders: out,
      inProgressOrders: inProgress,
      deliveredOrders: delivered,
      rejectedOrders: rejected,
      cancellationRequestedOrders: cancelReqs,
      totalRevenue: revenue,
    };
  }, [todayOrders]);

  const filteredOrders = useMemo(() => {
    const q = orderSearchQuery.trim().toLowerCase();
    return todayOrders.filter((o) => {
      const matchesSearch =
        !q ||
        o.orderId?.toLowerCase().includes(q) ||
        o.customerName?.toLowerCase().includes(q) ||
        o.phone?.includes(q);

      if (!matchesSearch) return false;
      if (selectedStatusFilter === 'all') return true;
      if (selectedStatusFilter === 'cancellation_requests')
        return o.cancellationStatus === 'requested' && o.status !== 'rejected';
      if (selectedStatusFilter === 'pending') return o.status === 'pending';
      if (selectedStatusFilter === 'kitchen')
        return o.status === 'accepted' || o.status === 'preparing';
      if (selectedStatusFilter === 'out_for_delivery')
        return o.status === 'out_for_delivery';
      if (selectedStatusFilter === 'delivered') return o.status === 'delivered';
      if (selectedStatusFilter === 'rejected') return o.status === 'rejected';

      return true;
    });
  }, [todayOrders, orderSearchQuery, selectedStatusFilter]);

  const getStatusBadge = (status: OrderStatus) => {
    switch (status) {
      case 'pending':
        return (
          <span className="inline-flex items-center gap-1.5 bg-[#FF9500]/10 text-[#C96F00] border border-[#FF9500]/25 text-[11px] font-semibold px-2 py-0.5 rounded-[6px]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF9500]" />
            <span>Pending</span>
          </span>
        );
      case 'accepted':
        return (
          <span className="inline-flex items-center gap-1.5 bg-[#007AFF]/10 text-[#007AFF] border border-[#007AFF]/25 text-[11px] font-semibold px-2 py-0.5 rounded-[6px]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#007AFF]" />
            <span>Accepted</span>
          </span>
        );
      case 'preparing':
        return (
          <span className="inline-flex items-center gap-1.5 bg-[#FF9500]/10 text-[#C96F00] border border-[#FF9500]/25 text-[11px] font-semibold px-2 py-0.5 rounded-[6px]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF9500]" />
            <span>In Kitchen</span>
          </span>
        );
      case 'out_for_delivery':
        return (
          <span className="inline-flex items-center gap-1.5 bg-[#007AFF]/10 text-[#007AFF] border border-[#007AFF]/25 text-[11px] font-semibold px-2 py-0.5 rounded-[6px]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#007AFF]" />
            <span>Dispatched</span>
          </span>
        );
      case 'delivered':
        return (
          <span className="inline-flex items-center gap-1.5 bg-[#34C759]/10 text-[#248A3D] border border-[#34C759]/25 text-[11px] font-semibold px-2 py-0.5 rounded-[6px]">
            <CheckCircle2 className="w-3 h-3 text-[#248A3D]" />
            <span>Delivered</span>
          </span>
        );
      case 'rejected':
        return (
          <span className="inline-flex items-center gap-1.5 bg-[#FF3B30]/10 text-[#D70015] border border-[#FF3B30]/25 text-[11px] font-semibold px-2 py-0.5 rounded-[6px]">
            <XCircle className="w-3 h-3 text-[#D70015]" />
            <span>Cancelled</span>
          </span>
        );
    }
  };

  const adminDisplayName = user?.email ? user.email.split('@')[0] : 'Admin Staff';

  const handleLogoutAction = () => {
    if (onLogout) {
      onLogout();
    } else {
      signOut();
    }
  };

  return (
    <>
      <div className="admin-curator-console min-h-screen bg-[#F2F2F7] text-[#1D1D1F] pb-20 pt-[max(env(safe-area-inset-top,0px),0px)]">
        {/* Top Navigation Bar — Apple macOS Monterey/Sonoma Unified Toolbar (52px) */}
        <header className="bg-[#FFFFFF] backdrop-blur-none border-b border-[#E5E5EA] h-[52px] px-4 sm:px-6 sticky top-0 z-30 mb-5 flex items-center">
          <div className="max-w-7xl w-full mx-auto flex items-center justify-between gap-4">
            {/* Left & Center: macOS Native Segmented Control Layout */}
          <nav className="flex-1 min-w-0 overflow-x-auto no-scrollbar flex items-center justify-start gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('products')}
              className={`whitespace-nowrap cursor-pointer shrink-0 flex items-center tracking-[-0.01em] ${
                activeTab === 'products'
                  ? 'bg-[#E5E5EA] text-[#1D1D1F] font-bold text-[13px] px-3.5 py-1 rounded-[7px] shadow-[0_1px_1px_rgba(0,0,0,0.04)]'
                  : 'text-[#48484A] hover:text-[#1D1D1F] hover:bg-[#F2F2F7] font-semibold text-[13px] px-3.5 py-1 rounded-[7px] transition-all'
              }`}
              id="admin-tab-products"
            >
              <span>Catalog</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('orders')}
              className={`whitespace-nowrap cursor-pointer shrink-0 flex items-center gap-1.5 tracking-[-0.01em] ${
                activeTab === 'orders'
                  ? 'bg-[#E5E5EA] text-[#1D1D1F] font-bold text-[13px] px-3.5 py-1 rounded-[7px] shadow-[0_1px_1px_rgba(0,0,0,0.04)]'
                  : 'text-[#48484A] hover:text-[#1D1D1F] hover:bg-[#F2F2F7] font-semibold text-[13px] px-3.5 py-1 rounded-[7px] transition-all'
              }`}
              id="admin-tab-orders"
            >
              <span>Orders</span>
              {pendingOrders.length > 0 && (
                <span className="bg-[#007AFF] text-white text-[12px] font-semibold px-1.5 py-0.2 rounded-[6px] leading-tight tabular-nums">
                  {pendingOrders.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('stats')}
              className={`whitespace-nowrap cursor-pointer shrink-0 flex items-center gap-1.5 tracking-[-0.01em] ${
                activeTab === 'stats'
                  ? 'bg-[#E5E5EA] text-[#1D1D1F] font-bold text-[13px] px-3.5 py-1 rounded-[7px] shadow-[0_1px_1px_rgba(0,0,0,0.04)]'
                  : 'text-[#48484A] hover:text-[#1D1D1F] hover:bg-[#F2F2F7] font-semibold text-[13px] px-3.5 py-1 rounded-[7px] transition-all'
              }`}
              id="admin-tab-stats"
            >
              <span>Stock</span>
              {lowStockCount > 0 && (
                <span className="bg-[#FF9500]/10 text-[#C96F00] border border-[#FF9500]/25 text-[12px] font-semibold px-1.5 py-0.2 rounded-[6px] leading-tight tabular-nums">
                  {lowStockCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('hero')}
              className={`whitespace-nowrap cursor-pointer shrink-0 flex items-center tracking-[-0.01em] ${
                activeTab === 'hero'
                  ? 'bg-[#E5E5EA] text-[#1D1D1F] font-bold text-[13px] px-3.5 py-1 rounded-[7px] shadow-[0_1px_1px_rgba(0,0,0,0.04)]'
                  : 'text-[#48484A] hover:text-[#1D1D1F] hover:bg-[#F2F2F7] font-semibold text-[13px] px-3.5 py-1 rounded-[7px] transition-all'
              }`}
              id="admin-tab-hero"
            >
              <span>Hero</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('user')}
              className={`whitespace-nowrap cursor-pointer shrink-0 flex items-center tracking-[-0.01em] ${
                activeTab === 'user'
                  ? 'bg-[#E5E5EA] text-[#1D1D1F] font-bold text-[13px] px-3.5 py-1 rounded-[7px] shadow-[0_1px_1px_rgba(0,0,0,0.04)]'
                  : 'text-[#48484A] hover:text-[#1D1D1F] hover:bg-[#F2F2F7] font-semibold text-[13px] px-3.5 py-1 rounded-[7px] transition-all'
              }`}
              id="admin-tab-user"
            >
              <span>User</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`whitespace-nowrap cursor-pointer shrink-0 flex items-center tracking-[-0.01em] ${
                activeTab === 'settings'
                  ? 'bg-[#E5E5EA] text-[#1D1D1F] font-bold text-[13px] px-3.5 py-1 rounded-[7px] shadow-[0_1px_1px_rgba(0,0,0,0.04)]'
                  : 'text-[#48484A] hover:text-[#1D1D1F] hover:bg-[#F2F2F7] font-semibold text-[13px] px-3.5 py-1 rounded-[7px] transition-all'
              }`}
              id="admin-tab-settings"
            >
              <span>Settings</span>
            </button>
          </nav>

          {/* Right: Unified SF Toolbar Actions (Tools, Storefront, Exit) */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="relative">
              <button
                type="button"
                onClick={() => setIsScreenSwitcherOpen(!isScreenSwitcherOpen)}
                className={`flex items-center gap-1.5 cursor-pointer whitespace-nowrap rounded-[7px] p-1.5 sm:px-2.5 sm:py-1 text-[13px] tracking-[-0.01em] transition-colors ${
                  isScreenSwitcherOpen
                    ? 'bg-[#E5E5EA] text-[#1D1D1F] font-bold'
                    : 'text-[#48484A] hover:text-[#1D1D1F] hover:bg-[#F2F2F7] font-semibold'
                }`}
                title="Console Tools, Alerts, Screens & Sync Status"
              >
                <Sliders className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Tools</span>
                <ChevronDown className="w-3 h-3 shrink-0" />
              </button>

              {isScreenSwitcherOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40 bg-transparent"
                    onClick={() => setIsScreenSwitcherOpen(false)}
                  />
                  <div className="absolute right-0 top-full mt-2 w-72 bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] p-4 z-50 space-y-3.5 shadow-[0_8px_24px_rgba(0,0,0,0.08)]">
                    {/* Section 1: Sound & Phone Notification Controls */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[12px] font-semibold text-[#1D1D1F]">
                          Alerts &amp; Audio
                        </span>
                        <DatabaseStatusIndicator />
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={handleTestNotificationClick}
                          className="col-span-2 bg-[#007AFF] hover:bg-[#0066D6] text-white font-semibold text-[13px] tracking-[-0.01em] px-4 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                          id="admin-test-notification-header-btn"
                        >
                          <Bell className="w-3.5 h-3.5 text-white" />
                          <span>
                            {soundAlert.permissionStatus === 'granted' ? 'Test Phone Alert' : 'Allow & Test Alert'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={soundAlert.toggleSoundEnabled}
                          className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          {soundAlert.settings.soundEnabled ? (
                            <>
                              <Volume2 className="w-3.5 h-3.5 text-[#34C759]" />
                              <span>Sound: On</span>
                            </>
                          ) : (
                            <>
                              <VolumeX className="w-3.5 h-3.5 text-[#48484A]" />
                              <span className="text-[#48484A]">Muted</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setIsScreenSwitcherOpen(false);
                            soundAlert.setIsAlertModalOpen(true);
                          }}
                          className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                          id="admin-sound-settings-btn"
                        >
                          <Sliders className="w-3.5 h-3.5 text-[#007AFF]" />
                          <span>Ringtone</span>
                        </button>
                      </div>
                    </div>

                    {/* Section 2: Live Staff Screens Switcher */}
                    <div className="pt-2.5 border-t border-[#E5E5EA] space-y-1.5">
                      <span className="text-[12px] font-semibold text-[#1D1D1F] block">
                        Delivery Riders ({deliveryAgents.length})
                      </span>
                      <div className="space-y-1 max-h-28 overflow-y-auto">
                        {deliveryAgents.map((ag) => (
                          <button
                            key={ag.id}
                            onClick={() => {
                              setPreviewAgent(ag);
                              setIsScreenSwitcherOpen(false);
                            }}
                            className="w-full text-left px-2.5 py-1.5 bg-[#F2F2F7] hover:bg-[#E5E5EA] rounded-[8px] text-[13px] font-semibold tracking-[-0.01em] text-[#1D1D1F] flex items-center justify-between cursor-pointer transition-colors"
                          >
                            <div className="flex items-center gap-2">
                              <Bike className="w-3.5 h-3.5 text-[#48484A]" />
                              <span>{ag.name}</span>
                            </div>
                            <span className="text-[12px] font-semibold text-[#48484A]">
                              {ag.vehicleType || 'Bike'}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="pt-2.5 border-t border-[#E5E5EA] space-y-1.5">
                      <span className="text-[12px] font-semibold text-[#1D1D1F] block">
                        Kitchen Chefs ({kitchenStaff.length})
                      </span>
                      <div className="space-y-1 max-h-28 overflow-y-auto">
                        {kitchenStaff.map((st) => (
                          <button
                            key={st.id}
                            onClick={() => {
                              setPreviewChef(st);
                              setIsScreenSwitcherOpen(false);
                            }}
                            className="w-full text-left px-2.5 py-1.5 bg-[#F2F2F7] hover:bg-[#E5E5EA] rounded-[8px] text-[13px] font-semibold tracking-[-0.01em] text-[#1D1D1F] flex items-center justify-between cursor-pointer transition-colors"
                          >
                            <div className="flex items-center gap-2">
                              <ChefHat className="w-3.5 h-3.5 text-[#48484A]" />
                              <span>{st.name}</span>
                            </div>
                            <span className="text-[12px] font-semibold text-[#48484A] truncate max-w-[90px]">
                              {st.role}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="pt-2.5 border-t border-[#E5E5EA] space-y-1.5">
                      <span className="text-[12px] font-semibold text-[#1D1D1F] block">
                        Preparing &amp; Packing ({preparingStaff.length})
                      </span>
                      <div className="space-y-1 max-h-28 overflow-y-auto">
                        {preparingStaff.map((st) => (
                          <button
                            key={st.id}
                            onClick={() => {
                              setPreviewPreparingStaff(st);
                              setIsScreenSwitcherOpen(false);
                            }}
                            className="w-full text-left px-2.5 py-1.5 bg-[#F2F2F7] hover:bg-[#E5E5EA] rounded-[8px] text-[13px] font-semibold tracking-[-0.01em] text-[#1D1D1F] flex items-center justify-between cursor-pointer transition-colors"
                          >
                            <div className="flex items-center gap-2">
                              <PackageCheck className="w-3.5 h-3.5 text-[#48484A]" />
                              <span>{st.name}</span>
                            </div>
                            <span className="text-[12px] font-semibold text-[#48484A] truncate max-w-[90px]">
                              {st.role}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Storefront Button */}
            <button
              type="button"
              onClick={onBackToStore}
              className="text-[#48484A] hover:text-[#1D1D1F] hover:bg-[#F2F2F7] rounded-[7px] p-1.5 sm:px-2.5 sm:py-1 text-[13px] font-semibold tracking-[-0.01em] transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              id="admin-to-store-btn"
              title="Return to Customer Storefront"
            >
              <Store className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Storefront</span>
            </button>

            {/* Sign Out / Exit Button */}
            <button
              type="button"
              onClick={() => setIsLogoutConfirmOpen(true)}
              className="text-[#48484A] hover:bg-[#F2F2F7] hover:text-[#FF3B30] font-semibold text-[13px] tracking-[-0.01em] rounded-[7px] p-1.5 transition-colors cursor-pointer shrink-0"
              title="Sign Out"
              id="admin-logout-btn"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="max-w-7xl mx-auto px-3 sm:px-6 space-y-4">
        {/* Test Notification Feedback Toast */}
        {notificationTestToast && (
          <div className="p-3.5 bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] text-[13px] font-semibold text-[#1D1D1F] flex items-center justify-between">
            <span>{notificationTestToast.message}</span>
            <button
              onClick={() => setNotificationTestToast(null)}
              className="p-1 text-[#48484A] hover:text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] rounded-[6px] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Active Repeating Alarm Notification Banner */}
        {soundAlert.isAlarmRinging && (
          <div className="bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3 w-full sm:w-auto">
              <div className="w-9 h-9 rounded-[10px] bg-[#007AFF] text-white flex items-center justify-center shrink-0">
                <Bell className="w-4 h-4 fill-current" />
              </div>
              <div>
                <h4 className="font-bold text-[16px] text-[#1D1D1F] tracking-[-0.015em] flex items-center gap-2">
                  <span>Incoming Order Alert</span>
                  <span className="bg-[#FF9500]/10 text-[#C96F00] border border-[#FF9500]/25 font-semibold text-[12px] px-2 py-0.5 rounded-[6px] tabular-nums">
                    {Math.floor(soundAlert.alarmSecondsLeft / 60)}:{(soundAlert.alarmSecondsLeft % 60).toString().padStart(2, '0')}
                  </span>
                </h4>
              </div>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
              <button
                onClick={() => {
                  setSelectedStatusFilter('pending');
                  setActiveTab('orders');
                }}
                className="flex-1 sm:flex-initial bg-[#007AFF] hover:bg-[#0066D6] text-white font-semibold text-[13px] tracking-[-0.01em] px-4 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all cursor-pointer"
              >
                Review &amp; Accept ({pendingOrders.length})
              </button>
              <button
                onClick={soundAlert.silenceAlarm}
                className="flex-1 sm:flex-initial bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all cursor-pointer"
              >
                Mute Alarm
              </button>
            </div>
          </div>
        )}

        {/* Tab 1: Live Orders Management & Order History Archive (Persisted in DOM for instant 0ms tab switching) */}
        <div className={activeTab === 'orders' ? 'space-y-4' : 'hidden'}>
          {/* Sub-Navigation Bar: Today's Orders vs Archive */}
          <div className="bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-[22px] font-bold text-[#1D1D1F] tracking-[-0.015em]">
                Orders
              </h2>
              <span className="bg-[#34C759]/10 text-[#248A3D] border border-[#34C759]/25 font-semibold text-[12px] px-2 py-0.5 rounded-[6px]">
                Live
              </span>
              <span className="text-[12px] text-[#1D1D1F] font-semibold">
                {todayOrders.length} Today · {archivedOrders.length} Archived
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="bg-[#E5E5EA]/70 p-1 rounded-[10px] flex gap-1">
                <button
                  type="button"
                  onClick={() => setOrdersSubTab('today')}
                  className={
                    ordersSubTab === 'today'
                      ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_1px_rgba(0,0,0,0.04)] flex items-center gap-1.5 cursor-pointer transition-all'
                      : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] flex items-center gap-1.5 cursor-pointer transition-all'
                  }
                >
                  <span>Today&apos;s Orders</span>
                  <span className="tabular-nums text-[12px] font-semibold">({todayOrders.length})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setOrdersSubTab('history')}
                  className={
                    ordersSubTab === 'history'
                      ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_1px_rgba(0,0,0,0.04)] flex items-center gap-1.5 cursor-pointer transition-all'
                      : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] flex items-center gap-1.5 cursor-pointer transition-all'
                  }
                >
                  <span>Archive</span>
                  <span className="tabular-nums text-[12px] font-semibold">({archivedOrders.length})</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleTestNotificationClick}
                className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all flex items-center gap-1.5 shrink-0 cursor-pointer"
                title="Test App Notification on Phone"
                id="admin-test-notification-toolbar-btn"
              >
                <Bell className="w-3.5 h-3.5 text-[#007AFF]" />
                <span>Test Alert</span>
              </button>

              {orders.length > 0 && (
                <button
                  onClick={() => setIsClearingAllModalOpen(true)}
                  className="bg-[#F2F2F7] hover:bg-[#FF3B30]/10 text-[#48484A] hover:text-[#FF3B30] font-semibold text-[13px] tracking-[-0.01em] px-3 py-1.5 rounded-[8px] border border-[#E5E5EA] transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer"
                  title="Delete all test orders"
                  id="admin-clear-orders-btn"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Clear Orders</span>
                </button>
              )}
            </div>
          </div>

          {/* 0ms Archive History View (Persisted in DOM) */}
          <div className={ordersSubTab === 'history' ? 'block' : 'hidden'}>
            <OrderHistoryView
              archivedOrders={archivedOrders}
              onDeleteArchivedOrder={handleDeleteArchivedOrder}
              onClearAllHistory={handleClearAllHistory}
            />
          </div>

          {/* 0ms Today Orders View (Persisted in DOM) */}
          <div className={ordersSubTab === 'today' ? 'space-y-4' : 'hidden'}>
            {/* iOS Flat Segmented Order Status Filter Track & Search */}
            <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
              <div className="bg-[#E5E5EA]/70 p-1 rounded-[10px] flex gap-1 overflow-x-auto no-scrollbar">
                <button
                  onClick={() => setSelectedStatusFilter('all')}
                  className={
                    selectedStatusFilter === 'all'
                      ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_1px_rgba(0,0,0,0.04)] whitespace-nowrap cursor-pointer transition-all'
                      : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] whitespace-nowrap cursor-pointer transition-all'
                  }
                >
                  All ({todayOrders.length})
                </button>

                <button
                  onClick={() => setSelectedStatusFilter('pending')}
                  className={
                    selectedStatusFilter === 'pending'
                      ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_1px_rgba(0,0,0,0.04)] whitespace-nowrap cursor-pointer flex items-center gap-1.5 transition-all'
                      : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] whitespace-nowrap cursor-pointer flex items-center gap-1.5 transition-all'
                  }
                >
                  <span>Pending</span>
                  <span className="px-1.5 py-0.2 rounded-[6px] text-[12px] font-semibold bg-[#FF9500]/10 text-[#C96F00] border border-[#FF9500]/25 tabular-nums">
                    {pendingOrders.length}
                  </span>
                </button>

                <button
                  onClick={() => setSelectedStatusFilter('kitchen')}
                  className={
                    selectedStatusFilter === 'kitchen'
                      ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_1px_rgba(0,0,0,0.04)] whitespace-nowrap cursor-pointer transition-all'
                      : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] whitespace-nowrap cursor-pointer transition-all'
                  }
                >
                  In Kitchen ({inKitchenOrders.length})
                </button>

                <button
                  onClick={() => setSelectedStatusFilter('out_for_delivery')}
                  className={
                    selectedStatusFilter === 'out_for_delivery'
                      ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_1px_rgba(0,0,0,0.04)] whitespace-nowrap cursor-pointer transition-all'
                      : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] whitespace-nowrap cursor-pointer transition-all'
                  }
                >
                  Dispatched ({outOrders.length})
                </button>

                <button
                  onClick={() => setSelectedStatusFilter('delivered')}
                  className={
                    selectedStatusFilter === 'delivered'
                      ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_1px_rgba(0,0,0,0.04)] whitespace-nowrap cursor-pointer transition-all'
                      : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] whitespace-nowrap cursor-pointer transition-all'
                  }
                >
                  Delivered ({deliveredOrders.length})
                </button>

                <button
                  onClick={() => setSelectedStatusFilter('rejected')}
                  className={
                    selectedStatusFilter === 'rejected'
                      ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_1px_rgba(0,0,0,0.04)] whitespace-nowrap cursor-pointer transition-all'
                      : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] whitespace-nowrap cursor-pointer transition-all'
                  }
                >
                  Cancelled ({rejectedOrders.length})
                </button>

                {cancellationRequestedOrders.length > 0 && (
                  <button
                    onClick={() => setSelectedStatusFilter('cancellation_requests')}
                    className={
                      selectedStatusFilter === 'cancellation_requests'
                        ? 'apple-seg-pill bg-[#FFFFFF] text-[#D70015] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_1px_rgba(0,0,0,0.04)] whitespace-nowrap cursor-pointer flex items-center gap-1.5 transition-all'
                        : 'text-[#D70015] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:bg-[#FFFFFF] whitespace-nowrap cursor-pointer flex items-center gap-1.5 transition-all'
                    }
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Cancel Requests ({cancellationRequestedOrders.length})</span>
                  </button>
                )}
              </div>

              {/* Search Input */}
              <div className="relative w-full md:w-72 shrink-0">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#48484A]" />
                <input
                  type="text"
                  placeholder="Search ID, customer, phone..."
                  value={orderSearchQuery}
                  onChange={(e) => setOrderSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-1.5 bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 rounded-[8px] text-[13px] font-medium text-[#1D1D1F] placeholder-[#8E8E93] transition-all"
                />
              </div>
            </div>

            {/* Orders Feed / Ledger */}
            {isLoadingOrders ? (
              <div className="bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-12 text-center text-[#48484A]">
                <p className="text-[13px] font-semibold">Loading live orders stream...</p>
              </div>
            ) : filteredOrders.length === 0 ? (
              <div className="bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-12 text-center space-y-2">
                <div className="w-10 h-10 bg-[#F2F2F7] text-[#48484A] border border-[#E5E5EA] rounded-[10px] flex items-center justify-center mx-auto">
                  <ShoppingBag className="w-4 h-4" />
                </div>
                <h3 className="text-[16px] font-bold text-[#1D1D1F] tracking-[-0.015em]">
                  No Active Orders Found
                </h3>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredOrders.map((order) => (
                  <div
                    key={order.id}
                    className="bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] p-4 shadow-[0_1px_3px_rgba(0,0,0,0.04)] hover:border-[#D1D1D6] transition-all [content-visibility:auto] [contain-intrinsic-size:160px]"
                    id={`admin-order-card-${order.orderId}`}
                  >
                    {/* Header Row */}
                    <div className="flex items-start justify-between gap-3 border-b border-[#E5E5EA] pb-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-bold text-[16px] text-[#1D1D1F] tracking-[-0.015em] truncate">
                            {order.customerName}
                          </h3>
                          <span className="bg-[#F2F2F7] text-[#1D1D1F] border border-[#E5E5EA] font-semibold text-[12px] px-2 py-0.5 rounded-[6px] tabular-nums shrink-0">
                            #{order.orderId}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#48484A]">
                          <a
                            href={`tel:${order.phone}`}
                            className="inline-flex items-center gap-1 bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[12px] px-2 py-0.5 rounded-[6px] tabular-nums transition-colors"
                          >
                            <Phone className="w-3 h-3 text-[#48484A]" />
                            <span>{order.phone}</span>
                          </a>
                          {order.createdAt && (
                            <span className="text-[12px] text-[#1D1D1F] font-semibold tabular-nums">
                              · {new Date(order.createdAt?.seconds ? order.createdAt.seconds * 1000 : order.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1.5 shrink-0">
                        <span className="font-bold text-[16px] text-[#1D1D1F] tabular-nums">
                          ₹{order.totalAmount}
                        </span>
                        {order.cancellationStatus === 'requested' && order.status !== 'rejected' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] text-[12px] font-semibold bg-[#FF3B30]/10 text-[#D70015] border border-[#FF3B30]/25">
                            <AlertTriangle className="w-3 h-3" />
                            <span>Cancel Requested</span>
                          </span>
                        ) : (
                          getStatusBadge(order.status)
                        )}
                      </div>
                    </div>

                    {/* Middle Details Grid */}
                    <div className="py-3 grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
                      {/* Items & Bill Summary Section */}
                      <div className="md:col-span-6 space-y-1.5 flex flex-col h-full">
                        <span className="text-[#8E8E93] font-medium text-[11px] block">
                          Items Ordered ({order.items?.reduce((s, i) => s + i.quantity, 0) || 0})
                        </span>
                        <div className="bg-[#F2F2F7] p-3 border border-[#E5E5EA] rounded-[14px] flex flex-col h-full">
                          <div className="space-y-2 mb-3">
                            {order.items?.map((item, idx) => (
                              <div key={idx} className="flex justify-between items-start text-[#8E8E93] pb-2 border-b border-[#E5E5EA] last:border-b-0 last:pb-0">
                                <div className="flex items-start gap-2">
                                  <span className="font-semibold text-[#1C1C1E] bg-[#FFFFFF] px-1.5 py-0.5 border border-[#E5E5EA] rounded-[6px] text-[11px] tabular-nums">
                                    {item.quantity}x
                                  </span>
                                  <div className="mt-0.5">
                                    <span className="font-semibold text-[#1C1C1E] text-xs">{item.name}</span>
                                    {item.selectedSize && (
                                      <span className="bg-[#FFFFFF] border border-[#E5E5EA] text-[#1C1C1E] font-medium text-[11px] px-2 py-0.5 rounded-[6px] ml-1.5">
                                        {item.selectedSize}
                                      </span>
                                    )}
                                    {item.selectedExtras && item.selectedExtras.length > 0 && (
                                      <div className="flex flex-wrap items-center gap-1 mt-1">
                                        {item.selectedExtras.map((extra) => (
                                          <span
                                            key={extra.id}
                                            className="bg-[#FFFFFF] border border-[#E5E5EA] text-[#1C1C1E] font-medium text-[10px] px-1.5 py-0.5 rounded-[6px] leading-none"
                                          >
                                            +{extra.name} (+₹{extra.price})
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                </div>
                                <span className="font-semibold text-[#1C1C1E] shrink-0 ml-2 mt-0.5 tabular-nums">
                                  ₹{item.price * item.quantity}
                                </span>
                              </div>
                            ))}
                          </div>

                          {/* Bill Summary */}
                          <div className="mt-auto pt-2.5 border-t border-[#E5E5EA] space-y-1 text-[11px] tabular-nums">
                            {(() => {
                              const subtotal = order.items?.reduce((sum, item) => sum + (item.price * item.quantity), 0) || 0;
                              const deliveryFee = order.totalAmount - subtotal;
                              return (
                                <>
                                  <div className="flex justify-between text-[#8E8E93]">
                                    <span>Item Total</span>
                                    <span className="text-[#1C1C1E] font-medium">₹{subtotal}</span>
                                  </div>
                                  <div className="flex justify-between text-[#8E8E93]">
                                    <span>Delivery Fee</span>
                                    <span className="text-[#1C1C1E] font-medium">
                                      {deliveryFee === 0 ? <span className="text-[#248A3D] font-semibold">FREE</span> : `₹${deliveryFee}`}
                                    </span>
                                  </div>
                                </>
                              );
                            })()}
                          </div>
                        </div>
                      </div>

                      {/* Delivery Address & Rider Info Section */}
                      <div className="md:col-span-6 space-y-1.5 flex flex-col h-full">
                        <span className="text-[#8E8E93] font-medium text-[11px] block">
                          Delivery Address &amp; Logistics
                        </span>
                        <div className="bg-[#F2F2F7] p-3 border border-[#E5E5EA] rounded-[14px] flex flex-col h-full">
                          <p className="text-[#1C1C1E] flex items-start gap-2 text-xs leading-relaxed">
                            <MapPin className="w-3.5 h-3.5 text-[#8E8E93] shrink-0 mt-0.5" />
                            <span>{order.address}</span>
                          </p>

                          {order.notes && (
                            <div className="mt-2.5">
                              <span className="text-[10px] font-semibold text-[#C96F00] uppercase block mb-1">Customer Notes</span>
                              <p className="text-[#1C1C1E] bg-[#FFFFFF] p-2 border border-[#E5E5EA] rounded-[8px] text-xs">
                                &ldquo;{order.notes}&rdquo;
                              </p>
                            </div>
                          )}

                          <div className="mt-auto pt-3">
                            {order.assignedAgentName ? (
                              <div className="pt-2.5 border-t border-[#E5E5EA] flex flex-col gap-1.5">
                                <span className="text-[10px] font-medium text-[#8E8E93] uppercase block">Assigned Rider</span>
                                <div className="flex items-center justify-between bg-[#FFFFFF] border border-[#E5E5EA] rounded-[8px] p-2">
                                  <div className="flex items-center gap-2">
                                    <Bike className="w-3.5 h-3.5 text-[#007AFF]" />
                                    <div className="flex flex-col">
                                      <span className="font-semibold text-[#1C1C1E] text-xs leading-none">{order.assignedAgentName}</span>
                                      {order.assignedAgentVehicleNumber && (
                                        <span className="text-[10px] text-[#8E8E93] mt-0.5">{order.assignedAgentVehicleNumber}</span>
                                      )}
                                    </div>
                                  </div>
                                  {order.assignedAgentPhone && (
                                    <a href={`tel:${order.assignedAgentPhone}`} className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1C1C1E] font-medium text-[11px] px-2.5 py-1 rounded-[6px] border border-[#E5E5EA] transition-colors">
                                      Call
                                    </a>
                                  )}
                                </div>
                              </div>
                            ) : (
                              <div className="pt-2.5 border-t border-[#E5E5EA]">
                                <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[8px] p-2 flex items-center justify-center gap-1.5 text-[#8E8E93] font-medium text-[11px]">
                                  <Bike className="w-3.5 h-3.5" />
                                  <span>Unassigned</span>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Customer Cancellation Request Alert Box */}
                    {order.cancellationStatus === 'requested' && order.status !== 'rejected' && (
                      <div className="mb-3 w-full bg-[#FF3B30]/10 border border-[#FF3B30]/25 rounded-[12px] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-2 h-2 rounded-full bg-[#FF3B30] shrink-0" />
                          <span className="text-xs font-semibold text-[#D70015] truncate">
                            Customer Requested Order Cancellation
                          </span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                          <button
                            type="button"
                            onClick={() => handleDeclineCancellation(order.id)}
                            className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1C1C1E] font-medium text-[13px] px-3.5 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all cursor-pointer"
                          >
                            Decline
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAcceptCancellation(order.id)}
                            className="bg-[#FF3B30] hover:bg-[#D70015] text-white font-medium text-[13px] px-3.5 py-1.5 rounded-[8px] active:scale-[0.98] transition-all flex items-center gap-1.5 cursor-pointer"
                            id={`accept-cancellation-btn-${order.orderId}`}
                          >
                            <XCircle className="w-3.5 h-3.5 text-white" />
                            <span>Cancel Order</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Action Buttons Row */}
                    <div className="pt-3 border-t border-[#E5E5EA] flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-[#8E8E93]">
                          Payment: <strong className="text-[#1C1C1E] font-semibold">{order.paymentMethod?.toUpperCase() || 'COD / UPI'}</strong>
                        </span>
                        {order.paymentStatus === 'paid' ? (
                          <span className="bg-[#34C759]/10 text-[#248A3D] border border-[#34C759]/25 font-semibold text-[11px] px-2 py-0.5 rounded-[6px]">
                            ✓ Paid
                          </span>
                        ) : (
                          <span className="bg-[#FF9500]/10 text-[#C96F00] border border-[#FF9500]/25 font-semibold text-[11px] px-2 py-0.5 rounded-[6px]">
                            Pending Collection
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        {order.status === 'pending' && (
                          <>
                            <button
                              onClick={() => handleUpdateStatus(order.id, 'rejected')}
                              className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1C1C1E] font-medium text-[13px] px-3.5 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all cursor-pointer"
                              id={`reject-btn-${order.orderId}`}
                            >
                              Reject
                            </button>
                            <button
                              onClick={() => handleUpdateStatus(order.id, 'accepted')}
                              className="bg-[#007AFF] hover:bg-[#0066D6] text-white font-medium text-[13px] px-4 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all flex items-center gap-1.5 cursor-pointer"
                              id={`accept-btn-${order.orderId}`}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 text-white" />
                              <span>Accept Order</span>
                            </button>
                          </>
                        )}

                        {order.status === 'accepted' && (() => {
                          const orderCat = getOrderCategoryClassification(order);
                          const isNonFood = orderCat === 'non_food_only';
                          const isFood = orderCat === 'food_only';

                          if (isNonFood) {
                            return (
                              <button
                                onClick={() =>
                                  handleUpdateStatus(order.id, 'preparing', {
                                    preparingStatus: 'preparing',
                                    preparingSentAt: serverTimestamp()
                                  })
                                }
                                className="bg-[#007AFF] hover:bg-[#0066D6] text-white font-medium text-[13px] px-4 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all flex items-center gap-1.5 cursor-pointer"
                                id={`start-preparing-btn-${order.orderId}`}
                              >
                                <PackageCheck className="w-3.5 h-3.5 text-white" />
                                <span>Send to Preparing</span>
                              </button>
                            );
                          }

                          if (isFood) {
                            return (
                              <button
                                onClick={() =>
                                  handleUpdateStatus(order.id, 'preparing', {
                                    kitchenStatus: 'preparing',
                                    kitchenSentAt: serverTimestamp()
                                  })
                                }
                                className="bg-[#007AFF] hover:bg-[#0066D6] text-white font-medium text-[13px] px-4 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all flex items-center gap-1.5 cursor-pointer"
                                id={`start-preparing-btn-${order.orderId}`}
                              >
                                <ChefHat className="w-3.5 h-3.5 text-white" />
                                <span>Send to Kitchen</span>
                              </button>
                            );
                          }

                          return (
                            <button
                              onClick={() =>
                                handleUpdateStatus(order.id, 'preparing', {
                                  kitchenStatus: 'preparing',
                                  preparingStatus: 'preparing',
                                  kitchenSentAt: serverTimestamp(),
                                  preparingSentAt: serverTimestamp()
                                })
                              }
                              className="bg-[#007AFF] hover:bg-[#0066D6] text-white font-medium text-[13px] px-4 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all flex items-center gap-1.5 cursor-pointer"
                              id={`start-preparing-btn-${order.orderId}`}
                            >
                              <PackageCheck className="w-3.5 h-3.5 text-white" />
                              <span>Send to Kitchen &amp; Prep</span>
                            </button>
                          );
                        })()}

                        {order.status === 'preparing' && (
                          <button
                            onClick={() => handleOpenAdminDispatch(order)}
                            className="bg-[#007AFF] hover:bg-[#0066D6] text-white font-medium text-[13px] px-4 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all flex items-center gap-1.5 cursor-pointer"
                          >
                            <Bike className="w-3.5 h-3.5 text-white" />
                            <span>Dispatch Rider</span>
                          </button>
                        )}

                        {order.status === 'out_for_delivery' && (
                          <button
                            onClick={() =>
                              handleUpdateStatus(order.id, 'delivered', {
                                paymentStatus: 'paid',
                                deliveredAt: serverTimestamp()
                              })
                            }
                            className="bg-[#34C759] hover:bg-[#248A3D] text-white font-medium text-[13px] px-4 py-1.5 rounded-[8px] active:scale-[0.98] transition-all flex items-center gap-1.5 cursor-pointer"
                          >
                            <PackageCheck className="w-3.5 h-3.5 text-white" />
                            <span>Mark Delivered</span>
                          </button>
                        )}

                        {order.status === 'delivered' && (
                          <span className="bg-[#34C759]/10 text-[#248A3D] border border-[#34C759]/25 font-semibold text-[11px] px-2 py-0.5 rounded-[6px] flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#248A3D]" /> Completed
                          </span>
                        )}

                        {order.status === 'rejected' && (
                          <span className="bg-[#FF3B30]/10 text-[#D70015] border border-[#FF3B30]/25 font-semibold text-[11px] px-2 py-0.5 rounded-[6px] flex items-center gap-1 line-through">
                            <XCircle className="w-3.5 h-3.5" /> Cancelled
                          </span>
                        )}

                        {/* Move to History Archive Button */}
                        <button
                          onClick={() => handleArchiveSingleOrder(order)}
                          className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1C1C1E] border border-[#E5E5EA] p-1.5 rounded-[8px] transition-colors cursor-pointer"
                          title={`Move Order #${order.orderId} to History Archive`}
                        >
                          <Archive className="w-3.5 h-3.5" />
                        </button>

                        {/* Individual Delete Order Button */}
                        <button
                          onClick={() => setDeletingOrder(order)}
                          className="text-[#8E8E93] hover:text-[#FF3B30] hover:bg-[#FF3B30]/10 rounded-[6px] p-1.5 transition-colors cursor-pointer"
                          title={`Delete Order #${order.orderId}`}
                          id={`delete-order-btn-${order.orderId}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Tab 2: Menu & Product Management (Persisted in DOM for instant 0ms tab switching) */}
        <div className={activeTab === 'products' ? 'block' : 'hidden'}>
          <ProductManagement
            products={liveProducts}
            onUpdateProducts={handleUpdateProductsStable}
          />
        </div>

        {/* Tab: Storefront Hero Section Management - Persisted in DOM for instant 0ms switching */}
        <div className={activeTab === 'hero' ? 'space-y-4' : 'hidden'}>
          <HeroManagementView products={liveProducts} />
        </div>

        {/* Tab: Unified Role-Based User Management & Media - Persisted in DOM */}
        <div className={activeTab === 'user' ? 'space-y-4' : 'hidden'}>
          <UserPresetsTab onPreviewUserScreen={handlePreviewUserScreenStable} />
        </div>

        {/* Tab 4: Payment & Restaurant Settings - Persisted in DOM for instant 0ms switching */}
        <div className={activeTab === 'settings' ? 'space-y-4' : 'hidden'}>
          <PaymentSettings settings={settings} onUpdate={handleSettingsUpdateStable} />
        </div>

        {/* Tab 5: Stock & Analytics - Persisted in DOM for instant 0ms switching */}
        <div className={activeTab === 'stats' ? 'space-y-4' : 'hidden'}>
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-3.5">
            <div className="bg-[#E5E5EA]/70 p-1 rounded-[10px] flex gap-1">
              <button
                onClick={() => setAnalyticsSubView('stock')}
                className={
                  analyticsSubView === 'stock'
                    ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_1px_rgba(0,0,0,0.04)] flex items-center gap-1.5 cursor-pointer transition-all'
                    : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] flex items-center gap-1.5 cursor-pointer transition-all'
                }
              >
                <Boxes className="w-3.5 h-3.5" />
                <span>Smart Stock &amp; Inventory</span>
                {lowStockCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-[6px] text-[12px] font-semibold bg-[#FF9500]/10 text-[#C96F00] border border-[#FF9500]/25">
                    {lowStockCount} Low
                  </span>
                )}
              </button>

              <button
                onClick={() => setAnalyticsSubView('revenue')}
                className={
                  analyticsSubView === 'revenue'
                    ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] shadow-[0_1px_1px_rgba(0,0,0,0.04)] flex items-center gap-1.5 cursor-pointer transition-all'
                    : 'text-[#48484A] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1 rounded-[7px] hover:text-[#1D1D1F] flex items-center gap-1.5 cursor-pointer transition-all'
                }
              >
                <TrendingUp className="w-3.5 h-3.5" />
                <span>Revenue &amp; Order Metrics</span>
              </button>
            </div>

            <div className="bg-[#F2F2F7] border border-[#E5E5EA] text-[#1D1D1F] font-semibold text-[12px] px-2.5 py-1 rounded-[6px]">
              <span>{adminDisplayName}</span>
              <span className="mx-1.5 text-[#48484A]">·</span>
              <span className="text-[#48484A]">UPI: {settings.upiId || 'gidhaurbakery@upi'}</span>
            </div>
          </div>

          {/* Sub-view 1: Smart Stock & Inventory (Persisted in DOM for 0ms toggle) */}
          <div className={analyticsSubView === 'stock' ? 'block' : 'hidden'}>
            <InventoryManagementView
              products={liveProducts}
              onRefreshCatalog={handleRefreshCatalogStable}
              onUpdateProducts={handleUpdateProductsStable}
            />
          </div>

          {/* Sub-view 2: Business & Order Performance Analytics (Persisted in DOM for 0ms toggle) */}
          <div className={analyticsSubView === 'revenue' ? 'space-y-4' : 'hidden'}>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <div className="bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] hover:border-[#D1D1D6] transition-all p-4 space-y-1">
                <span className="text-[12px] font-semibold text-[#1D1D1F] block">
                  Total Orders
                </span>
                <div className="font-bold text-2xl sm:text-3xl text-[#1D1D1F] tabular-nums">
                  {orders.length}
                </div>
                <span className="text-[12px] font-semibold text-[#48484A] block">
                  Live collection
                </span>
              </div>

              <div className="bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] hover:border-[#D1D1D6] transition-all p-4 space-y-1">
                <span className="text-[12px] font-semibold text-[#1D1D1F] block">
                  Pending Action
                </span>
                <div className="font-bold text-2xl sm:text-3xl text-[#FF9500] tabular-nums">
                  {pendingOrders.length}
                </div>
                <span className="text-[12px] font-semibold text-[#48484A] block">
                  Needs approval
                </span>
              </div>

              <div className="bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] hover:border-[#D1D1D6] transition-all p-4 space-y-1">
                <span className="text-[12px] font-semibold text-[#1D1D1F] block">
                  In Kitchen / Out
                </span>
                <div className="font-bold text-2xl sm:text-3xl text-[#1D1D1F] tabular-nums">
                  {inProgressOrders.length}
                </div>
                <span className="text-[12px] font-semibold text-[#48484A] block">
                  Active prep &amp; dispatch
                </span>
              </div>

              <div className="bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] hover:border-[#D1D1D6] transition-all p-4 space-y-1">
                <span className="text-[12px] font-semibold text-[#1D1D1F] block">
                  Delivered
                </span>
                <div className="font-bold text-2xl sm:text-3xl text-[#34C759] tabular-nums">
                  {deliveredOrders.length}
                </div>
                <span className="text-[12px] font-semibold text-[#48484A] block">
                  Completed today
                </span>
              </div>

              <div className="bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] hover:border-[#D1D1D6] transition-all p-4 space-y-1 col-span-2 md:col-span-1">
                <span className="text-[12px] font-semibold text-[#1D1D1F] block">
                  Today Revenue
                </span>
                <div className="font-bold text-2xl sm:text-3xl text-[#007AFF] tabular-nums">
                  ₹{totalRevenue}
                </div>
                <span className="text-[12px] font-semibold text-[#48484A] block">
                  Collected on delivery
                </span>
              </div>
            </div>

            <div className="bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[20px] shadow-[0_1px_3px_rgba(0,0,0,0.04)] p-5 space-y-4">
              <h3 className="font-bold text-[16px] text-[#1D1D1F] tracking-[-0.015em]">
                Performance Metrics &amp; Operations
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-4 bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] hover:border-[#D1D1D6] transition-all space-y-1">
                  <span className="text-[12px] font-semibold text-[#1D1D1F]">Completion Rate</span>
                  <p className="font-bold text-2xl text-[#1D1D1F] tabular-nums">
                    {orders.length > 0
                      ? `${Math.round((deliveredOrders.length / orders.length) * 100)}%`
                      : '100%'}
                  </p>
                  <span className="text-[12px] font-semibold text-[#48484A]">{deliveredOrders.length} delivered</span>
                </div>

                <div className="p-4 bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] hover:border-[#D1D1D6] transition-all space-y-1">
                  <span className="text-[12px] font-semibold text-[#1D1D1F]">Average Order Value</span>
                  <p className="font-bold text-2xl text-[#1D1D1F] tabular-nums">
                    ₹{orders.length > 0 ? Math.round(totalRevenue / (deliveredOrders.length || 1)) : 0}
                  </p>
                  <span className="text-[12px] font-semibold text-[#48484A]">Per delivered order</span>
                </div>

                <div className="p-4 bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] hover:border-[#D1D1D6] transition-all space-y-1">
                  <span className="text-[12px] font-semibold text-[#1D1D1F]">Active Menu Items</span>
                  <p className="font-bold text-2xl text-[#1D1D1F] tabular-nums">
                    {liveProducts.filter((p) => p.available).length} / {liveProducts.length}
                  </p>
                  <span className="text-[12px] font-semibold text-[#48484A]">Available in store</span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 border-t border-[#E5E5EA]">
                <div className="p-4 bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] hover:border-[#D1D1D6] transition-all flex items-center justify-between">
                  <div>
                    <span className="text-[12px] font-semibold text-[#1D1D1F]">Registered Delivery Riders</span>
                    <p className="font-bold text-xl text-[#1D1D1F] tabular-nums">{deliveryAgents.length}</p>
                  </div>
                  <button
                    onClick={() => {
                      setActiveTab('user');
                    }}
                    className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[10px] border border-[#E5E5EA] active:scale-[0.98] transition-all cursor-pointer"
                  >
                    Manage in Users
                  </button>
                </div>

                <div className="p-4 bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] hover:border-[#D1D1D6] transition-all flex items-center justify-between">
                  <div>
                    <span className="text-[12px] font-semibold text-[#1D1D1F]">Registered Kitchen Chefs</span>
                    <p className="font-bold text-xl text-[#1D1D1F] tabular-nums">{kitchenStaff.length}</p>
                  </div>
                  <button
                    onClick={() => {
                      setActiveTab('user');
                    }}
                    className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[10px] border border-[#E5E5EA] active:scale-[0.98] transition-all cursor-pointer"
                  >
                    Manage in Users
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Select Rider & Item Verification Dispatch Modal */}
      {dispatchingOrder && (() => {
        const orderItems = dispatchingOrder.items || [];
        const totalItems = orderItems.length;
        const checkedCount = orderItems.filter((_, idx) => adminCheckedItems[`${dispatchingOrder.id}-${idx}`]).length;
        const allDone = totalItems > 0 && checkedCount === totalItems;

        let liveAdminSubtotal = 0;
        orderItems.forEach((item, idx) => {
          const isTicked = checkedCount > 0 ? !!adminCheckedItems[`${dispatchingOrder.id}-${idx}`] : true;
          if (isTicked) {
            const price = (item as any).selectedVariant?.price ?? (item as any).product?.price ?? item.price ?? 0;
            liveAdminSubtotal += price * (item.quantity || 1);
          }
        });
        const deliveryFee = Number(dispatchingOrder.deliveryFee) || 0;
        const liveAdminTotal = liveAdminSubtotal + deliveryFee;

        const executeAdminDispatch = (agent?: DeliveryAgent) => {
          const tickedItems = orderItems.filter((_, idx) => adminCheckedItems[`${dispatchingOrder.id}-${idx}`]);
          const untickedItems = orderItems.filter((_, idx) => !adminCheckedItems[`${dispatchingOrder.id}-${idx}`]);

          const dispatchedList = tickedItems.length > 0 ? tickedItems : orderItems;
          const excludedList = tickedItems.length > 0 ? untickedItems : [];

          const dispatchedItemNames = dispatchedList.map((i) => i.name || (i as any).product?.name || 'Item');
          const untickedItemNames = excludedList.map((i) => i.name || (i as any).product?.name || 'Item');
          const dispatchedIndices = orderItems
            .map((_, idx) => idx)
            .filter((idx) => (tickedItems.length > 0 ? !!adminCheckedItems[`${dispatchingOrder.id}-${idx}`] : true));

          let dispatchedSubtotal = 0;
          dispatchedList.forEach((item: any) => {
            const price = item.selectedVariant?.price ?? (item as any).product?.price ?? item.price ?? 0;
            const qty = item.quantity || 1;
            dispatchedSubtotal += price * qty;
          });

          const deliveryFee = Number(dispatchingOrder.deliveryFee) || 0;
          const dispatchedTotalAmount = dispatchedSubtotal + deliveryFee;

          const payload: any = {
            kitchenStatus: 'ready',
            preparingStatus: 'dispatched',
            kitchenReady: true,
            preparingReady: true,
            subtotal: dispatchedSubtotal,
            totalAmount: dispatchedTotalAmount,
            originalTotalAmount: dispatchingOrder.originalTotalAmount || dispatchingOrder.totalAmount,
            originalSubtotal: dispatchingOrder.originalSubtotal || dispatchingOrder.subtotal,
            dispatchedItems: dispatchedItemNames,
            untickedItems: untickedItemNames,
            dispatchedItemIndices: dispatchedIndices,
            dispatchedAt: serverTimestamp(),
          };

          if (agent) {
            payload.assignedAgentId = agent.id;
            payload.assignedAgentName = agent.name;
            payload.assignedAgentPhone = agent.phone || '';
            payload.assignedAgentVehicle = agent.vehicleType || 'Bike';
            payload.assignedAgentVehicleNumber = agent.vehicleNumber || '';
          } else {
            payload.assignedAgentId = 'unassigned';
            payload.assignedAgentName = 'Available Delivery Partner';
          }

          handleUpdateStatus(dispatchingOrder.id, 'out_for_delivery', payload);
          setDispatchingOrder(null);
        };

        return (
          <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
            <div className="bg-white border border-[#E5E5EA] rounded-2xl shadow-[0_8px_30px_rgba(0,0,0,0.12)] max-w-lg w-full p-5 space-y-4 max-h-[92vh] flex flex-col justify-between">
              {/* Header */}
              <div className="flex items-center justify-between pb-3 border-b border-[#E5E5EA] shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-[#0071E3] text-white flex items-center justify-center">
                    <Bike className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-semibold text-sm text-[#1D1D1F]">
                      Dispatch to Delivery Agent
                    </h3>
                    <span className="text-xs text-[#86868B]">
                      Order #{dispatchingOrder.orderId} · {dispatchingOrder.customerName}
                    </span>
                  </div>
                </div>

                <button
                  onClick={() => setDispatchingOrder(null)}
                  className="w-7 h-7 rounded-lg bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#86868B] hover:text-[#1D1D1F] transition-colors flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Scrollable Content */}
              <div className="space-y-3.5 overflow-y-auto pr-1 flex-1">
                {allDone ? (
                  <div className="p-3 bg-[#E8F8EE] border border-[#34C759]/30 rounded-xl flex items-center gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-[#1E8E3E] shrink-0" />
                    <h4 className="text-xs font-medium text-[#1E8E3E]">
                      All Items Verified &amp; Packed ({checkedCount}/{totalItems})
                    </h4>
                  </div>
                ) : (
                  <div className="p-3 bg-[#FFF8E6] border border-[#FF9500]/30 rounded-xl flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-[#B25000] shrink-0" />
                      <h4 className="text-xs font-medium text-[#B25000]">
                        {checkedCount === 0 ? 'No Items Ticked Yet' : `Partial Packing (${checkedCount}/${totalItems})`}
                      </h4>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleAdminTickAllItems(dispatchingOrder.id, totalItems)}
                      className="px-2.5 py-1 bg-[#0071E3] hover:bg-[#0077ED] text-white font-medium text-[11px] rounded-lg transition-colors cursor-pointer shrink-0"
                    >
                      ✓ Tick All
                    </button>
                  </div>
                )}

                {/* Live Bill Amount Box */}
                <div className="p-3 bg-[#F5F5F7] border border-[#E5E5EA] rounded-xl flex items-center justify-between text-xs">
                  <div>
                    <span className="text-[11px] font-medium text-[#86868B] block">Bill Amount to Collect</span>
                    <span className="font-bold text-[#1D1D1F] text-base">₹{liveAdminTotal}</span>
                  </div>
                  <span className="text-xs text-[#86868B] font-medium">
                    {checkedCount}/{totalItems} items in parcel
                  </span>
                </div>

                {/* Items Checklist Breakdown */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-[#86868B] block">
                      Parcel Item Verification ({checkedCount}/{totalItems})
                    </span>
                    <div className="flex items-center gap-1.5">
                      {checkedCount < totalItems && totalItems > 0 && (
                        <button
                          type="button"
                          onClick={() => handleAdminTickAllItems(dispatchingOrder.id, totalItems)}
                          className="text-[11px] font-medium text-[#1D1D1F] bg-[#F2F2F7] hover:bg-[#E5E5EA] px-2.5 py-1 rounded-md transition-colors cursor-pointer"
                        >
                          ✓ Tick All
                        </button>
                      )}
                      {checkedCount > 0 && (
                        <button
                          type="button"
                          onClick={() => handleAdminUntickAllItems(dispatchingOrder.id, totalItems)}
                          className="text-[11px] font-medium text-[#86868B] bg-[#F2F2F7] hover:bg-[#E5E5EA] px-2.5 py-1 rounded-md transition-colors cursor-pointer"
                        >
                          Untick All
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                    {orderItems.map((item, idx) => {
                      const isTicked = adminCheckedItems[`${dispatchingOrder.id}-${idx}`];
                      const isKitchen = isFoodItem(item);
                      const prepTime = Number(item.prepTimeMinutes || (item as any).product?.prepTimeMinutes || 0);

                      return (
                        <div
                          key={idx}
                          onClick={() => toggleAdminItemCheck(dispatchingOrder.id, idx)}
                          className={`p-2.5 border rounded-xl flex items-center justify-between text-xs cursor-pointer transition-colors ${
                            isTicked
                              ? 'bg-[#E8F2FF]/60 border-[#0071E3] text-[#1D1D1F] font-semibold'
                              : 'bg-[#F5F5F7] border-[#E5E5EA] text-[#86868B]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div
                              className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                isTicked ? 'bg-[#0071E3] border-[#0071E3] text-white' : 'bg-white border-[#D1D1D6]'
                              }`}
                            >
                              {isTicked && <Check className="w-3 h-3 stroke-[3]" />}
                            </div>
                            <div className="min-w-0">
                              <span className="truncate block max-w-[200px] sm:max-w-[240px]">
                                {item.quantity}x {item.name || (item as any).product?.name}
                              </span>
                              <div className="flex items-center gap-1.5 mt-0.5">
                                {isKitchen ? (
                                  <span className="text-[10px] text-[#86868B]">
                                    Kitchen {prepTime > 0 ? `(${prepTime}m)` : ''}
                                  </span>
                                ) : (
                                  <span className="text-[10px] text-[#86868B]">
                                    Prep Section
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <span
                            className={`text-[11px] font-medium px-2 py-0.5 rounded-md shrink-0 ${
                              isTicked ? 'bg-[#0071E3] text-white' : 'bg-[#F2F2F7] text-[#86868B]'
                            }`}
                          >
                            {isTicked ? '✓ In Parcel' : 'Excluded'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Rider Assignment List */}
                <div className="space-y-2 pt-2 border-t border-[#E5E5EA]">
                  <span className="text-[11px] font-medium text-[#86868B] block">
                    Choose Delivery Rider ({deliveryAgents.length} available)
                  </span>

                  <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                    {deliveryAgents.map((agent) => {
                      const isSelected = adminSelectedRiderId === agent.id;
                      return (
                        <div
                          key={agent.id}
                          onClick={() => setAdminSelectedRiderId(agent.id)}
                          className={`p-2.5 border rounded-xl flex items-center justify-between text-left cursor-pointer transition-colors ${
                            isSelected
                              ? 'border-[#0071E3] bg-[#E8F2FF]/50 text-[#1D1D1F]'
                              : 'border-[#E5E5EA] hover:border-[#D1D1D6] bg-[#F5F5F7] text-[#1D1D1F]'
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <input
                              type="radio"
                              name="adminDeliveryAgent"
                              checked={isSelected}
                              onChange={() => setAdminSelectedRiderId(agent.id)}
                              className="w-3.5 h-3.5 accent-[#0071E3]"
                            />
                            <div>
                              <h4 className="font-semibold text-xs sm:text-sm text-[#1D1D1F]">
                                {agent.name}
                              </h4>
                              <div className="flex items-center gap-1.5 text-xs text-[#86868B]">
                                <span>{agent.vehicleType || 'Bike'}</span>
                                {agent.vehicleNumber && (
                                  <>
                                    <span>·</span>
                                    <span className="text-[#86868B]">
                                      {agent.vehicleNumber}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              executeAdminDispatch(agent);
                            }}
                            className="text-xs font-medium text-white bg-[#0071E3] hover:bg-[#0077ED] px-3 py-1.5 rounded-lg transition-colors cursor-pointer"
                          >
                            Assign &amp; Send
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Actions Footer */}
              <div className="pt-3 border-t border-[#E5E5EA] flex items-center justify-between shrink-0">
                <button
                  type="button"
                  onClick={() => executeAdminDispatch(undefined)}
                  className="text-xs font-medium text-[#86868B] hover:text-[#1D1D1F] underline cursor-pointer"
                >
                  Dispatch unassigned
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setDispatchingOrder(null)}
                    className="px-3 py-1.5 bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-medium text-xs rounded-lg transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const matchedAgent = deliveryAgents.find((a) => a.id === adminSelectedRiderId);
                      executeAdminDispatch(matchedAgent);
                    }}
                    className="px-3.5 py-1.5 bg-[#0071E3] hover:bg-[#0077ED] text-white font-medium text-xs rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <Bike className="w-3.5 h-3.5" />
                    <span>Confirm &amp; Send</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Delete Single Order Confirmation Modal */}
      {deletingOrder && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E5E5EA] rounded-2xl shadow-[0_8px_30px_rgba(0,0,0,0.12)] max-w-sm w-full p-6 space-y-4">
            <div className="space-y-1">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-[#FF3B30] block">
                Permanent Deletion
              </span>
              <h3 className="font-semibold text-base text-[#1D1D1F]">
                Delete Order #{deletingOrder.orderId}?
              </h3>
              <p className="text-xs text-[#86868B]">
                {deletingOrder.customerName} (₹{deletingOrder.totalAmount})
              </p>
            </div>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                disabled={isDeletingLoading}
                onClick={() => setDeletingOrder(null)}
                className="flex-1 py-2 bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-medium text-xs rounded-lg transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeletingLoading}
                onClick={() => handleDeleteOrder(deletingOrder)}
                className="flex-1 py-2 bg-[#FF3B30] hover:bg-[#E0352B] text-white font-medium text-xs rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                id="confirm-delete-order-btn"
              >
                {isDeletingLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clear All Test Orders Modal */}
      {isClearingAllModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E5E5EA] rounded-2xl shadow-[0_8px_30px_rgba(0,0,0,0.12)] max-w-sm w-full p-6 space-y-4">
            <div className="space-y-1">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-[#FF3B30] block">
                Bulk Deletion
              </span>
              <h3 className="font-semibold text-base text-[#1D1D1F]">
                Clear All ({orders.length}) Orders?
              </h3>
            </div>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                disabled={isDeletingLoading}
                onClick={() => setIsClearingAllModalOpen(false)}
                className="flex-1 py-2 bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-medium text-xs rounded-lg transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeletingLoading}
                onClick={handleClearAllOrders}
                className="flex-1 py-2 bg-[#FF3B30] hover:bg-[#E0352B] text-white font-medium text-xs rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                id="confirm-clear-all-orders-btn"
              >
                {isDeletingLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>Clear All ({orders.length})</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Order Sound Alert & Custom Audio Settings Modal */}
      <SoundSettingsModal
        isOpen={soundAlert.isAlertModalOpen}
        onClose={() => soundAlert.setIsAlertModalOpen(false)}
        settings={soundAlert.settings}
        onToggleSound={soundAlert.toggleSoundEnabled}
        onSelectPreset={soundAlert.selectPreset}
        onUploadCustomFile={soundAlert.uploadCustomFile}
        onRemoveCustomFile={soundAlert.removeCustomFile}
        onUpdateVolume={soundAlert.updateVolume}
        onStartTest={soundAlert.startTestAlert}
        onStopTest={soundAlert.stopTestAlert}
        isTesting={soundAlert.isSoundTesting}
        testSecondsLeft={soundAlert.testSecondsLeft}
        permissionStatus={soundAlert.permissionStatus}
        onRequestPermission={soundAlert.handleRequestPermission}
      />

      {/* Logout Confirmation Modal */}
      {isLogoutConfirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="logout-dialog-title"
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => setIsLogoutConfirmOpen(false)}
        >
          <div
            className="bg-white border border-[#E5E5EA] rounded-2xl shadow-[0_8px_30px_rgba(0,0,0,0.12)] max-w-sm w-full p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <span className="text-[11px] font-medium uppercase tracking-wide text-[#86868B] block">
                Session Security
              </span>
              <h3 id="logout-dialog-title" className="text-base font-semibold text-[#1D1D1F]">
                Confirm Sign Out?
              </h3>
            </div>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsLogoutConfirmOpen(false)}
                className="flex-1 py-2 px-4 bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-medium text-xs rounded-lg transition-colors cursor-pointer"
                id="cancel-logout-btn"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsLogoutConfirmOpen(false);
                  handleLogoutAction();
                }}
                className="flex-1 py-2 px-4 bg-[#0071E3] hover:bg-[#0077ED] text-white font-medium text-xs rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                id="confirm-logout-btn"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Log Out</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>

    {/* 0ms Instant Full-Screen Preview Overlay (Completely Isolated from admin-curator-console) */}
      {(previewAgent || previewChef || previewPreparingStaff || previewCustomerUser) && (
        <div className="fixed inset-0 z-[130] bg-[#FFFFFF] overflow-y-auto">
          {previewAgent && (
            <DeliveryAgentPortal
              currentAgent={previewAgent}
              isAdminPreview={true}
              allRiders={deliveryAgents}
              onSwitchRider={setPreviewAgent}
              onExitPreview={() => setPreviewAgent(null)}
              onLogout={() => setPreviewAgent(null)}
              onBackToStore={() => {
                setPreviewAgent(null);
                onBackToStore();
              }}
            />
          )}

          {previewChef && (
            <KitchenDisplayPage
              currentChef={previewChef}
              isAdminPreview={true}
              allChefs={kitchenStaff}
              onSwitchChef={setPreviewChef}
              onExitPreview={() => setPreviewChef(null)}
              onLogout={() => setPreviewChef(null)}
              onBackToStore={() => {
                setPreviewChef(null);
                onBackToStore();
              }}
            />
          )}

          {previewPreparingStaff && (
            <PreparingDisplayPage
              currentStaff={previewPreparingStaff}
              isAdminPreview={true}
              allPrepStaff={preparingStaff}
              onSwitchPrepStaff={setPreviewPreparingStaff}
              onExitPreview={() => setPreviewPreparingStaff(null)}
              onBackToAdmin={() => setPreviewPreparingStaff(null)}
              onOpenStore={() => {
                setPreviewPreparingStaff(null);
                onBackToStore();
              }}
            />
          )}

          {previewCustomerUser && (() => {
            const uPhoneDigits = (previewCustomerUser.PHONE || '').replace(/\D/g, '').slice(-10);
            const uEmailClean = (previewCustomerUser.EMAIL || '').trim().toLowerCase();
            const allCombinedOrders = [...orders, ...archivedOrders];
            const seenIds = new Set<string>();
            const userMatchedOrders = allCombinedOrders.filter((ord) => {
              const key = ord.id || ord.orderId;
              if (!key || seenIds.has(key)) return false;
              const ordPhone = (ord.phone || '').replace(/\D/g, '').slice(-10);
              const ordEmail = (ord.customerEmail || '').trim().toLowerCase();
              const matched =
                (uPhoneDigits.length >= 10 && ordPhone === uPhoneDigits) ||
                (uEmailClean && ordEmail === uEmailClean) ||
                (ord as any).userId === previewCustomerUser.uid;
              if (matched) {
                seenIds.add(key);
                return true;
              }
              return false;
            });

            return (
              <CustomerProfileView
                isOpen={true}
                onClose={() => setPreviewCustomerUser(null)}
                previewProfile={previewCustomerUser}
                ordersCount={userMatchedOrders.length}
                likedCount={previewCustomerUser.likedItems?.length || 0}
                onOpenOrders={() => {
                  setPreviewCustomerUser(null);
                  setActiveTab('orders');
                }}
                onOpenLikedItems={() => {
                  setPreviewCustomerUser(null);
                  onBackToStore();
                }}
                onOpenAdminPanel={() => setPreviewCustomerUser(null)}
              />
            );
          })()}
        </div>
      )}
    </>
  );
};

export default AdminDashboard;
