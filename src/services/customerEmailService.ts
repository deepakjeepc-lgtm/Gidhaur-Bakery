import {
  collection,
  doc,
  query,
  orderBy,
  serverTimestamp,
  increment,
} from 'firebase/firestore';
import { db, auth } from '../firebase/config';
import { GuestUserRecord, CustomerEmailRecord, Order, OrderStatus, RestaurantSettings } from '../types';
import { guardedGetDocs } from './firestoreReadGuard';
import { guardedSetDoc, guardedDeleteDoc, createGuardedBatch } from './firestoreWriteGuard';
import { getSessionCached, setSessionCached, invalidateSessionCache } from './sessionCache';
import { validateTenDigitPhone } from '../utils/securityClient';

const SESSION_CACHE_KEY = 'guest_users_v1';
const LEGACY_EMAIL_STORAGE_KEY = 'swadeep_customer_emails';

// In-memory store for Admin session only (never persisted in public localStorage)
let memoryGuestsCache: GuestUserRecord[] = [];

/**
 * Purges any legacy plain-text customer email directory from browser localStorage
 * so public storefront browsers never hold other customers' PII.
 */
function purgeLegacyLocalEmailsOnce(): void {
  try {
    if (typeof window !== 'undefined' && localStorage.getItem(LEGACY_EMAIL_STORAGE_KEY)) {
      localStorage.removeItem(LEGACY_EMAIL_STORAGE_KEY);
    }
  } catch {}
}

purgeLegacyLocalEmailsOnce();

export function normalizeTenDigitPhone(rawPhone?: string | null): string {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (digits.length >= 10) {
    return digits.slice(-10);
  }
  return digits;
}

export function getLocalCustomerEmails(): CustomerEmailRecord[] {
  purgeLegacyLocalEmailsOnce();
  return memoryGuestsCache;
}

export function saveLocalCustomerEmails(records: CustomerEmailRecord[]): void {
  purgeLegacyLocalEmailsOnce();
  memoryGuestsCache = records;
}

/**
 * Fetches all Guest User records from Firestore 'guests/{phone}' collection
 * (and merges with server store backup), strictly keyed by 10-digit phone number.
 */
export async function fetchGuestUsers(forceRefresh = false): Promise<GuestUserRecord[]> {
  purgeLegacyLocalEmailsOnce();

  if (!forceRefresh) {
    const cached = await getSessionCached<GuestUserRecord[]>(SESSION_CACHE_KEY, 15 * 60 * 1000);
    if (cached && Array.isArray(cached) && cached.length > 0) {
      memoryGuestsCache = cached;
      return cached;
    }
  }

  const byPhone = new Map<string, GuestUserRecord>();

  const upsertIntoMap = (raw: any) => {
    if (!raw) return;
    const cleanPhone = normalizeTenDigitPhone(raw.phone || raw.id);
    if (!validateTenDigitPhone(cleanPhone).valid) return;

    const existing = byPhone.get(cleanPhone);
    const incomingDate = String(raw.lastOrderDate || raw.updatedAt || raw.createdAt || '');
    const existingDate = String(existing?.lastOrderDate || '');

    const isNewer = !existing || incomingDate >= existingDate;
    const merged: GuestUserRecord = {
      id: cleanPhone,
      phone: cleanPhone,
      name: (isNewer ? raw.name : existing?.name || raw.name || 'Guest Customer')?.trim() || 'Guest Customer',
      email: ((isNewer ? raw.email : existing?.email || raw.email) || '').trim().toLowerCase(),
      address: ((isNewer ? raw.address : existing?.address || raw.address) || '').trim(),
      totalOrders: Math.max(Number(raw.totalOrders) || 1, Number(existing?.totalOrders) || 1),
      lastOrderDate: (isNewer ? incomingDate : existingDate) || new Date().toISOString(),
      pendingRewardPoints: Math.max(Number(raw.pendingRewardPoints) || 0, Number(existing?.pendingRewardPoints) || 0),
    };
    byPhone.set(cleanPhone, merged);
  };

  // 1. Read from Firestore 'guests' collection (Guarded Read)
  try {
    const guestsCol = collection(db, 'guests');
    const q = query(guestsCol, orderBy('lastOrderDate', 'desc'));
    const snap = await guardedGetDocs(q, 'guestService.fetchGuests');
    snap.forEach((d) => {
      const data = d.data() as any;
      upsertIntoMap({
        ...data,
        id: d.id,
        phone: data.phone || d.id,
        lastOrderDate: data.lastOrderDate?.toDate
          ? data.lastOrderDate.toDate().toISOString()
          : data.lastOrderDate || '',
      });
    });
  } catch {
    try {
      const guestsCol = collection(db, 'guests');
      const snap = await guardedGetDocs(guestsCol, 'guestService.fetchGuestsFallback');
      snap.forEach((d) => {
        const data = d.data() as any;
        upsertIntoMap({
          ...data,
          id: d.id,
          phone: data.phone || d.id,
        });
      });
    } catch {}
  }

  // 2. Also check server backup (/api/customer-emails) for any records
  try {
    const res = await fetch('/api/customer-emails');
    if (res.ok) {
      const serverData = await res.json();
      if (Array.isArray(serverData)) {
        serverData.forEach((item) => upsertIntoMap(item));
      }
    }
  } catch {}

  const list = Array.from(byPhone.values()).sort((a, b) =>
    String(b.lastOrderDate || '').localeCompare(String(a.lastOrderDate || ''))
  );

  memoryGuestsCache = list;
  setSessionCached(SESSION_CACHE_KEY, list);
  try {
    window.dispatchEvent(new CustomEvent('swadeep_guests_updated', { detail: list }));
  } catch {}

  return list;
}

