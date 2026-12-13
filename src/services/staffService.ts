import { doc, serverTimestamp } from 'firebase/firestore';
import { db, normalizeToFirebaseEmail } from '../firebase/config';
import {
  DeliveryAgent,
  KitchenStaff,
  PreparingStaff,
  RestaurantSettings,
  StaffRole,
  StaffSession,
} from '../types';
import { guardedGetDoc } from './firestoreReadGuard';
import { guardedSetDoc } from './firestoreWriteGuard';
import { getSessionCached, setSessionCached, invalidateSessionCache } from './sessionCache';
import {
  getCachedRegisteredUsers,
  fetchAllRegisteredUsers,
  deriveRoleStaffFromRegisteredUsers,
  CustomerProfileData,
} from '../components/customerUserHelper';

export const DEFAULT_STORE_PHONE = '7488601665';

export function sanitizeStorePhone(raw?: string): string {
  const trimmed = String(raw || '').trim();
  const digits = trimmed.replace(/\D/g, '');
  if (
    !digits ||
    /^0+$/.test(digits) ||
    digits === '9876543210' ||
    digits === '919876543210'
  ) {
    return DEFAULT_STORE_PHONE;
  }
  return trimmed;
}

export const DEFAULT_SETTINGS: RestaurantSettings = {
  enableOnlinePayment: true,
  upiId: 'gidhaurbakery@upi',
  upiPayeeName: 'Gidhaur Bakery',
  restaurantName: 'Gidhaur Bakery',
  contactPhone: DEFAULT_STORE_PHONE,
  address: 'Main Market, Gidhaur',
  openingHours: '08:00 AM - 10:30 PM (Everyday)',
  isStoreOpen: true,
  minOrderAmount: 99,
  defaultPrepTimeMinutes: 15,
  homeCardShape: 'rounded',
  websiteTitle: 'Gidhaur Bakery',
  websiteTagline: 'Freshly Baked Every Morning with Premium Love',
  websiteDescription:
    'Order freshly baked artisan cakes, hot pizzas, gourmet burgers, snacks and beverages with lightning-fast delivery in Gidhaur.',
  faviconUrl: '/assets/aistudio/image_30a8e70a.png',
  searchLogoUrl: '/assets/aistudio/image_30a8e70a.png',
  headerLogoUrl: '/assets/aistudio/image_30a8e70a.png',
  pwaIconUrl: '/assets/aistudio/image_30a8e70a.png',
  freeDeliveryRadiusKm: 5,
  tier1MaxKm: 6,
  tier1Fee: 20,
  tier2MaxKm: 8,
  tier2Fee: 20,
  beyondTier2PerKmFee: 0,
  restaurantLat: 25.6127,
  restaurantLng: 85.124,
  festivalMode: {
    isEnabled: false,
    activeFestival: 'diwali',
    showConfettiCelebration: true,
    ambientDecorEnabled: true,
  },
  fssaiLicenseNumber: '20426191000010',
  isEmailMandatory: false,
  enableEmailNotifications: true,
  senderEmail: '',
  senderEmailPassword: '',
  senderName: 'Gidhaur Bakery',
  emailEventToggles: {
    notifyOrderPlaced: false,
    notifyOrderConfirmed: true,
    notifyKitchenSent: false,
    notifyOutForDelivery: true,
    notifyDelivered: true,
    notifyCancellationAccepted: true,
    notifyCancellationDeclined: true,
  },
  whatsappFallbackEnabled: false,
  rewardRules: {
    enabled: true,
    cashbackPercent: 5,
    welcomeBonusCoins: 50,
    firstOrderBonusMultiplier: 2,
    birthdayBonusCoins: 150,
    minOrderForRedeem: 300,
    maxRedeemPercent: 30,
    coinExpiryDays: 90,
  },
};

export const INITIAL_DELIVERY_AGENTS: DeliveryAgent[] = [];
export const INITIAL_KITCHEN_STAFF: KitchenStaff[] = [];
export const INITIAL_PREPARING_STAFF: PreparingStaff[] = [];

const STORAGE_KEYS = {
  SETTINGS: 'swadeep_restaurant_settings',
  ACTIVE_STAFF_SESSION: 'swadeep_active_staff_session',
};

export interface AdminAccount {
  id: string;
  name: string;
  email: string;
  authEmail?: string;
  firebaseUid?: string;
  hasLoggedInOnce?: boolean;
  firstLoginAt?: string;
  password?: string;
  role: 'master_admin' | 'admin' | 'manager';
  phone?: string;
  createdAt: string;
}

