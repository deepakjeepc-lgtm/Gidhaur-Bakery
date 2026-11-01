const CACHE_NAME = 'gidhaur-bakery-pwa-v5';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png',
  '/icon-192.svg',
  '/icon-512.svg'
];

// Lightweight state persisted in Service Worker IndexedDB for APK / Background Sync fallback (0 Firestore reads)
const SW_DB_NAME = 'gidhaur_sw_notify_db';
const SW_STORE_NAME = 'sw_state';

function openSwDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SW_DB_NAME, 1);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(SW_STORE_NAME)) {
        db.createObjectStore(SW_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getSwState(key, fallback) {
  try {
    const db = await openSwDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(SW_STORE_NAME, 'readonly');
      const req = tx.objectStore(SW_STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result !== undefined ? req.result : fallback);
      req.onerror = () => resolve(fallback);
    });
  } catch {
    return fallback;
  }
}

async function setSwState(key, val) {
  try {
    const db = await openSwDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(SW_STORE_NAME, 'readwrite');
      tx.objectStore(SW_STORE_NAME).put(val, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {}
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cache) => {
          if (cache !== CACHE_NAME) {
            return caches.delete(cache);
          }
        })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);

  // CRITICAL: Never intercept or cache dev dependencies, Vite runtime, or API endpoints
  if (
    url.pathname.includes('/node_modules/') ||
    url.pathname.includes('/.vite/') ||
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/api/') ||
    url.searchParams.has('v') ||
    url.searchParams.has('t')
  ) {
    return;
  }

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).catch(() => {
        return caches.match('/index.html') || caches.match('/');
      })
    );
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((networkResponse) => {
        if (
          networkResponse &&
          networkResponse.status === 200 &&
          (url.pathname.startsWith('/assets/') ||
            url.pathname.endsWith('.png') ||
            url.pathname.endsWith('.jpg') ||
            url.pathname.endsWith('.svg') ||
            url.pathname.endsWith('.webp') ||
            url.hostname.includes('fonts.googleapis.com') ||
            url.hostname.includes('gstatic.com') ||
            url.hostname.includes('unsplash.com'))
        ) {
          const responseClone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseClone);
          });
        }
        return networkResponse;
      })
      .catch(() => {
        return caches.match(event.request);
      })
  );
});

// 1. Native Web Push Event Listener (Fires even when iPhone is locked or PWA / APK is completely closed!)
self.addEventListener('push', (event) => {
  let payload = {
    title: '🔔 Gidhaur Bakery Update',
    body: 'Tap to check your order status.',
    tag: 'gidhaur-order-alert',
    url: '/',
    vibrate: [500, 250, 500, 250, 500]
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = { ...payload, ...parsed };
      }
    } catch {
      try {
        const text = event.data.text();
        if (text) payload.body = text;
      } catch {}
    }
  }

  const notificationTitle = String(payload.title || '🔔 Gidhaur Bakery');
  const notificationData = {
    url: payload.url || '/',
    role: payload.role || 'customer',
    orderId: payload.orderId || ''
  };

  // CRITICAL FOR iOS SAFARI / APNs LOCK SCREEN:
  // Call self.registration.showNotification IMMEDIATELY without awaiting IndexedDB first!
  // On locked iPhones, iOS Data Protection can delay IndexedDB, causing WebKit to drop the push if showNotification is delayed.
  const showNotificationPromise = self.registration
    .showNotification(notificationTitle, {
      body: String(payload.body || 'Tap to view details.'),
      icon: '/apple-touch-icon.png',
      badge: '/icon-192.png',
      tag: String(payload.tag || `gidhaur-${Date.now()}`),
      renotify: true,
      silent: false,
      vibrate: payload.vibrate || [500, 250, 500, 250, 500],
      data: notificationData
    })
    .catch(() => {
      // Minimal iOS WebKit fallback if any advanced option is rejected
      return self.registration.showNotification(notificationTitle, {
        body: String(payload.body || 'Tap to view details.'),
        data: notificationData
      });
    });

  const sideEffectsPromise = (async () => {
    try {
      const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clientsList) {
        client.postMessage({
          type: 'SW_PUSH_RECEIVED',
          payload
        });
      }
    } catch {}

    try {
      if (payload.orderId && payload.status) {
        const notifiedStatuses = await getSwState('customerNotifiedStatuses', {});
        const list = notifiedStatuses[payload.orderId] || [];
        if (!list.includes(payload.status)) {
          notifiedStatuses[payload.orderId] = [...list, payload.status];
          await setSwState('customerNotifiedStatuses', notifiedStatuses);
        }
      }
      if (
        payload.orderId &&
        (payload.role === 'admin' ||
          payload.role === 'kitchen' ||
          payload.role === 'preparing' ||
          payload.role === 'delivery')
      ) {
        const adminSeen = await getSwState('adminNotifiedIds', []);
        const key = `${payload.role}-${payload.orderId}`;
        if (!adminSeen.includes(key) && !adminSeen.includes(payload.orderId)) {
          await setSwState('adminNotifiedIds', [...adminSeen.slice(-150), key, payload.orderId]);
        }
      }
    } catch {}
  })();

  event.waitUntil(Promise.all([showNotificationPromise, sideEffectsPromise]));
});