export function subscribeToCustomerEmails(callback: (records: CustomerEmailRecord[]) => void): () => void {
  purgeLegacyLocalEmailsOnce();
  if (memoryGuestsCache.length > 0) {
    callback(memoryGuestsCache);
  }

  const handleUpdate = () => {
    callback(memoryGuestsCache);
  };
  window.addEventListener('swadeep_guests_updated', handleUpdate);

  fetchGuestUsers(false)
    .then((records) => {
      callback(records);
    })
    .catch(() => {});

  return () => {
    window.removeEventListener('swadeep_guests_updated', handleUpdate);
  };
}

/**
 * Records or updates a Guest User in Firestore 'guests/{phone}' (Document ID = 10-digit phone).
 * - Overwrites older name, email, and delivery address with the LATEST values only.
 * - Uses atomic increment(1) on totalOrders so 0 Firestore reads are needed during checkout.
 * - If the user is already logged in as a Registered User, updates their 'users/{uid}' address instead
 *   and removes any stale guest entry for that phone number.
 */
export async function recordGuestOrder(data: {
  name: string;
  phone: string;
  email?: string;
  address?: string;
  orderId?: string;
}): Promise<void> {
  purgeLegacyLocalEmailsOnce();

  const cleanPhone = normalizeTenDigitPhone(data.phone);
  if (!validateTenDigitPhone(cleanPhone).valid) return;

  const cleanName = (data.name || 'Guest Customer').trim().slice(0, 80);
  const cleanEmail = (data.email || '').trim().toLowerCase().slice(0, 120);
  const cleanAddress = (data.address || '').trim().slice(0, 300);
  const now = new Date().toISOString();

  // If customer is currently authenticated as a Registered User, sync latest address to users/{uid}
  // and ensure they do NOT remain in the Guest collection.
  if (auth.currentUser?.uid) {
    try {
      const userRef = doc(db, 'users', auth.currentUser.uid);
      await guardedSetDoc(
        userRef,
        {
          ...(cleanAddress ? { 'NEWEST ADDRESS': cleanAddress } : {}),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
        'guestService.syncRegisteredUserAddress'
      );
      await removeGuestByPhone(cleanPhone);
    } catch {}
    return;
  }

  const existingInMem = memoryGuestsCache.find((g) => g.phone === cleanPhone);
  const nextOrdersCount = (existingInMem?.totalOrders || 0) + 1;

  const localSnapshot: GuestUserRecord = {
    id: cleanPhone,
    phone: cleanPhone,
    name: cleanName,
    email: cleanEmail || existingInMem?.email || '',
    address: cleanAddress || existingInMem?.address || '',
    totalOrders: nextOrdersCount,
    lastOrderDate: now,
    pendingRewardPoints: existingInMem?.pendingRewardPoints || 0,
  };

  memoryGuestsCache = [
    localSnapshot,
    ...memoryGuestsCache.filter((g) => g.phone !== cleanPhone),
  ];
  invalidateSessionCache(SESSION_CACHE_KEY);
  try {
    window.dispatchEvent(new CustomEvent('swadeep_guests_updated', { detail: memoryGuestsCache }));
  } catch {}

  // 1. Sync to Backend Express Store (keyed by 10-digit phone)
  try {
    fetch('/api/customer-emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(localSnapshot),
    }).catch(() => {});
  } catch {}

  // 2. Guarded Write to Firestore 'guests/{cleanPhone}' (0 Reads required!)
  try {
    const guestDocRef = doc(db, 'guests', cleanPhone);
    const firestorePayload: Record<string, any> = {
      id: cleanPhone,
      phone: cleanPhone,
      name: cleanName,
      address: cleanAddress,
      totalOrders: increment(1),
      lastOrderDate: now,
      updatedAt: serverTimestamp(),
    };
    if (cleanEmail) {
      firestorePayload.email = cleanEmail;
    }

    await guardedSetDoc(
      guestDocRef,
      firestorePayload,
      { merge: true },
      'guestService.recordGuestOrder'
    );
  } catch (err) {
    console.warn('Firestore recordGuestOrder note:', err);
  }
}