export const INITIAL_ADMIN_ACCOUNTS: AdminAccount[] = [];

// Purge any legacy staff localStorage & IndexedDB keys on module load so stale records (e.g. "AMIT") never appear
function purgeLegacyLocalStaffCache(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem('swadeep_delivery_agents');
    localStorage.removeItem('swadeep_delivery_agents_v2');
    localStorage.removeItem('swadeep_kitchen_staff');
    localStorage.removeItem('swadeep_kitchen_staff_v1');
    localStorage.removeItem('swadeep_preparing_staff');
    localStorage.removeItem('swadeep_preparing_staff_v1');
    localStorage.removeItem('gidhaur_admin_accounts');
    invalidateSessionCache('delivery_agents').catch(() => {});
    invalidateSessionCache('kitchen_staff').catch(() => {});
    invalidateSessionCache('preparing_staff').catch(() => {});
    invalidateSessionCache('admin_accounts').catch(() => {});
  } catch {}
}

purgeLegacyLocalStaffCache();

export function isHardcodedStaff(_staff: { id?: string; email?: string } | null | undefined): boolean {
  return false;
}

export async function seedStaffIfEmpty(): Promise<void> {
  return;
}

export async function syncStaffToBackend(): Promise<void> {
  return;
}

/**
 * Resolves live Delivery Riders directly from Registered Users (role === 'rider')
 */
export function getLocalDeliveryAgents(): DeliveryAgent[] {
  return deriveRoleStaffFromRegisteredUsers(getCachedRegisteredUsers()).deliveryAgents;
}

/**
 * Resolves live Kitchen Staff directly from Registered Users (role === 'kitchen')
 */
export function getLocalKitchenStaff(): KitchenStaff[] {
  return deriveRoleStaffFromRegisteredUsers(getCachedRegisteredUsers()).kitchenStaff;
}

/**
 * Resolves live Preparing Staff directly from Registered Users (role === 'prep')
 */
export function getLocalPreparingStaff(): PreparingStaff[] {
  return deriveRoleStaffFromRegisteredUsers(getCachedRegisteredUsers()).preparingStaff;
}

export function getLocalAdminAccounts(): AdminAccount[] {
  return [];
}

/**
 * Subscribes to Delivery Riders sourced strictly from the User tab (role === 'rider').
 * Uses in-memory/localStorage cache first (0ms), and only fetches users once if cache is empty.
 */
export function subscribeToDeliveryAgents(callback: (agents: DeliveryAgent[]) => void): () => void {
  const cachedUsers = getCachedRegisteredUsers();
  callback(deriveRoleStaffFromRegisteredUsers(cachedUsers).deliveryAgents);

  if (cachedUsers.length === 0) {
    fetchAllRegisteredUsers()
      .then((users) => {
        callback(deriveRoleStaffFromRegisteredUsers(users).deliveryAgents);
      })
      .catch(() => {});
  }

  const handleUsersUpdated = (e: Event) => {
    const detail = (e as CustomEvent<CustomerProfileData[]>).detail;
    const users = Array.isArray(detail) ? detail : getCachedRegisteredUsers();
    callback(deriveRoleStaffFromRegisteredUsers(users).deliveryAgents);
  };

  window.addEventListener('swadeep_registered_users_updated', handleUsersUpdated);
  return () => {
    window.removeEventListener('swadeep_registered_users_updated', handleUsersUpdated);
  };
}

/**
 * Subscribes to Kitchen Staff sourced strictly from the User tab (role === 'kitchen').
 */
export function subscribeToKitchenStaff(callback: (staff: KitchenStaff[]) => void): () => void {
  const cachedUsers = getCachedRegisteredUsers();
  callback(deriveRoleStaffFromRegisteredUsers(cachedUsers).kitchenStaff);

  if (cachedUsers.length === 0) {
    fetchAllRegisteredUsers()
      .then((users) => {
        callback(deriveRoleStaffFromRegisteredUsers(users).kitchenStaff);
      })
      .catch(() => {});
  }

  const handleUsersUpdated = (e: Event) => {
    const detail = (e as CustomEvent<CustomerProfileData[]>).detail;
    const users = Array.isArray(detail) ? detail : getCachedRegisteredUsers();
    callback(deriveRoleStaffFromRegisteredUsers(users).kitchenStaff);
  };

  window.addEventListener('swadeep_registered_users_updated', handleUsersUpdated);
  return () => {
    window.removeEventListener('swadeep_registered_users_updated', handleUsersUpdated);
  };
}

