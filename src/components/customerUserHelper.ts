import {
  doc,
  collection,
  serverTimestamp,
  deleteField,
} from 'firebase/firestore';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile,
  User as FirebaseUser,
} from 'firebase/auth';
import { db, auth, provisionFirebaseAccount } from '../firebase/config';
import { guardedGetDoc, guardedGetDocs } from '../services/firestoreReadGuard';
import { guardedSetDoc, guardedDeleteDoc } from '../services/firestoreWriteGuard';
import { getCachedUserPresets } from './admin/userPresetsHelper';
import {
  saveStaffSession,
  markAccountLoggedInOnce,
  getLocalRestaurantSettings,
  saveRestaurantSettings,
} from '../services/staffService';
import { saveStaffAuthToken, clearStaffAuthToken } from '../utils/securityClient';
import {
  StaffSession,
  DeliveryAgent,
  KitchenStaff,
  PreparingStaff,
  RewardRulesConfig,
  PointTransaction,
  PointHistoryType,
  Order,
  RestaurantSettings,
} from '../types';
import {
  removeGuestByPhone,
  getLocalCustomerEmails,
  normalizeTenDigitPhone,
  creditGuestPendingPoints,
} from '../services/customerEmailService';

export type UserAccountRole = 'user' | 'admin' | 'rider' | 'kitchen' | 'prep';

