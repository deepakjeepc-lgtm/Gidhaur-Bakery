import { BannerSettings, Order, Product } from '../types';
import { applyServerBannerSettings } from './bannerService';
import { mergeAndReconcileCatalog, saveProductsToIndexedDB } from './productService';
import { applyServerStaffSnapshot, applyServerRestaurantSettings } from './staffService';

type SyncEventHandlers = {
  onBannerSettings?: (settings: BannerSettings) => void;
  onOrdersUpdate?: (orders: Order[]) => void;
  onOrdersDeleted?: (payload: { deletedIds?: string[]; clearAll?: boolean }) => void;
  onSettingsUpdate?: (settings: any) => void;
  onProductsUpdate?: (products: Product[]) => void;
};

const subscribers: Set<SyncEventHandlers> = new Set();
let eventSource: EventSource | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempts = 0;

/**
 * Initializes real-time Server-Sent Events (SSE) connection to sync state across
 * simulator, mobile phones (e.g. iPhone), and any open client tabs.
 */
export function initLiveSync(): () => void {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
    return () => {};
  }

  if (eventSource && eventSource.readyState !== EventSource.CLOSED) {
    return () => {};
  }

  const connect = () => {
    try {
      if (eventSource) {
        eventSource.close();
      }

      eventSource = new EventSource('/api/sync/events');

      eventSource.onopen = () => {
        reconnectAttempts = 0;
      };

      // Initial full snapshot from server
      eventSource.addEventListener('init', (e: MessageEvent) => {
        try {
          const data = JSON.parse(e.data);
          if (data.bannerSettings) {
            applyServerBannerSettings(data.bannerSettings);
            subscribers.forEach((s) => s.onBannerSettings?.(data.bannerSettings));
          }
          if (Array.isArray(data.orders)) {
            subscribers.forEach((s) => s.onOrdersUpdate?.(data.orders));
          }
          if (data.settings && typeof data.settings === 'object' && Object.keys(data.settings).length > 0) {
            applyServerRestaurantSettings(data.settings);
            subscribers.forEach((s) => s.onSettingsUpdate?.(data.settings));
          }
          if (data.staff) {
            applyServerStaffSnapshot(data.staff);
          }
          if (Array.isArray(data.products) && data.products.length > 0) {
            const sanitized = mergeAndReconcileCatalog(data.products as Product[]);
            saveProductsToIndexedDB(sanitized).catch(() => {});
            window.dispatchEvent(new CustomEvent('swadeep_products_updated', { detail: sanitized }));
            subscribers.forEach((s) => s.onProductsUpdate?.(sanitized));
          }
        } catch (err) {
          console.warn('Error parsing sync init event:', err);
        }
      });

      // Real-time banner settings broadcast
      eventSource.addEventListener('banner_settings', (e: MessageEvent) => {
        try {
          const settings = JSON.parse(e.data) as BannerSettings;
          applyServerBannerSettings(settings);
          subscribers.forEach((s) => s.onBannerSettings?.(settings));
        } catch (err) {
          console.warn('Error parsing banner_settings sync event:', err);
        }
      });

      // Real-time orders broadcast
      eventSource.addEventListener('orders_update', (e: MessageEvent) => {
        try {
          const orders = JSON.parse(e.data) as Order[];
          subscribers.forEach((s) => s.onOrdersUpdate?.(orders));
        } catch (err) {
          console.warn('Error parsing orders_update sync event:', err);
        }
      });

      // Real-time order deletion broadcast
      eventSource.addEventListener('orders_deleted', (e: MessageEvent) => {
        try {
          const payload = JSON.parse(e.data);
          subscribers.forEach((s) => s.onOrdersDeleted?.(payload));
        } catch (err) {
          console.warn('Error parsing orders_deleted sync event:', err);
        }
      });

      // Real-time products & stock broadcast
      eventSource.addEventListener('products_update', (e: MessageEvent) => {
        try {
          const rawProducts = JSON.parse(e.data) as Product[];
          if (Array.isArray(rawProducts) && rawProducts.length > 0) {
            const sanitized = mergeAndReconcileCatalog(rawProducts);
            saveProductsToIndexedDB(sanitized).catch(() => {});
            window.dispatchEvent(new CustomEvent('swadeep_products_updated', { detail: sanitized }));
            subscribers.forEach((s) => s.onProductsUpdate?.(sanitized));
          }
        } catch (err) {
          console.warn('Error parsing products_update sync event:', err);
        }
      });

      // General settings broadcast
      eventSource.addEventListener('settings_update', (e: MessageEvent) => {
        try {
          const settings = JSON.parse(e.data);
          if (settings && typeof settings === 'object' && Object.keys(settings).length > 0) {
            applyServerRestaurantSettings(settings);
          }
          subscribers.forEach((s) => s.onSettingsUpdate?.(settings));
        } catch (err) {
          console.warn('Error parsing settings_update sync event:', err);
        }
      });

      // Real-time staff & admin accounts broadcast
      eventSource.addEventListener('staff_update', (e: MessageEvent) => {
        try {
          const staffData = JSON.parse(e.data);
          applyServerStaffSnapshot(staffData);
        } catch (err) {
          console.warn('Error parsing staff_update sync event:', err);
        }
      });

      eventSource.onerror = () => {
        if (eventSource) {
          eventSource.close();
          eventSource = null;
        }
        // Exponential backoff reconnection capped at 10s
        const delay = Math.min(10000, 1000 * Math.pow(1.5, reconnectAttempts++));
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connect, delay);
      };
    } catch (err) {
      console.warn('SSE connection initiation note:', err);
    }
  };

  connect();

  return () => {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
  };
}

/**
 * Register handler for real-time live sync events from the server
 */
export function subscribeToLiveSync(handlers: SyncEventHandlers): () => void {
  subscribers.add(handlers);
  return () => {
    subscribers.delete(handlers);
  };
}