/**
 * Subscribes to Preparing Staff sourced strictly from the User tab (role === 'prep').
 */
export function subscribeToPreparingStaff(callback: (staff: PreparingStaff[]) => void): () => void {
  const cachedUsers = getCachedRegisteredUsers();
  callback(deriveRoleStaffFromRegisteredUsers(cachedUsers).preparingStaff);

  if (cachedUsers.length === 0) {
    fetchAllRegisteredUsers()
      .then((users) => {
        callback(deriveRoleStaffFromRegisteredUsers(users).preparingStaff);
      })
      .catch(() => {});
  }

  const handleUsersUpdated = (e: Event) => {
    const detail = (e as CustomEvent<CustomerProfileData[]>).detail;
    const users = Array.isArray(detail) ? detail : getCachedRegisteredUsers();
    callback(deriveRoleStaffFromRegisteredUsers(users).preparingStaff);
  };

  window.addEventListener('swadeep_registered_users_updated', handleUsersUpdated);
  return () => {
    window.removeEventListener('swadeep_registered_users_updated', handleUsersUpdated);
  };
}

export function matchesStaffIdentity(
  record: { id?: string; email?: string; authEmail?: string; phone?: string } | null | undefined,
  inputId: string
): boolean {
  if (!record) return false;
  const cleanInput = String(inputId || '').trim().toLowerCase();
  if (!cleanInput) return false;
  const normInputEmail = normalizeToFirebaseEmail(cleanInput);
  const recEmail = String(record.email || '').trim().toLowerCase();
  const recAuthEmail = String(record.authEmail || normalizeToFirebaseEmail(recEmail)).toLowerCase();
  const recId = String(record.id || '').trim().toLowerCase();
  const recPhone = String(record.phone || '').replace(/\D/g, '');
  const inputDigits = cleanInput.replace(/\D/g, '');

  if (recEmail && recEmail === cleanInput) return true;
  if (recAuthEmail && (recAuthEmail === cleanInput || recAuthEmail === normInputEmail)) return true;
  if (recEmail && recEmail.split('@')[0] === cleanInput) return true;
  if (recAuthEmail && recAuthEmail.split('@')[0] === cleanInput.split('@')[0]) return true;
  if (recId && recId === cleanInput) return true;
  if (recPhone && inputDigits.length >= 10 && recPhone.slice(-10) === inputDigits.slice(-10)) return true;
  return false;
}

export function resolveStaffSessionByIdentity(
  inputId: string,
  _inputPassword?: string
): {
  session: StaffSession;
  authEmail: string;
  hasLoggedInOnce?: boolean;
  storedPassword?: string;
} | null {
  const { deliveryAgents, kitchenStaff, preparingStaff } = deriveRoleStaffFromRegisteredUsers(
    getCachedRegisteredUsers()
  );

  const matchedAgent = deliveryAgents.find((a) => matchesStaffIdentity(a, inputId));
  if (matchedAgent) {
    return {
      session: {
        role: 'delivery',
        data: {
          id: matchedAgent.id,
          name: matchedAgent.name,
          email: matchedAgent.email,
          phone: matchedAgent.phone,
          profilePhoto: matchedAgent.profilePhoto,
          bannerPhoto: matchedAgent.bannerPhoto,
          vehicleType: matchedAgent.vehicleType,
          vehicleNumber: matchedAgent.vehicleNumber,
        },
      },
      authEmail: normalizeToFirebaseEmail(matchedAgent.email),
      hasLoggedInOnce: true,
    };
  }

  const matchedChef = kitchenStaff.find((s) => matchesStaffIdentity(s, inputId));
  if (matchedChef) {
    return {
      session: {
        role: 'kitchen',
        data: {
          id: matchedChef.id,
          name: matchedChef.name,
          email: matchedChef.email,
          phone: matchedChef.phone,
          profilePhoto: matchedChef.profilePhoto,
          bannerPhoto: matchedChef.bannerPhoto,
        },
      },
      authEmail: normalizeToFirebaseEmail(matchedChef.email),
      hasLoggedInOnce: true,
    };
  }

  const matchedPrep = preparingStaff.find((s) => matchesStaffIdentity(s, inputId));
  if (matchedPrep) {
    return {
      session: {
        role: 'preparing',
        data: {
          id: matchedPrep.id,
          name: matchedPrep.name,
          email: matchedPrep.email,
          phone: matchedPrep.phone,
          profilePhoto: matchedPrep.profilePhoto,
          bannerPhoto: matchedPrep.bannerPhoto,
        },
      },
      authEmail: normalizeToFirebaseEmail(matchedPrep.email),
      hasLoggedInOnce: true,
    };
  }

  return null;
}