export interface SavedCustomerAddress {
  id: string;
  label: 'Home' | 'Work' | 'Other' | string;
  customerName: string;
  phone: string;
  address: string;
  email?: string;
  notes?: string;
  isDefault?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface CustomerProfileData {
  uid: string;
  NAME: string;
  PHONE: string;
  EMAIL: string;
  role?: UserAccountRole;
  vehicleType?: string;
  vehicleNumber?: string;
  'NEWEST ADDRESS': string;
  'LAST ORDER': any | null;
  profilePhoto: string;
  bannerPhoto: string;
  phoneVerified?: boolean;
  // Loyalty & Reward Coins System (1 Coin = ₹1)
  rewardPoints?: number;
  lifetimePoints?: number;
  lastPointsEarnedAt?: string;
  birthDate?: string;
  pointHistory?: PointTransaction[];
  savedAddresses?: SavedCustomerAddress[];
  createdAt?: any;
  updatedAt?: any;
}

export const DEFAULT_COIN_IMAGE_SRC = '/assets/aistudio/coin_c4b018a7.png';
export const DEFAULT_WALLET_TITLE = 'GB Coin Wallet';
export const DEFAULT_WALLET_BANNER =
  'linear-gradient(135deg, #FEF3C7 0%, #FDE68A 45%, #F59E0B 100%)';

export const DEFAULT_REWARD_RULES: RewardRulesConfig = {
  enabled: true,
  cashbackPercent: 5,
  welcomeBonusCoins: 50,
  firstOrderBonusMultiplier: 2,
  birthdayBonusCoins: 150,
  minOrderForRedeem: 300,
  maxRedeemPercent: 30,
  coinExpiryDays: 90,
  coinImageUrl: DEFAULT_COIN_IMAGE_SRC,
  walletTitle: DEFAULT_WALLET_TITLE,
  walletBannerUrl: DEFAULT_WALLET_BANNER,
  walletBanners: [
    DEFAULT_WALLET_BANNER,
    'linear-gradient(135deg, #FFE4E6 0%, #FECDD3 50%, #FED7AA 100%)',
    'linear-gradient(135deg, #DBEAFE 0%, #E0E7FF 50%, #F3E8FF 100%)',
    'linear-gradient(135deg, #D1FAE5 0%, #A7F3D0 50%, #E0E7FF 100%)',
  ],
};

export function getRewardRules(settingsOverride?: RestaurantSettings | null): RewardRulesConfig {
  const src = settingsOverride?.rewardRules || getLocalRestaurantSettings()?.rewardRules;
  if (!src || typeof src !== 'object') {
    return { ...DEFAULT_REWARD_RULES };
  }
  const customBanners = Array.isArray(src.walletBanners) && src.walletBanners.length > 0
    ? src.walletBanners.filter((b) => typeof b === 'string' && b.trim().length > 0).slice(0, 50)
    : DEFAULT_REWARD_RULES.walletBanners;
  const activeWalletBanner =
    typeof src.walletBannerUrl === 'string' && src.walletBannerUrl.trim()
      ? src.walletBannerUrl.trim()
      : customBanners?.[0] || DEFAULT_WALLET_BANNER;
  const cleanTitle =
    typeof src.walletTitle === 'string' && src.walletTitle.trim()
      ? src.walletTitle.trim()
      : DEFAULT_WALLET_TITLE;

  return {
    enabled: src.enabled !== false,
    cashbackPercent: Math.max(0, Math.min(100, Number(src.cashbackPercent ?? DEFAULT_REWARD_RULES.cashbackPercent))),
    welcomeBonusCoins: Math.max(0, Math.min(100, Number(src.welcomeBonusCoins ?? DEFAULT_REWARD_RULES.welcomeBonusCoins))),
    firstOrderBonusMultiplier: Math.max(1, Math.min(10, Number(src.firstOrderBonusMultiplier ?? DEFAULT_REWARD_RULES.firstOrderBonusMultiplier))),
    birthdayBonusCoins: Math.max(0, Math.min(1000, Number(src.birthdayBonusCoins ?? DEFAULT_REWARD_RULES.birthdayBonusCoins))),
    minOrderForRedeem: Math.max(0, Number(src.minOrderForRedeem ?? DEFAULT_REWARD_RULES.minOrderForRedeem)),
    maxRedeemPercent: Math.max(1, Math.min(100, Number(src.maxRedeemPercent ?? DEFAULT_REWARD_RULES.maxRedeemPercent))),
    coinExpiryDays: Math.max(1, Math.min(3650, Number(src.coinExpiryDays ?? DEFAULT_REWARD_RULES.coinExpiryDays))),
    coinImageUrl: typeof src.coinImageUrl === 'string' && src.coinImageUrl.trim() ? src.coinImageUrl.trim() : DEFAULT_COIN_IMAGE_SRC,
    walletTitle: cleanTitle,
    walletBannerUrl: activeWalletBanner,
    walletBanners: customBanners,
  };
}

export async function saveRewardRules(nextRules: RewardRulesConfig): Promise<RewardRulesConfig> {
  const sanitized = getRewardRules({ rewardRules: nextRules } as RestaurantSettings);
  const currentSettings = getLocalRestaurantSettings();
  const updatedSettings: RestaurantSettings = {
    ...currentSettings,
    rewardRules: sanitized,
  };
  await saveRestaurantSettings(updatedSettings);
  try {
    await guardedSetDoc(
      doc(db, 'settings', 'reward_rules'),
      {
        ...sanitized,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
      'customerUser.saveRewardRules'
    );
  } catch (err) {
    console.debug('saveRewardRules mirror note:', err);
  }
  try {
    window.dispatchEvent(new CustomEvent('swadeep_reward_rules_updated', { detail: sanitized }));
  } catch {}
  return sanitized;
}

function sanitizePointHistory(history?: any): PointTransaction[] {
  if (!Array.isArray(history)) return [];
  return history
    .filter((item) => item && typeof item === 'object' && typeof item.points === 'number')
    .map((item) => ({
      id: String(item.id || `tx_${Date.now()}`),
      points: Math.round(Number(item.points) || 0),
      type: (item.type as PointHistoryType) || 'ORDER_EARN',
      note: String(item.note || '').slice(0, 120),
      date: String(item.date || new Date().toISOString()),
    }))
    .slice(0, 10);
}

export function getEffectiveSpendableCoins(
  profile?: CustomerProfileData | null,
  rules?: RewardRulesConfig
): number {
  if (!profile) return 0;
  const activeRules = rules || getRewardRules();
  const rawPoints = Math.max(0, Math.floor(Number(profile.rewardPoints) || 0));
  if (rawPoints === 0) return 0;

  if (activeRules.coinExpiryDays > 0 && profile.lastPointsEarnedAt) {
    const lastMs = new Date(profile.lastPointsEarnedAt).getTime();
    if (!Number.isNaN(lastMs) && lastMs > 0) {
      const expiryMs = activeRules.coinExpiryDays * 24 * 60 * 60 * 1000;
      if (Date.now() - lastMs > expiryMs) {
        return 0;
      }
    }
  }
  return rawPoints;
}

export function calculateProductCoins(price: number, rules?: RewardRulesConfig): number {
  const activeRules = rules || getRewardRules();
  if (!activeRules.enabled) return 0;
  const cleanPrice = Math.max(0, Number(price) || 0);
  return Math.floor((cleanPrice / 100) * activeRules.cashbackPercent);
}

export function calculateUsableCoinsForCart(
  cartSubtotal: number,
  profile?: CustomerProfileData | null,
  rules?: RewardRulesConfig
): {
  spendableCoins: number;
  usableCoins: number;
  canRedeem: boolean;
  amountNeededForMinOrder: number;
} {
  const activeRules = rules || getRewardRules();
  const spendableCoins = getEffectiveSpendableCoins(profile, activeRules);
  const cleanSubtotal = Math.max(0, Number(cartSubtotal) || 0);

  if (!activeRules.enabled || spendableCoins <= 0) {
    return {
      spendableCoins,
      usableCoins: 0,
      canRedeem: false,
      amountNeededForMinOrder: 0,
    };
  }

  if (cleanSubtotal < activeRules.minOrderForRedeem) {
    return {
      spendableCoins,
      usableCoins: 0,
      canRedeem: false,
      amountNeededForMinOrder: Math.max(0, Math.ceil(activeRules.minOrderForRedeem - cleanSubtotal)),
    };
  }

  const maxByPercent = Math.floor((cleanSubtotal * activeRules.maxRedeemPercent) / 100);
  const usableCoins = Math.max(0, Math.min(spendableCoins, maxByPercent));
  return {
    spendableCoins,
    usableCoins,
    canRedeem: usableCoins > 0,
    amountNeededForMinOrder: 0,
  };
}

const LOCAL_STORAGE_KEY = 'swadeep_customer_profile';
const REGISTERED_USERS_CACHE_KEY = 'swadeep_registered_users_cache_v1';
const LEGACY_STAFF_PURGED_KEY = 'swadeep_legacy_staff_purged_v2';

// In-memory Admin directory store so other customers' PII is NEVER leaked into public browser localStorage
let memoryRegisteredUsersCache: CustomerProfileData[] = [];
try {
  if (typeof window !== 'undefined' && localStorage.getItem(REGISTERED_USERS_CACHE_KEY)) {
    localStorage.removeItem(REGISTERED_USERS_CACHE_KEY);
  }
} catch {}

/**
 * Normalizes any raw role string into a strict UserAccountRole
 */
function normalizeUserRole(rawRole?: string | null, email?: string | null): UserAccountRole {
  const clean = String(rawRole || '').trim().toLowerCase();
  if (clean === 'admin') return 'admin';
  if (clean === 'rider' || clean === 'delivery') return 'rider';
  if (clean === 'kitchen' || clean === 'chef') return 'kitchen';
  if (clean === 'prep' || clean === 'preparing') return 'prep';
  if (isUserAdminEmail(email)) return 'admin';
  return 'user';
}

/**
 * Checks whether an email belongs to the designated owner Admin account
 */
export function isUserAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  const clean = email.trim().toLowerCase();
  return clean === 'deepakjeepc@gmail.com';
}

/**
 * Resolves the effective UserAccountRole for the given Firebase user & Firestore profile
 */
export function getEffectiveUserRole(
  user?: FirebaseUser | null,
  profile?: CustomerProfileData | null
): UserAccountRole {
  if (profile?.role && ['admin', 'rider', 'kitchen', 'prep'].includes(profile.role)) {
    return profile.role;
  }
  const email = user?.email || profile?.EMAIL || '';
  if (isUserAdminEmail(email)) {
    return 'admin';
  }
  return profile?.role || 'user';
}

/**
 * Strict role-based Admin verification:
 * Returns true ONLY if effective role === 'admin'
 */
export function isEffectiveAdminUser(
  user?: FirebaseUser | null,
  profile?: CustomerProfileData | null
): boolean {
  return getEffectiveUserRole(user, profile) === 'admin';
}

/**
 * Returns true if the user holds an operational console role ('admin' | 'rider' | 'kitchen' | 'prep')
 */
export function isEffectiveStaffOrAdminUser(
  user?: FirebaseUser | null,
  profile?: CustomerProfileData | null
): boolean {
  const role = getEffectiveUserRole(user, profile);
  return role === 'admin' || role === 'rider' || role === 'kitchen' || role === 'prep';
}

/**
 * Permanently purges legacy staff tab accounts from localStorage and Firestore settings once
 */
export function purgeLegacyStaffAccountsOnce(): void {
  try {
    const alreadyPurged = localStorage.getItem(LEGACY_STAFF_PURGED_KEY);
    localStorage.removeItem('swadeep_delivery_agents_v2');
    localStorage.removeItem('swadeep_kitchen_staff_v1');
    localStorage.removeItem('swadeep_preparing_staff_v1');
    localStorage.removeItem('swadeep_admin_accounts_v1');
    if (!alreadyPurged) {
      localStorage.setItem(LEGACY_STAFF_PURGED_KEY, 'true');
      const staffDirectoryRef = doc(db, 'settings', 'staff_directory');
      guardedSetDoc(
        staffDirectoryRef,
        {
          deliveryAgents: [],
          kitchenStaff: [],
          preparingStaff: [],
          adminAccounts: [],
          purgedLegacyAt: serverTimestamp(),
        },
        { merge: true },
        'customerUser.purgeLegacyStaff'
      ).catch(() => {});
    }
  } catch {}
}

/**
 * Converts a CustomerProfileData into its corresponding StaffSession for Admin / Kitchen / Prep / Rider consoles
 */
export function buildStaffSessionFromProfile(
  uid: string,
  profile?: CustomerProfileData | null,
  fallbackEmail?: string | null,
  fallbackName?: string | null
): StaffSession | null {
  const role = normalizeUserRole(profile?.role, profile?.EMAIL || fallbackEmail);
  const name = profile?.NAME || fallbackName || 'Staff Member';
  const email = profile?.EMAIL || fallbackEmail || '';
  const phone = profile?.PHONE || undefined;
  const profilePhoto = profile?.profilePhoto || undefined;
  const bannerPhoto = profile?.bannerPhoto || undefined;

  if (role === 'admin') {
    return {
      role: 'admin',
      data: {
        id: uid,
        name: name || 'Admin',
        email,
        phone,
        profilePhoto,
        bannerPhoto,
      },
    };
  }

  if (role === 'rider') {
    return {
      role: 'delivery',
      data: {
        id: uid,
        name: name || 'Delivery Rider',
        email,
        phone,
        profilePhoto,
        bannerPhoto,
        vehicleType: profile?.vehicleType || 'Electric Scooter',
        vehicleNumber: profile?.vehicleNumber || '',
      },
    };
  }

  if (role === 'kitchen') {
    return {
      role: 'kitchen',
      data: {
        id: uid,
        name: name || 'Kitchen Chef',
        email,
        phone,
        profilePhoto,
        bannerPhoto,
      },
    };
  }

  if (role === 'prep') {
    return {
      role: 'preparing',
      data: {
        id: uid,
        name: name || 'Prep Staff',
        email,
        phone,
        profilePhoto,
        bannerPhoto,
      },
    };
  }

  return null;
}

/**
 * Derives live DeliveryAgent[], KitchenStaff[], and PreparingStaff[] directly from Registered Users
 */
export function deriveRoleStaffFromRegisteredUsers(users: CustomerProfileData[]): {
  deliveryAgents: DeliveryAgent[];
  kitchenStaff: KitchenStaff[];
  preparingStaff: PreparingStaff[];
} {
  const deliveryAgents: DeliveryAgent[] = [];
  const kitchenStaff: KitchenStaff[] = [];
  const preparingStaff: PreparingStaff[] = [];

  for (const u of users) {
    const role = normalizeUserRole(u.role, u.EMAIL);
    if (role === 'rider') {
      deliveryAgents.push({
        id: u.uid,
        name: u.NAME || 'Delivery Rider',
        phone: u.PHONE || '',
        email: u.EMAIL || '',
        vehicleType: u.vehicleType || 'Electric Scooter',
        vehicleNumber: u.vehicleNumber || '',
        profilePhoto: u.profilePhoto || '',
        bannerPhoto: u.bannerPhoto || '',
        status: 'active',
        activeOrdersCount: 0,
        hasLoggedInOnce: true,
      });
    } else if (role === 'kitchen') {
      kitchenStaff.push({
        id: u.uid,
        name: u.NAME || 'Kitchen Chef',
        phone: u.PHONE || '',
        email: u.EMAIL || '',
        role: 'Kitchen Chef',
        profilePhoto: u.profilePhoto || '',
        bannerPhoto: u.bannerPhoto || '',
        status: 'active',
        hasLoggedInOnce: true,
      });
    } else if (role === 'prep') {
      preparingStaff.push({
        id: u.uid,
        name: u.NAME || 'Prep Staff',
        phone: u.PHONE || '',
        email: u.EMAIL || '',
        role: 'Order Prep',
        profilePhoto: u.profilePhoto || '',
        bannerPhoto: u.bannerPhoto || '',
        status: 'active',
        hasLoggedInOnce: true,
      });
    }
  }

  return { deliveryAgents, kitchenStaff, preparingStaff };
}

/**
 * Purges legacy unauthenticated/unauthorized sessions from localStorage
 */
export function purgeLegacyAdminSessions(
  user?: FirebaseUser | null,
  profile?: CustomerProfileData | null
): void {
  try {
    const hasConsoleRole = isEffectiveStaffOrAdminUser(user, profile);
    if (!hasConsoleRole) {
      clearStaffAuthToken();
      const rawSession = localStorage.getItem('swadeep_active_staff_session');
      if (rawSession) {
        localStorage.removeItem('swadeep_active_staff_session');
        localStorage.removeItem('swadeep_auth_cached');
        localStorage.removeItem('swadeep_is_admin_device');
        window.dispatchEvent(new CustomEvent('swadeep_staff_session_recovered', { detail: null }));
      }
    }
  } catch {}
}

/**
 * Synchronizes unified role session when any account signs in or loads:
 * - Admin, Rider, Kitchen, and Prep accounts automatically activate their corresponding StaffSession
 * - Regular customer ('user') accounts clear any stale StaffSession
 */
export function syncRoleSessionForUser(
  fbUser?: FirebaseUser | null,
  profile?: CustomerProfileData | null
): void {
  if (!fbUser) return;
  const session = buildStaffSessionFromProfile(
    fbUser.uid,
    profile,
    fbUser.email,
    fbUser.displayName
  );

  if (session) {
    saveStaffSession(session);
    markAccountLoggedInOnce(session.role, session.data.id, session.data.email).catch(() => {});
    fbUser
      .getIdToken()
      .catch(() => '')
      .then((firebaseIdToken) => {
        if (firebaseIdToken) {
          try {
            localStorage.setItem('swadeep_firebase_id_token', firebaseIdToken);
          } catch {}
        }
        return fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: session.data.email || fbUser.email || session.data.id,
            password: 'firebase-owner-session',
            clientMatchedRole: session.role,
            clientMatchedData: session.data,
            firebaseVerified: true,
            firebaseIdToken,
          }),
        });
      })
      .then((r) => r.json())
      .then((data) => {
        if (data?.token) {
          saveStaffAuthToken(data.token);
        }
      })
      .catch(() => {});
    window.dispatchEvent(new CustomEvent('swadeep_staff_session_recovered', { detail: session }));
  } else {
    purgeLegacyAdminSessions(fbUser, profile);
  }
}