/**
 * Admin Action: Credits locked loyalty coins (`pendingRewardPoints`) to a Guest record
 * when their order is marked Delivered.
 */
export async function creditGuestPendingPoints(
  rawPhone: string,
  pointsToAdd: number,
  fallbackName = 'Guest Customer',
  fallbackAddress = ''
): Promise<void> {
  const cleanPhone = normalizeTenDigitPhone(rawPhone);
  const pts = Math.max(0, Math.floor(Number(pointsToAdd) || 0));
  if (cleanPhone.length !== 10 || pts <= 0) return;

  const existingInMem = memoryGuestsCache.find((g) => g.phone === cleanPhone);
  const nextPending = (Number(existingInMem?.pendingRewardPoints) || 0) + pts;
  const now = new Date().toISOString();

  const updatedRecord: GuestUserRecord = {
    id: cleanPhone,
    phone: cleanPhone,
    name: existingInMem?.name || fallbackName || 'Guest Customer',
    email: existingInMem?.email || '',
    address: existingInMem?.address || fallbackAddress || '',
    totalOrders: existingInMem?.totalOrders || 1,
    lastOrderDate: existingInMem?.lastOrderDate || now,
    pendingRewardPoints: nextPending,
  };

  memoryGuestsCache = [
    updatedRecord,
    ...memoryGuestsCache.filter((g) => g.phone !== cleanPhone),
  ];
  invalidateSessionCache(SESSION_CACHE_KEY);
  try {
    window.dispatchEvent(new CustomEvent('swadeep_guests_updated', { detail: memoryGuestsCache }));
  } catch {}

  try {
    fetch('/api/customer-emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updatedRecord),
    }).catch(() => {});
  } catch {}

  try {
    const guestDocRef = doc(db, 'guests', cleanPhone);
    await guardedSetDoc(
      guestDocRef,
      {
        id: cleanPhone,
        phone: cleanPhone,
        name: updatedRecord.name,
        address: updatedRecord.address,
        pendingRewardPoints: increment(pts),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
      'guestService.creditGuestPendingPoints'
    );
  } catch (err) {
    console.warn('Firestore creditGuestPendingPoints note:', err);
  }
}