export async function markAccountLoggedInOnce(
  _role: StaffRole,
  _accountId: string,
  _accountEmail: string
): Promise<void> {
  return;
}

export function applyServerStaffSnapshot(_serverStaff: any): void {
  // No-op: Staff roles are managed exclusively via Registered Users in the User tab
}

function extractSettingsTimestampMs(data?: any): number {
  if (!data || typeof data !== 'object') return 0;
  if (typeof data.settingsUpdatedAtMs === 'number' && !isNaN(data.settingsUpdatedAtMs)) {
    return data.settingsUpdatedAtMs;
  }
  if (data.updatedAt) {
    if (typeof data.updatedAt?.toMillis === 'function') {
      return data.updatedAt.toMillis();
    }
    if (typeof data.updatedAt?.seconds === 'number') {
      return data.updatedAt.seconds * 1000;
    }
    const parsed = Date.parse(String(data.updatedAt));
    if (!isNaN(parsed)) return parsed;
  }
  return 0;
}

function persistNormalizedSettingsLocally(rawData: Partial<RestaurantSettings>): RestaurantSettings {
  const prev = getLocalRestaurantSettings();
  const prevTs = extractSettingsTimestampMs(prev);
  const incomingTs = extractSettingsTimestampMs(rawData);

  // Never let an older snapshot overwrite a newer settings snapshot
  if (prevTs > 0 && incomingTs > 0 && incomingTs < prevTs) {
    return prev;
  }

  const merged: RestaurantSettings = {
    ...DEFAULT_SETTINGS,
    ...prev,
    ...rawData,
    contactPhone: sanitizeStorePhone(rawData.contactPhone ?? prev.contactPhone),
    settingsUpdatedAtMs: Math.max(prevTs, incomingTs) || prev.settingsUpdatedAtMs,
  };
  try {
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(merged));
    if (typeof merged.whatsappFallbackEnabled === 'boolean') {
      if (merged.whatsappFallbackEnabled) {
        localStorage.setItem('swadeep_quota_test_mode', 'true');
      } else {
        localStorage.removeItem('swadeep_quota_test_mode');
      }
      window.dispatchEvent(
        new CustomEvent('swadeep_quota_status_changed', {
          detail: { testMode: merged.whatsappFallbackEnabled },
        })
      );
    }
  } catch {}
  return merged;
}

export function applyServerRestaurantSettings(incoming: Partial<RestaurantSettings>): RestaurantSettings | null {
  if (!incoming || typeof incoming !== 'object' || Object.keys(incoming).length === 0) {
    return null;
  }
  const merged = persistNormalizedSettingsLocally(incoming);
  setSessionCached('restaurant_settings', merged);
  try {
    window.dispatchEvent(new CustomEvent('swadeep_settings_updated'));
  } catch {}
  return merged;
}

export async function refreshRestaurantSettingsLive(): Promise<RestaurantSettings> {
  let latest: RestaurantSettings = getLocalRestaurantSettings();

  const [serverResult, firestoreResult] = await Promise.allSettled([
    (async () => {
      const res = await fetch('/api/settings', { cache: 'no-store' });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const serverData = await res.json();
        if (serverData && typeof serverData === 'object' && Object.keys(serverData).length > 0) {
          return serverData as Partial<RestaurantSettings>;
        }
      }
      return null;
    })(),
    (async () => {
      const snapshot = await guardedGetDoc(doc(db, 'settings', 'restaurant'), 'staffService.refreshSettingsLive');
      if (snapshot.exists()) {
        return snapshot.data() as Partial<RestaurantSettings>;
      }
      return null;
    })(),
  ]);

  const candidates: Partial<RestaurantSettings>[] = [];
  if (serverResult.status === 'fulfilled' && serverResult.value) {
    candidates.push(serverResult.value);
  }
  if (firestoreResult.status === 'fulfilled' && firestoreResult.value) {
    candidates.push(firestoreResult.value);
  }

  // Sort oldest -> newest so the freshest snapshot always wins
  candidates.sort((a, b) => extractSettingsTimestampMs(a) - extractSettingsTimestampMs(b));
  for (const cand of candidates) {
    const applied = applyServerRestaurantSettings(cand);
    if (applied) latest = applied;
  }

  return latest;
}