export function getCachedCustomerProfile(): CustomerProfileData | null {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch {}
  return null;
}

export function setCachedCustomerProfile(profile: CustomerProfileData | null): void {
  try {
    if (profile) {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(profile));
    } else {
      localStorage.removeItem(LOCAL_STORAGE_KEY);
    }
  } catch {}
  window.dispatchEvent(new CustomEvent('swadeep_customer_profile_updated', { detail: profile }));
}

export function getCachedRegisteredUsers(): CustomerProfileData[] {
  return memoryRegisteredUsersCache;
}

function setCachedRegisteredUsers(users: CustomerProfileData[]): void {
  memoryRegisteredUsersCache = Array.isArray(users) ? users : [];
  try {
    localStorage.removeItem(REGISTERED_USERS_CACHE_KEY);
  } catch {}
  window.dispatchEvent(new CustomEvent('swadeep_registered_users_updated', { detail: memoryRegisteredUsersCache }));
}

/**
 * Normalizes input ID into an email for Firebase Auth.
 * If user entered a phone number or username, creates a consistent virtual email.
 */
function normalizeCustomerAuthEmail(idOrEmail: string): string {
  const clean = String(idOrEmail || '').trim().toLowerCase();
  if (clean.includes('@')) return clean;
  const digitsOnly = clean.replace(/\D/g, '');
  if (digitsOnly.length >= 10) {
    return `${digitsOnly.slice(-10)}@customer.swadeep.app`;
  }
  const safe = clean.replace(/[^a-z0-9._-]/g, '') || 'guest';
  return `${safe}@customer.swadeep.app`;
}