// Auto-renew subscription if iOS APNs / FCM rotates push token in the background
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        let newSub = event.newSubscription;
        if (!newSub && self.registration.pushManager) {
          const options = event.oldSubscription ? event.oldSubscription.options : { userVisibleOnly: true };
          if (options && options.applicationServerKey) {
            newSub = await self.registration.pushManager.subscribe(options);
          }
        }
        if (newSub) {
          const isAdminDevice = await getSwState('isAdminDevice', false);
          const staffRole = await getSwState('staffRole', '');
          const staffId = await getSwState('staffId', '');
          const trackedOrderIds = await getSwState('trackedOrderIds', []);
          const role = staffRole || (isAdminDevice ? 'admin' : 'customer');
          await fetch('/api/push/subscribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              subscription: newSub.toJSON ? newSub.toJSON() : newSub,
              role,
              staffId: staffId || '',
              orderIds: Array.isArray(trackedOrderIds) ? trackedOrderIds : []
            })
          });
        }
      } catch {}
    })()
  );
});

// 2. Background Order Status Check for APK WebViews & Background Sync (0 Firestore Reads - uses /api/orders)
async function checkOrdersInBackground() {
  try {
    const isAdminDevice = await getSwState('isAdminDevice', false);
    const staffRole = await getSwState('staffRole', '');
    const staffId = await getSwState('staffId', '');
    const trackedOrderIds = await getSwState('trackedOrderIds', []);
    if (!isAdminDevice && !staffRole && (!Array.isArray(trackedOrderIds) || trackedOrderIds.length === 0)) {
      return;
    }

    const res = await fetch('/api/orders', { cache: 'no-store' });
    if (!res.ok) return;
    const orders = await res.json();
    if (!Array.isArray(orders)) return;

    // A. Role-Wise Staff & Admin Alerts (Admin, Kitchen, Preparing, Delivery)
    if (isAdminDevice || staffRole) {
      const activeRole = staffRole || 'admin';
      const adminSeen = await getSwState('adminNotifiedIds', []);
      const seenSet = new Set(adminSeen);
      let updatedSeen = false;

      for (const ord of orders) {
        const ordId = String(ord.orderId || ord.id || '');
        if (!ordId) continue;

        if (activeRole === 'admin') {
          if (ord.status === 'pending' && !seenSet.has(ordId) && !seenSet.has(`admin-${ordId}`)) {
            seenSet.add(ordId);
            seenSet.add(`admin-${ordId}`);
            updatedSeen = true;
            await self.registration.showNotification(`🔔 New Order Received! #${ordId}`, {
              body: `${ord.customerName || 'Customer'} placed an order for ₹${ord.totalAmount || 0}. Tap to view & accept.`,
              icon: '/icon-192.png',
              badge: '/icon-192.png',
              tag: `admin-order-${ordId}`,
              renotify: true,
              requireInteraction: true,
              vibrate: [500, 250, 500, 250, 500],
              data: { url: '/#admin', role: 'admin', orderId: ordId }
            });
          } else if (ord.cancellationStatus === 'requested' && ord.status !== 'rejected' && !seenSet.has(`cancel-${ordId}`)) {
            seenSet.add(`cancel-${ordId}`);
            updatedSeen = true;
            await self.registration.showNotification(`⚠️ Cancellation Request #${ordId}`, {
              body: `${ord.customerName || 'Customer'} requested to cancel order #${ordId}. Tap to review.`,
              icon: '/icon-192.png',
              badge: '/icon-192.png',
              tag: `admin-cancel-${ordId}`,
              renotify: true,
              requireInteraction: true,
              vibrate: [500, 250, 500],
              data: { url: '/#admin', role: 'admin', orderId: ordId }
            });
          }
        } else if (activeRole === 'kitchen') {
          const isKitchenOrder =
            (ord.status === 'accepted' || ord.status === 'preparing') &&
            ord.kitchenStatus !== 'ready' &&
            ord.kitchenStatus !== 'not_required';
          const key = `kitchen-${ordId}`;
          if (isKitchenOrder && !seenSet.has(key)) {
            seenSet.add(key);
            updatedSeen = true;
            await self.registration.showNotification(`👨‍🍳 New Kitchen Order! #${ordId}`, {
              body: `Order #${ordId} is ready for kitchen preparation.`,
              icon: '/icon-192.png',
              badge: '/icon-192.png',
              tag: `kitchen-order-${ordId}`,
              renotify: true,
              requireInteraction: true,
              vibrate: [500, 250, 500, 250, 500],
              data: { url: '/#admin', role: 'kitchen', orderId: ordId }
            });
          }
        } else if (activeRole === 'preparing') {
          const isPrepOrder =
            (ord.status === 'accepted' || ord.status === 'preparing') &&
            ord.preparingStatus === 'preparing';
          const key = `preparing-${ordId}`;
          if (isPrepOrder && !seenSet.has(key)) {
            seenSet.add(key);
            updatedSeen = true;
            await self.registration.showNotification(`📦 New Packing Order! #${ordId}`, {
              body: `Order #${ordId} is ready for preparing & packing station.`,
              icon: '/icon-192.png',
              badge: '/icon-192.png',
              tag: `preparing-order-${ordId}`,
              renotify: true,
              requireInteraction: true,
              vibrate: [500, 250, 500, 250, 500],
              data: { url: '/#admin', role: 'preparing', orderId: ordId }
            });
          }
        } else if (activeRole === 'delivery') {
          const matchesRider = !ord.assignedAgentId || !staffId || ord.assignedAgentId === staffId;
          const isDeliveryOrder =
            matchesRider &&
            (ord.status === 'out_for_delivery' || Boolean(ord.assignedAgentId && ord.status !== 'delivered' && ord.status !== 'rejected'));
          const key = `delivery-${ordId}`;
          if (isDeliveryOrder && !seenSet.has(key)) {
            seenSet.add(key);
            updatedSeen = true;
            await self.registration.showNotification(`🛵 Delivery Order Assigned! #${ordId}`, {
              body: `Order #${ordId} for ${ord.customerName || 'Customer'} (₹${ord.totalAmount || 0}) is ready for delivery.`,
              icon: '/icon-192.png',
              badge: '/icon-192.png',
              tag: `delivery-order-${ordId}`,
              renotify: true,
              requireInteraction: true,
              vibrate: [500, 250, 500, 250, 500],
              data: { url: '/#admin', role: 'delivery', orderId: ordId }
            });
          }
        }
      }

      if (updatedSeen) {
        await setSwState('adminNotifiedIds', Array.from(seenSet).slice(-150));
      }
    }

    // B. Customer Order Status Progress Alerts
    if (Array.isArray(trackedOrderIds) && trackedOrderIds.length > 0) {
      const trackedSet = new Set(trackedOrderIds.map((id) => String(id).toLowerCase()));
      const notifiedStatuses = await getSwState('customerNotifiedStatuses', {});
      let statusChanged = false;

      for (const ord of orders) {
        const ordId = String(ord.orderId || ord.id || '');
        const cleanId = ordId.toLowerCase();
        if (!ordId || !trackedSet.has(cleanId)) continue;

        const status = ord.status;
        const already = notifiedStatuses[ordId] || [];
        if (already.includes(status)) continue;

        let title = '';
        let body = '';
        if (status === 'accepted') {
          title = `🎉 Order Confirmed! #${ordId}`;
          body = `Gidhaur Bakery accepted your order. Kitchen preparation will begin shortly!`;
        } else if (status === 'preparing') {
          title = `👨‍🍳 Fresh in the Kitchen! #${ordId}`;
          body = `Your delicious items are now being baked and prepared fresh.`;
        } else if (status === 'out_for_delivery') {
          title = `🛵 Out For Delivery! #${ordId}`;
          body = `Your order is on the way! Delivery rider is en route to your address.`;
        } else if (status === 'delivered') {
          title = `✅ Order Delivered! #${ordId}`;
          body = `Your order from Gidhaur Bakery has been delivered. Enjoy your treats!`;
        } else if (status === 'rejected') {
          title = `⚠️ Order Update #${ordId}`;
          body = `Your order #${ordId} was declined or cancelled. Tap to view details.`;
        }

        if (title) {
          notifiedStatuses[ordId] = [...already, status];
          statusChanged = true;
          await self.registration.showNotification(title, {
            body,
            icon: '/icon-192.png',
            badge: '/icon-192.png',
            tag: `customer-order-${ordId}-${status}`,
            renotify: true,
            requireInteraction: true,
            vibrate: [300, 150, 300],
            data: { url: '/#track', role: 'customer', orderId: ordId }
          });
        }
      }

      if (statusChanged) {
        await setSwState('customerNotifiedStatuses', notifiedStatuses);
      }
    }
  } catch {}
}