// Settings (UPI ID, Fallback WhatsApp, etc.) with fast 30s cache + live /api/settings & Firestore sync
export function subscribeToRestaurantSettings(callback: (settings: RestaurantSettings) => void): () => void {
  callback(getLocalRestaurantSettings());

  const handleUpdate = () => {
    callback(getLocalRestaurantSettings());
  };
  window.addEventListener('swadeep_settings_updated', handleUpdate);

  // Instant /api/settings check (0 Firestore reads when Express server is running)
  if (typeof fetch !== 'undefined') {
    fetch('/api/settings', { cache: 'no-store' })
      .then((res) => {
        const ct = res.headers.get('content-type') || '';
        return res.ok && ct.includes('application/json') ? res.json() : null;
      })
      .then((serverData) => {
        if (serverData && typeof serverData === 'object' && Object.keys(serverData).length > 0) {
          const applied = applyServerRestaurantSettings(serverData);
          if (applied) callback(applied);
        }
      })
      .catch(() => {});
  }

  // Short 30-second cache for Firestore settings/restaurant so Admin toggle changes reach all devices rapidly
  getSessionCached<RestaurantSettings>('restaurant_settings', 30 * 1000).then((cached) => {
    if (cached) {
      callback({ ...cached, contactPhone: sanitizeStorePhone(cached.contactPhone) });
      return;
    }
    guardedGetDoc(doc(db, 'settings', 'restaurant'), 'staffService.restaurantSettings')
      .then((snapshot) => {
        if (snapshot.exists()) {
          const rawData = snapshot.data() as RestaurantSettings;
          const data = persistNormalizedSettingsLocally(rawData);
          setSessionCached('restaurant_settings', data);
          callback(data);
        }
      })
      .catch((error) => {
        console.warn('Restaurant settings fetch note (using local cache):', error?.message || error);
      });
  });

  return () => {
    window.removeEventListener('swadeep_settings_updated', handleUpdate);
  };
}

export function getLocalRestaurantSettings(): RestaurantSettings {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    if (data) {
      const parsed = JSON.parse(data) as RestaurantSettings;
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        contactPhone: sanitizeStorePhone(parsed.contactPhone),
      };
    }
    return DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function saveRestaurantSettings(settings: RestaurantSettings): Promise<void> {
  const nowMs = settings.settingsUpdatedAtMs || Date.now();
  const sanitizedSettings: RestaurantSettings = {
    ...settings,
    contactPhone: sanitizeStorePhone(settings.contactPhone),
    senderEmailPassword: settings.senderEmailPassword ? '••••••••' : '',
    settingsUpdatedAtMs: nowMs,
  };
  localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(sanitizedSettings));
  if (typeof sanitizedSettings.whatsappFallbackEnabled === 'boolean') {
    if (sanitizedSettings.whatsappFallbackEnabled) {
      localStorage.setItem('swadeep_quota_test_mode', 'true');
    } else {
      localStorage.removeItem('swadeep_quota_test_mode');
    }
  }
  setSessionCached('restaurant_settings', sanitizedSettings);
  try {
    window.dispatchEvent(new CustomEvent('swadeep_settings_updated'));
    window.dispatchEvent(
      new CustomEvent('swadeep_quota_status_changed', {
        detail: { testMode: Boolean(sanitizedSettings.whatsappFallbackEnabled) },
      })
    );
  } catch {}
  try {
    await guardedSetDoc(
      doc(db, 'settings', 'restaurant'),
      {
        ...sanitizedSettings,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
      'staffService.saveRestaurantSettings'
    );
  } catch (err) {
    console.debug('Direct local save for settings:', err);
  }
}

// Staff Session Management (Rider / Kitchen / Preparing / Admin)
export function getSavedStaffSession(): StaffSession | null {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.ACTIVE_STAFF_SESSION);
    if (!data) return null;
    return JSON.parse(data) as StaffSession;
  } catch {
    return null;
  }
}

export function saveStaffSession(session: StaffSession | null): void {
  try {
    if (session) {
      localStorage.setItem(STORAGE_KEYS.ACTIVE_STAFF_SESSION, JSON.stringify(session));
    } else {
      localStorage.removeItem(STORAGE_KEYS.ACTIVE_STAFF_SESSION);
    }
  } catch {}
}

export function clearStaffSession(): void {
  try {
    localStorage.removeItem(STORAGE_KEYS.ACTIVE_STAFF_SESSION);
  } catch {}
}