/**
 * Fetches user document from Firestore: doc(db, 'users', uid)
 */
export async function fetchCustomerProfile(uid: string): Promise<CustomerProfileData | null> {
  if (!uid) return null;
  const cached = getCachedCustomerProfile();

  try {
    const userDocRef = doc(db, 'users', uid);
    const snap = await guardedGetDoc(userDocRef, 'customerUser.fetchProfile');

    if (snap.exists()) {
      const data = snap.data() as any;
      const effectiveEmail =
        data.EMAIL || data.email || (auth.currentUser?.uid === uid ? auth.currentUser?.email : '') || '';
      const effectiveRole = normalizeUserRole(data.role, effectiveEmail);
      const userName = data.NAME || data.name || '';
      const userPhone = data.PHONE || data.phone || '';

      const profile: CustomerProfileData = {
        uid,
        NAME: userName,
        PHONE: userPhone,
        EMAIL: effectiveEmail,
        role: effectiveRole,
        vehicleType: data.vehicleType || '',
        vehicleNumber: data.vehicleNumber || '',
        'NEWEST ADDRESS': data['NEWEST ADDRESS'] || data.newestAddress || data.address || '',
        'LAST ORDER': data['LAST ORDER'] || data.lastOrder || null,
        profilePhoto: data.profilePhoto || '',
        bannerPhoto: data.bannerPhoto || '',
        phoneVerified: Boolean(data.phoneVerified),
        rewardPoints: Math.max(0, Math.floor(Number(data.rewardPoints) || 0)),
        lifetimePoints: Math.max(0, Math.floor(Number(data.lifetimePoints ?? data.rewardPoints) || 0)),
        lastPointsEarnedAt: data.lastPointsEarnedAt || undefined,
        birthDate: data.birthDate || undefined,
        pointHistory: sanitizePointHistory(data.pointHistory),
        savedAddresses: Array.isArray(data.savedAddresses)
          ? data.savedAddresses.slice(0, 5).map((a: any) => ({
              id: String(a.id || `addr_${Date.now()}`),
              label: String(a.label || 'Home'),
              customerName: String(a.customerName || ''),
              phone: String(a.phone || ''),
              address: String(a.address || ''),
              email: a.email ? String(a.email) : undefined,
              notes: a.notes ? String(a.notes) : undefined,
              isDefault: Boolean(a.isDefault),
              createdAt: String(a.createdAt || new Date().toISOString()),
              updatedAt: a.updatedAt ? String(a.updatedAt) : undefined,
            }))
          : [],
        createdAt: data.createdAt || null,
        updatedAt: data.updatedAt || null,
      };

      if (data.role !== effectiveRole) {
        guardedSetDoc(
          userDocRef,
          { role: effectiveRole, updatedAt: serverTimestamp() },
          { merge: true },
          'customerUser.syncRole'
        ).catch(() => {});
      }

      if (auth.currentUser && auth.currentUser.uid === uid) {
        // If user was previously ordering as a Guest on this device, carry over their latest address if missing
        if (!profile['NEWEST ADDRESS']) {
          try {
            const rawLocal = localStorage.getItem('swadeep_customer_profile');
            if (rawLocal) {
              const parsedLocal = JSON.parse(rawLocal);
              const guestAddr = String(parsedLocal?.address || '').trim();
              if (guestAddr) {
                profile['NEWEST ADDRESS'] = guestAddr;
                guardedSetDoc(
                  userDocRef,
                  { 'NEWEST ADDRESS': guestAddr, updatedAt: serverTimestamp() },
                  { merge: true },
                  'customerUser.syncGuestAddress'
                ).catch(() => {});
              }
            }
          } catch {}
        }
        if (profile.PHONE) {
          removeGuestByPhone(profile.PHONE).catch(() => {});
        }
        setCachedCustomerProfile(profile);
        syncRoleSessionForUser(auth.currentUser, profile);
      }
      return profile;
    } else if (auth.currentUser && auth.currentUser.uid === uid) {
      const currentUser = auth.currentUser;
      const presets = getCachedUserPresets();
      const effectiveEmail = currentUser.email || '';
      const effectiveRole = normalizeUserRole(undefined, effectiveEmail);
      const defaultName =
        currentUser.displayName ||
        (effectiveEmail
          ? effectiveEmail.toLowerCase().includes('deepak')
            ? 'Deepak Kumar'
            : effectiveEmail.split('@')[0]
          : 'Deepak Kumar');

      const rules = getRewardRules();
      const welcomePts = rules.enabled ? Math.min(100, Math.max(0, rules.welcomeBonusCoins)) : 0;
      const nowIso = new Date().toISOString();
      const initialHistory: PointTransaction[] =
        welcomePts > 0
          ? [
              {
                id: `tx_welcome_${Date.now()}`,
                points: welcomePts,
                type: 'WELCOME',
                note: 'Welcome Bonus Coins on Signup',
                date: nowIso,
              },
            ]
          : [];

      const seededProfile: CustomerProfileData = {
        uid,
        NAME: defaultName,
        PHONE: currentUser.phoneNumber || '',
        EMAIL: effectiveEmail,
        role: effectiveRole,
        'NEWEST ADDRESS': '',
        'LAST ORDER': null,
        profilePhoto: presets.profilePhotos[0] || '',
        bannerPhoto: presets.profileBanners[0] || '',
        phoneVerified: Boolean(currentUser.phoneNumber),
        rewardPoints: welcomePts,
        lifetimePoints: welcomePts,
        lastPointsEarnedAt: nowIso,
        pointHistory: initialHistory,
      };

      await guardedSetDoc(
        userDocRef,
        {
          ...seededProfile,
          role: effectiveRole,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
        'customerUser.seedMissing'
      );

      setCachedCustomerProfile(seededProfile);
      syncRoleSessionForUser(currentUser, seededProfile);
      return seededProfile;
    }
  } catch (err) {
    console.debug('Error fetching customer profile from Firestore:', err);
  }

  return cached && cached.uid === uid ? cached : null;
}

/**
 * Saves/updates user document in Firestore: doc(db, 'users', uid)
 */
export async function updateCustomerProfile(
  uid: string,
  updates: Partial<CustomerProfileData>
): Promise<void> {
  if (!uid) return;

  const sanitizedUpdates = { ...updates };
  if (sanitizedUpdates.pointHistory) {
    sanitizedUpdates.pointHistory = sanitizePointHistory(sanitizedUpdates.pointHistory);
  }

  const current = getCachedCustomerProfile();
  if (current && current.uid === uid) {
    const nextProfile: CustomerProfileData = {
      ...current,
      ...sanitizedUpdates,
      uid,
      updatedAt: Date.now(),
    };
    setCachedCustomerProfile(nextProfile);
  }

  const userDocRef = doc(db, 'users', uid);
  await guardedSetDoc(
    userDocRef,
    {
      ...sanitizedUpdates,
      uid,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
    'customerUser.updateProfile'
  );
}

/**
 * Saves or updates a customer delivery address (strictly max 5 addresses)
 */
export async function saveCustomerAddress(
  uid: string,
  addressData: Partial<SavedCustomerAddress>,
  fallbackAddresses?: SavedCustomerAddress[]
): Promise<SavedCustomerAddress[]> {
  if (!uid) return [];
  const profile = getCachedCustomerProfile();
  const baseList = Array.isArray(profile?.savedAddresses)
    ? profile!.savedAddresses
    : Array.isArray(fallbackAddresses)
    ? fallbackAddresses
    : [];
  const currentAddresses: SavedCustomerAddress[] = [...baseList];

  const isEditing = Boolean(addressData.id && currentAddresses.some((a) => a.id === addressData.id));
  const addressId = isEditing
    ? String(addressData.id)
    : `addr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const isDefault = Boolean(addressData.isDefault || currentAddresses.length === 0);

  const trimmedEmail = (addressData.email || '').trim();
  const trimmedNotes = (addressData.notes || '').trim();

  const cleanItem: SavedCustomerAddress = {
    id: addressId,
    label: (addressData.label || 'Home').trim(),
    customerName: (addressData.customerName || '').trim(),
    phone: (addressData.phone || '').trim(),
    address: (addressData.address || '').trim(),
    ...(trimmedEmail ? { email: trimmedEmail } : {}),
    ...(trimmedNotes ? { notes: trimmedNotes } : {}),
    isDefault,
    createdAt: addressData.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  let updatedList: SavedCustomerAddress[];
  const existingIdx = isEditing ? currentAddresses.findIndex((a) => a.id === addressId) : -1;

  if (existingIdx >= 0) {
    updatedList = [...currentAddresses];
    updatedList[existingIdx] = cleanItem;
  } else {
    if (currentAddresses.length >= 5) {
      throw new Error('Maximum 5 addresses can be saved. Please remove an existing address first.');
    }
    updatedList = [...currentAddresses, cleanItem];
  }

  // Ensure no undefined keys exist in any item for Firestore compatibility
  updatedList = updatedList.map((a) => {
    const sanitized: SavedCustomerAddress = {
      id: a.id,
      label: a.label || 'Home',
      customerName: a.customerName || '',
      phone: a.phone || '',
      address: a.address || '',
      isDefault: isDefault ? a.id === addressId : Boolean(a.isDefault),
      createdAt: a.createdAt || new Date().toISOString(),
      updatedAt: a.updatedAt || new Date().toISOString(),
    };
    if (a.email && a.email.trim()) sanitized.email = a.email.trim();
    if (a.notes && a.notes.trim()) sanitized.notes = a.notes.trim();
    return sanitized;
  });

  await updateCustomerProfile(uid, {
    savedAddresses: updatedList,
    'NEWEST ADDRESS': cleanItem.address,
  });

  return updatedList;
}

/**
 * Deletes a customer address by id and reassigns default if necessary
 */
export async function deleteCustomerAddress(
  uid: string,
  addressId: string
): Promise<SavedCustomerAddress[]> {
  if (!uid || !addressId) return [];
  const profile = getCachedCustomerProfile();
  const currentAddresses: SavedCustomerAddress[] = Array.isArray(profile?.savedAddresses)
    ? [...profile!.savedAddresses]
    : [];

  const wasDefault = currentAddresses.find((a) => a.id === addressId)?.isDefault;
  let updatedList = currentAddresses.filter((a) => a.id !== addressId);

  if (wasDefault && updatedList.length > 0) {
    updatedList[0] = { ...updatedList[0], isDefault: true };
  }

  await updateCustomerProfile(uid, {
    savedAddresses: updatedList,
  });

  return updatedList;
}

/**
 * Sets an existing address as the default delivery address
 */
export async function setDefaultCustomerAddress(
  uid: string,
  addressId: string
): Promise<SavedCustomerAddress[]> {
  if (!uid || !addressId) return [];
  const profile = getCachedCustomerProfile();
  const currentAddresses: SavedCustomerAddress[] = Array.isArray(profile?.savedAddresses)
    ? [...profile!.savedAddresses]
    : [];

  const target = currentAddresses.find((a) => a.id === addressId);
  if (!target) return currentAddresses;

  const updatedList = currentAddresses.map((a) => ({
    ...a,
    isDefault: a.id === addressId,
  }));

  await updateCustomerProfile(uid, {
    savedAddresses: updatedList,
    'NEWEST ADDRESS': target.address,
  });

  return updatedList;
}

/**
 * Creates account in Firebase Auth and immediately writes Firestore doc under users/{user.uid}
 * including Welcome Bonus Coins and automatic Guest-to-Registered pendingRewardPoints transfer.
 * Customer passwords are NEVER stored in Firestore — authentication relies strictly on Firebase Auth's irreversible hashing.
 */
export async function registerCustomerAccount(params: {
  name: string;
  phone: string;
  email: string;
  password: string;
  phoneVerified?: boolean;
}): Promise<{ user: FirebaseUser; profile: CustomerProfileData }> {
  const { name, phone, email, password, phoneVerified = true } = params;
  const authEmail = email.trim() ? email.trim().toLowerCase() : normalizeCustomerAuthEmail(phone);

  const cred = await createUserWithEmailAndPassword(auth, authEmail, password);
  const fbUser = cred.user;

  if (name.trim()) {
    try {
      await updateProfile(fbUser, { displayName: name.trim() });
    } catch {}
  }

  const presets = getCachedUserPresets();
  const defaultPhoto = presets.profilePhotos[0] || '';
  const defaultBanner = presets.profileBanners[0] || '';
  const userRole: UserAccountRole = isUserAdminEmail(authEmail) ? 'admin' : 'user';

  let carriedGuestAddress = '';
  try {
    const rawLocal = localStorage.getItem('swadeep_customer_profile');
    if (rawLocal) {
      const parsedLocal = JSON.parse(rawLocal);
      carriedGuestAddress = String(parsedLocal?.address || '').trim();
    }
  } catch {}

  // Check if customer previously ordered as a Guest with this 10-digit phone number
  const cleanTenPhone = normalizeTenDigitPhone(phone);
  const matchedGuest = cleanTenPhone.length === 10
    ? getLocalCustomerEmails().find((g) => normalizeTenDigitPhone(g.phone || g.id) === cleanTenPhone)
    : undefined;

  if (!carriedGuestAddress && matchedGuest?.address) {
    carriedGuestAddress = matchedGuest.address;
  }

  const rules = getRewardRules();
  const nowIso = new Date().toISOString();
  const welcomeCoins = rules.enabled ? Math.min(100, Math.max(0, rules.welcomeBonusCoins)) : 0;
  const guestLockedCoins = rules.enabled ? Math.max(0, Math.floor(Number(matchedGuest?.pendingRewardPoints) || 0)) : 0;
  // Client self-create is capped at <= 100 in firestore.rules to prevent spoofing
  const initialTotalCoins = userRole === 'admin'
    ? welcomeCoins + guestLockedCoins
    : Math.min(100, welcomeCoins + guestLockedCoins);

  const initialHistory: PointTransaction[] = [];
  if (guestLockedCoins > 0) {
    initialHistory.push({
      id: `tx_guest_${Date.now()}_1`,
      points: Math.min(guestLockedCoins, Math.max(0, initialTotalCoins - welcomeCoins)),
      type: 'ORDER_EARN',
      note: 'Unlocked Guest Order Coins',
      date: nowIso,
    });
  }
  if (welcomeCoins > 0) {
    initialHistory.push({
      id: `tx_welcome_${Date.now()}_0`,
      points: welcomeCoins,
      type: 'WELCOME',
      note: 'Welcome Bonus Coins on Signup',
      date: nowIso,
    });
  }

  const initialProfile: CustomerProfileData = {
    uid: fbUser.uid,
    NAME: name.trim(),
    PHONE: phone.trim(),
    EMAIL: email.trim() || authEmail,
    role: userRole,
    'NEWEST ADDRESS': carriedGuestAddress,
    'LAST ORDER': null,
    profilePhoto: defaultPhoto,
    bannerPhoto: defaultBanner,
    phoneVerified: Boolean(phoneVerified),
    rewardPoints: initialTotalCoins,
    lifetimePoints: initialTotalCoins,
    lastPointsEarnedAt: nowIso,
    pointHistory: initialHistory.slice(0, 10),
  };

  const userDocRef = doc(db, 'users', fbUser.uid);
  await guardedSetDoc(
    userDocRef,
    {
      ...initialProfile,
      role: userRole,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
    'customerUser.register'
  );

  if (phone.trim()) {
    removeGuestByPhone(phone.trim()).catch(() => {});
  }

  setCachedCustomerProfile(initialProfile);
  syncRoleSessionForUser(fbUser, initialProfile);

  return { user: fbUser, profile: initialProfile };
}

/**
 * Logs in user (Customer, Admin, Rider, Kitchen, or Prep) and activates their role session
 */
export async function loginCustomerAccount(
  idOrEmail: string,
  password: string
): Promise<{ user: FirebaseUser; profile: CustomerProfileData | null }> {
  const authEmail = normalizeCustomerAuthEmail(idOrEmail);
  let cred;
  try {
    cred = await signInWithEmailAndPassword(auth, authEmail, password);
  } catch (err: any) {
    if (idOrEmail.includes('@') || !err?.message) {
      throw err;
    }
    try {
      cred = await signInWithEmailAndPassword(auth, idOrEmail.trim(), password);
    } catch {
      throw err;
    }
  }

  const fbUser = cred.user;
  const profile = await fetchCustomerProfile(fbUser.uid);

  syncRoleSessionForUser(fbUser, profile);
  return { user: fbUser, profile };
}

/**
 * Admin Action: Creates a new Role-Based User Account (USER, ADMIN, RIDER, KITCHEN, PREP)
 * using the isolated secondary Firebase Auth instance so the Admin stays logged in.
 */
export async function adminCreateRoleAccount(params: {
  role: UserAccountRole;
  name: string;
  phone: string;
  email: string;
  password: string;
  profilePhoto?: string;
  vehicleType?: string;
  vehicleNumber?: string;
}): Promise<CustomerProfileData> {
  const cleanName = params.name.trim();
  const cleanPhone = params.phone.trim();
  const cleanEmailInput = params.email.trim().toLowerCase();
  const authEmail = cleanEmailInput || normalizeCustomerAuthEmail(cleanPhone || cleanName);
  const cleanPassword = params.password.trim();

  if (!cleanName) {
    throw new Error('Full Name is required.');
  }
  if (!cleanPhone && !cleanEmailInput) {
    throw new Error('Phone Number or Email ID is required.');
  }
  if (cleanPassword.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }

  // Provision account on isolated secondary Firebase Auth app so current Admin is NOT signed out
  const provisioned = await provisionFirebaseAccount(authEmail, cleanPassword);
  const uid =
    provisioned.uid ||
    `usr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

  const presets = getCachedUserPresets();
  const defaultPhoto = params.profilePhoto || presets.profilePhotos[0] || '';
  const defaultBanner = presets.profileBanners[0] || '';

  const nowIso = new Date().toISOString();
  const rules = getRewardRules();
  const cleanTen = normalizeTenDigitPhone(cleanPhone);
  const matchedGuest = cleanTen.length === 10
    ? getLocalCustomerEmails().find((g) => normalizeTenDigitPhone(g.phone || g.id) === cleanTen)
    : undefined;
  const welcomeCoins = params.role === 'user' && rules.enabled ? Math.max(0, rules.welcomeBonusCoins) : 0;
  const guestLocked = params.role === 'user' && rules.enabled ? Math.max(0, Math.floor(Number(matchedGuest?.pendingRewardPoints) || 0)) : 0;
  const initialCoins = welcomeCoins + guestLocked;

  const initialHistory: PointTransaction[] = [];
  if (guestLocked > 0) {
    initialHistory.push({
      id: `tx_guest_${Date.now()}_1`,
      points: guestLocked,
      type: 'ORDER_EARN',
      note: 'Unlocked Guest Order Coins',
      date: nowIso,
    });
  }
  if (welcomeCoins > 0) {
    initialHistory.push({
      id: `tx_welcome_${Date.now()}_0`,
      points: welcomeCoins,
      type: 'WELCOME',
      note: 'Welcome Bonus Coins',
      date: nowIso,
    });
  }

  const newProfile: CustomerProfileData = {
    uid,
    NAME: cleanName,
    PHONE: cleanPhone,
    EMAIL: cleanEmailInput || provisioned.authEmail || authEmail,
    role: params.role,
    vehicleType: params.role === 'rider' ? (params.vehicleType || 'Electric Scooter').trim() : '',
    vehicleNumber: params.role === 'rider' ? (params.vehicleNumber || '').trim().toUpperCase() : '',
    'NEWEST ADDRESS': matchedGuest?.address || '',
    'LAST ORDER': null,
    profilePhoto: defaultPhoto,
    bannerPhoto: defaultBanner,
    phoneVerified: true,
    rewardPoints: initialCoins,
    lifetimePoints: initialCoins,
    lastPointsEarnedAt: nowIso,
    pointHistory: initialHistory.slice(0, 10),
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const userDocRef = doc(db, 'users', uid);
  await guardedSetDoc(
    userDocRef,
    {
      ...newProfile,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
    'customerUser.adminCreateRoleAccount'
  );

  if (cleanPhone) {
    removeGuestByPhone(cleanPhone).catch(() => {});
  }

  const currentCached = getCachedRegisteredUsers();
  const nextList = [newProfile, ...currentCached.filter((u) => u.uid !== uid)];
  setCachedRegisteredUsers(nextList);

  return newProfile;
}

/**
 * Admin Action: Securely resets a staff member's password in Firebase Authentication
 * without storing any plaintext or cipher in Firestore.
 */
export async function adminResetStaffPassword(
  userProfile: CustomerProfileData,
  newPlainPassword: string
): Promise<void> {
  const cleanPw = newPlainPassword.trim();
  if (cleanPw.length < 6) {
    throw new Error('New password must be at least 6 characters.');
  }
  const authEmail = userProfile.EMAIL || normalizeCustomerAuthEmail(userProfile.PHONE || userProfile.uid);
  await provisionFirebaseAccount(authEmail, cleanPw);

  const userDocRef = doc(db, 'users', userProfile.uid);
  await guardedSetDoc(
    userDocRef,
    {
      vaultCipher: deleteField(),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
    'customerUser.adminResetStaffPassword'
  ).catch(() => {});
}

/**
 * Admin Action: Sends a Firebase Authentication password reset email to a staff member.
 */
export async function adminSendStaffPasswordResetEmail(
  userProfile: CustomerProfileData
): Promise<void> {
  const authEmail = (userProfile.EMAIL || '').trim();
  if (!authEmail || !authEmail.includes('@')) {
    throw new Error('A valid email address is required to send a reset email.');
  }
  await sendPasswordResetEmail(auth, authEmail);
}

/**
 * Admin Action: Deletes a user document from Firestore 'users' collection
 */
export async function adminDeleteRegisteredUser(uid: string): Promise<void> {
  if (!uid) return;
  const userDocRef = doc(db, 'users', uid);
  await guardedDeleteDoc(userDocRef, 'customerUser.adminDeleteUser');
  const cached = getCachedRegisteredUsers().filter((u) => u.uid !== uid);
  setCachedRegisteredUsers(cached);
}

/**
 * Direct Phone Verification & Firestore update
 */
export async function directVerifyCustomerPhone(
  user: FirebaseUser,
  phoneNumber: string
): Promise<void> {
  const clean = phoneNumber.trim();
  await updateCustomerProfile(user.uid, {
    PHONE: clean,
    phoneVerified: true,
  });
  if (clean) {
    removeGuestByPhone(clean).catch(() => {});
  }
}

/**
 * Fetches all registered user profiles (USER, ADMIN, RIDER, KITCHEN, PREP) from Firestore 'users' collection
 */
export async function fetchAllRegisteredUsers(): Promise<CustomerProfileData[]> {
  purgeLegacyStaffAccountsOnce();
  try {
    const usersCol = collection(db, 'users');
    const snapshot = await guardedGetDocs(usersCol, 'customerUser.fetchAllUsers');
    const list: CustomerProfileData[] = [];
    snapshot.forEach((snapDoc) => {
      const data = snapDoc.data() as any;
      const uid = snapDoc.id;
      const effectiveEmail = data.EMAIL || data.email || '';
      const effectiveRole = normalizeUserRole(data.role, effectiveEmail);
      const userName = data.NAME || data.name || 'Unnamed User';
      const userPhone = data.PHONE || data.phone || '';
      list.push({
        uid,
        NAME: userName,
        PHONE: userPhone,
        EMAIL: effectiveEmail,
        role: effectiveRole,
        vehicleType: data.vehicleType || '',
        vehicleNumber: data.vehicleNumber || '',
        'NEWEST ADDRESS': data['NEWEST ADDRESS'] || data.newestAddress || data.address || '',
        'LAST ORDER': data['LAST ORDER'] || data.lastOrder || null,
        profilePhoto: data.profilePhoto || '',
        bannerPhoto: data.bannerPhoto || '',
        phoneVerified: Boolean(data.phoneVerified),
        rewardPoints: Math.max(0, Math.floor(Number(data.rewardPoints) || 0)),
        lifetimePoints: Math.max(0, Math.floor(Number(data.lifetimePoints) || 0)),
        lastPointsEarnedAt: data.lastPointsEarnedAt || data.updatedAt || '',
        birthDate: data.birthDate || '',
        pointHistory: sanitizePointHistory(data.pointHistory),
        createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt || null,
        updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate().toISOString() : data.updatedAt || null,
      });
    });

    const roleOrder: Record<UserAccountRole, number> = {
      admin: 0,
      rider: 1,
      kitchen: 2,
      prep: 3,
      user: 4,
    };

    const sorted = list.sort((a, b) => {
      const rA = roleOrder[a.role || 'user'] ?? 4;
      const rB = roleOrder[b.role || 'user'] ?? 4;
      if (rA !== rB) return rA - rB;
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });

    setCachedRegisteredUsers(sorted);
    return sorted;
  } catch (err) {
    console.debug('Error fetching registered users:', err);
    return getCachedRegisteredUsers();
  }
}

/**
 * Admin Action: Manually Add (+points) or Deduct (-points) Coins for a Registered User.
 * Strictly enforces .slice(0, 10) on pointHistory so user document never grows large.
 */
export async function adminAdjustUserCoins(params: {
  user: CustomerProfileData;
  deltaPoints: number;
  note: string;
  type?: PointHistoryType;
}): Promise<CustomerProfileData> {
  const { user, deltaPoints, note, type = 'ADMIN_ADJUST' } = params;
  const delta = Math.trunc(Number(deltaPoints) || 0);
  if (!user?.uid || delta === 0) return user;

  const currentReward = Math.max(0, Math.floor(Number(user.rewardPoints) || 0));
  const currentLifetime = Math.max(0, Math.floor(Number(user.lifetimePoints) || 0));
  const nextRewardPoints = Math.max(0, currentReward + delta);
  const nextLifetimePoints = delta > 0 ? currentLifetime + delta : currentLifetime;
  const nowIso = new Date().toISOString();

  const newEntry: PointTransaction = {
    id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    points: delta,
    type,
    note: (note || (delta > 0 ? 'Admin Bonus Coins' : 'Admin Coin Deduction')).trim().slice(0, 120),
    date: nowIso,
  };

  const nextHistory = [newEntry, ...sanitizePointHistory(user.pointHistory)].slice(0, 10);
  const nextLastEarned = delta > 0 ? nowIso : (user.lastPointsEarnedAt || nowIso);

  const userDocRef = doc(db, 'users', user.uid);
  await guardedSetDoc(
    userDocRef,
    {
      rewardPoints: nextRewardPoints,
      lifetimePoints: nextLifetimePoints,
      lastPointsEarnedAt: nextLastEarned,
      pointHistory: nextHistory,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
    'customerUser.adminAdjustCoins'
  );

  const updatedProfile: CustomerProfileData = {
    ...user,
    rewardPoints: nextRewardPoints,
    lifetimePoints: nextLifetimePoints,
    lastPointsEarnedAt: nextLastEarned,
    pointHistory: nextHistory,
    updatedAt: nowIso,
  };

  const cachedList = getCachedRegisteredUsers();
  if (cachedList.length > 0) {
    setCachedRegisteredUsers(cachedList.map((u) => (u.uid === user.uid ? updatedProfile : u)));
  }

  const localSelf = getCachedCustomerProfile();
  if (localSelf && localSelf.uid === user.uid) {
    setCachedCustomerProfile(updatedProfile);
  }

  return updatedProfile;
}

/**
 * Customer Action on Checkout: Deducts redeemed coins from logged-in user's wallet.
 * Allowed by firestore.rules because nextRewardPoints <= resource.data.rewardPoints.
 */
export async function deductCustomerCoinsOnCheckout(params: {
  uid: string;
  redeemCoins: number;
  orderId: string;
}): Promise<CustomerProfileData | null> {
  const { uid, redeemCoins, orderId } = params;
  const deduct = Math.max(0, Math.floor(Number(redeemCoins) || 0));
  if (!uid || deduct <= 0) return getCachedCustomerProfile();

  const currentProfile = getCachedCustomerProfile();
  const baseProfile =
    currentProfile && currentProfile.uid === uid
      ? currentProfile
      : await fetchCustomerProfile(uid);

  if (!baseProfile) return null;

  const currentCoins = Math.max(0, Math.floor(Number(baseProfile.rewardPoints) || 0));
  const actualDeduct = Math.min(currentCoins, deduct);
  if (actualDeduct <= 0) return baseProfile;

  const nextRewardPoints = Math.max(0, currentCoins - actualDeduct);
  const nowIso = new Date().toISOString();
  const newTx: PointTransaction = {
    id: `tx_redeem_${orderId}_${Date.now()}`,
    points: -actualDeduct,
    type: 'ORDER_REDEEM',
    note: `Redeemed on Order #${orderId}`,
    date: nowIso,
  };

  const nextHistory = [newTx, ...sanitizePointHistory(baseProfile.pointHistory)].slice(0, 10);

  await updateCustomerProfile(uid, {
    rewardPoints: nextRewardPoints,
    pointHistory: nextHistory,
  });

  return getCachedCustomerProfile();
}

/**
 * Admin Action: Triggered automatically when an Order is marked 'delivered' in AdminDashboard.
 * - Credits earned coins (with 1st order multiplier if applicable) to Registered User (`users/{uid}`)
 *   OR accumulates `pendingRewardPoints` in `guests/{phone}` if Guest.
 * - Also credits Referral Bonus Coins to referrer if this is the referred friend's 1st delivered order.
 */
export async function creditCoinsOnOrderDelivered(params: {
  order: Order;
  allOrders: Order[];
  rules?: RewardRulesConfig;
}): Promise<{ creditedPoints: number; isGuest: boolean }> {
  const { order, allOrders, rules = getRewardRules() } = params;
  if (!rules.enabled || order.pointsCredited) {
    return { creditedPoints: 0, isGuest: false };
  }

  const subtotal = Math.max(0, Number(order.subtotal) || 0);
  const baseCoins = calculateProductCoins(subtotal, rules);
  if (baseCoins <= 0) {
    return { creditedPoints: 0, isGuest: false };
  }

  const cleanOrderPhone = normalizeTenDigitPhone(order.phone || '');
  // Count previous delivered orders for this customer
  const priorDeliveredCount = allOrders.filter((o) => {
    if (o.id === order.id || o.status !== 'delivered') return false;
    if (order.customerUid && o.customerUid && o.customerUid === order.customerUid) return true;
    const p = normalizeTenDigitPhone(o.phone || '');
    return cleanOrderPhone.length === 10 && p === cleanOrderPhone;
  }).length;

  const isFirstDeliveredOrder = priorDeliveredCount === 0;
  const multiplier = isFirstDeliveredOrder ? Math.max(1, Number(rules.firstOrderBonusMultiplier) || 1) : 1;
  const totalEarnedCoins = Math.floor(baseCoins * multiplier);
  if (totalEarnedCoins <= 0) {
    return { creditedPoints: 0, isGuest: false };
  }

  // Locate matching registered user by customerUid or 10-digit phone
  let usersList = getCachedRegisteredUsers();
  if (usersList.length === 0) {
    usersList = await fetchAllRegisteredUsers();
  }

  const matchedUser = usersList.find((u) => {
    if (order.customerUid && u.uid === order.customerUid) return true;
    const uPhone = normalizeTenDigitPhone(u.PHONE || '');
    return cleanOrderPhone.length === 10 && uPhone === cleanOrderPhone;
  });

  if (matchedUser) {
    const historyType: PointHistoryType =
      isFirstDeliveredOrder && multiplier > 1 ? 'FIRST_ORDER_2X' : 'ORDER_EARN';
    const note =
      isFirstDeliveredOrder && multiplier > 1
        ? `1st Order ${multiplier}x Bonus (#${order.id})`
        : `Cashback Earned on Order #${order.id}`;

    await adminAdjustUserCoins({
      user: matchedUser,
      deltaPoints: totalEarnedCoins,
      note,
      type: historyType,
    });

    return { creditedPoints: totalEarnedCoins, isGuest: false };
  }

  // Otherwise credit Guest's locked pendingRewardPoints
  if (cleanOrderPhone.length === 10) {
    await creditGuestPendingPoints(
      cleanOrderPhone,
      totalEarnedCoins,
      order.customerName,
      order.address
    );
    return { creditedPoints: totalEarnedCoins, isGuest: true };
  }

  return { creditedPoints: 0, isGuest: true };
}

/**
 * Admin Action: Refunds redeemed coins if an order with pointsRedeemed > 0 is Rejected or Cancelled.
 */
export async function refundCoinsOnOrderRejected(params: {
  order: Order;
}): Promise<number> {
  const { order } = params;
  const redeemed = Math.max(0, Math.floor(Number(order.pointsRedeemed) || 0));
  if (redeemed <= 0 || order.pointsRefunded) return 0;

  let usersList = getCachedRegisteredUsers();
  if (usersList.length === 0) {
    usersList = await fetchAllRegisteredUsers();
  }

  const cleanOrderPhone = normalizeTenDigitPhone(order.phone || '');
  const matchedUser = usersList.find((u) => {
    if (order.customerUid && u.uid === order.customerUid) return true;
    const uPhone = normalizeTenDigitPhone(u.PHONE || '');
    return cleanOrderPhone.length === 10 && uPhone === cleanOrderPhone;
  });

  if (!matchedUser) return 0;

  await adminAdjustUserCoins({
    user: matchedUser,
    deltaPoints: redeemed,
    note: `Refunded Coins from Cancelled Order #${order.id}`,
    type: 'REFUND',
  });

  return redeemed;
}