self.addEventListener('sync', (event) => {
  if (event.tag === 'gidhaur-order-sync') {
    event.waitUntil(checkOrdersInBackground());
  }
});

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'gidhaur-order-periodic-sync') {
    event.waitUntil(checkOrdersInBackground());
  }
});

// Receive state sync from foreground app (Admin/Staff role, tracked customer orders, already-notified statuses)
self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'SYNC_SW_NOTIFICATION_STATE') {
    event.waitUntil(
      (async () => {
        if (typeof data.isAdminDevice === 'boolean') {
          await setSwState('isAdminDevice', data.isAdminDevice);
        }
        if (typeof data.staffRole === 'string') {
          await setSwState('staffRole', data.staffRole);
        }
        if (typeof data.staffId === 'string') {
          await setSwState('staffId', data.staffId);
        }
        if (Array.isArray(data.trackedOrderIds)) {
          await setSwState('trackedOrderIds', data.trackedOrderIds);
        }
        if (Array.isArray(data.adminNotifiedIds)) {
          const existing = await getSwState('adminNotifiedIds', []);
          const merged = Array.from(new Set([...existing, ...data.adminNotifiedIds])).slice(-150);
          await setSwState('adminNotifiedIds', merged);
        }
        if (data.customerNotifiedStatuses && typeof data.customerNotifiedStatuses === 'object') {
          const existing = await getSwState('customerNotifiedStatuses', {});
          const merged = { ...existing, ...data.customerNotifiedStatuses };
          await setSwState('customerNotifiedStatuses', merged);
        }
      })()
    );
  } else if (data.type === 'CHECK_ORDERS_NOW') {
    event.waitUntil(checkOrdersInBackground());
  }
});

// Handle notification tap / click from lock screen or status bar
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const urlToOpen = event.notification.data?.url || '/';
  const role = event.notification.data?.role || '';
  const orderId = event.notification.data?.orderId || '';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          client.postMessage({
            type: 'NAVIGATE_FROM_NOTIFICATION',
            url: urlToOpen,
            role,
            orderId
          });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(urlToOpen);
      }
    })
  );
});