export async function recordCustomerEmail(data: {
  name: string;
  email?: string;
  phone: string;
  address?: string;
  orderId?: string;
}): Promise<void> {
  return recordGuestOrder(data);
}

/**
 * Automatically removes a Guest record by 10-digit phone number when a Guest converts
 * to a Registered User or when Admin deletes the Guest card.
 */
export async function removeGuestByPhone(rawPhoneOrId: string): Promise<void> {
  const cleanPhone = normalizeTenDigitPhone(rawPhoneOrId);
  const targetId = cleanPhone.length === 10 ? cleanPhone : rawPhoneOrId.trim();
  if (!targetId) return;

  memoryGuestsCache = memoryGuestsCache.filter(
    (g) => g.phone !== cleanPhone && g.id !== targetId
  );
  invalidateSessionCache(SESSION_CACHE_KEY);
  try {
    window.dispatchEvent(new CustomEvent('swadeep_guests_updated', { detail: memoryGuestsCache }));
  } catch {}

  try {
    fetch(`/api/customer-emails/${encodeURIComponent(targetId)}`, { method: 'DELETE' }).catch(() => {});
  } catch {}

  if (cleanPhone.length === 10) {
    try {
      await guardedDeleteDoc(doc(db, 'guests', cleanPhone), 'guestService.deleteGuest');
    } catch {}
  }
}

export async function deleteCustomerEmail(idOrPhoneOrEmail: string): Promise<void> {
  await removeGuestByPhone(idOrPhoneOrEmail);
}

export async function clearAllCustomerEmails(): Promise<void> {
  memoryGuestsCache = [];
  invalidateSessionCache(SESSION_CACHE_KEY);
  try {
    window.dispatchEvent(new CustomEvent('swadeep_guests_updated', { detail: [] }));
  } catch {}

  try {
    fetch('/api/customer-emails/clear', { method: 'POST' }).catch(() => {});
  } catch {}

  try {
    const colRef = collection(db, 'guests');
    const snap = await guardedGetDocs(colRef, 'guestService.clearAllGuests');
    const batch = createGuardedBatch('guestService.clearAllGuestsBatch');
    snap.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } catch (err) {
    console.warn('Firestore clearAllGuestUsers note:', err);
  }
}

export function shouldSendEmailForStatus(
  status: OrderStatus | string,
  settings?: RestaurantSettings
): boolean {
  if (!settings) return true;
  if (settings.enableEmailNotifications === false) return false;

  const toggles = settings.emailEventToggles || {};
  switch (status) {
    case 'pending':
      return toggles.notifyOrderPlaced === true;
    case 'accepted':
      return toggles.notifyOrderConfirmed !== false;
    case 'preparing':
      return toggles.notifyKitchenSent === true;
    case 'out_for_delivery':
      return toggles.notifyOutForDelivery !== false;
    case 'delivered':
      return toggles.notifyDelivered !== false;
    case 'rejected':
      return toggles.notifyCancellationAccepted !== false;
    case 'cancellation_declined':
      return toggles.notifyCancellationDeclined !== false;
    default:
      return true;
  }
}

export async function sendOrderStatusEmail(
  order: Order,
  status: OrderStatus,
  settings?: RestaurantSettings
): Promise<{ success: boolean; message?: string; skipped?: boolean }> {
  const recipientEmail = order.customerEmail?.trim();
  if (!recipientEmail || !recipientEmail.includes('@')) {
    return { success: false, message: 'No customer email provided for this order' };
  }

  if (!shouldSendEmailForStatus(status, settings)) {
    return { success: true, skipped: true, message: `Notification for "${status}" is disabled in settings.` };
  }

  try {
    const res = await fetch('/api/send-order-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order,
        status,
        recipientEmail,
        settings,
      }),
    });
    const result = await res.json();
    return result;
  } catch (err: any) {
    console.warn('sendOrderStatusEmail error:', err);
    return { success: false, message: err?.message || 'Network error sending email' };
  }
}
