import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  setLogLevel,
} from 'firebase/firestore';
import {
  getAuth,
  initializeAuth,
  browserLocalPersistence,
  browserSessionPersistence,
  inMemoryPersistence,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut as fbSignOut,
} from 'firebase/auth';
import { getStorage } from 'firebase/storage';

// Silence non-fatal Firestore internal warnings (e.g. backend offline/wait timeout)
try {
  setLogLevel('silent');
} catch {}

export const firebaseConfig = {
  apiKey: "AIzaSyBNb0ksbQZP9TNKj3dYL-k1u_aHZTuu-cM",
  authDomain: "swadeep-2e33a.firebaseapp.com",
  projectId: "swadeep-2e33a",
  storageBucket: "swadeep-2e33a.firebasestorage.app",
  messagingSenderId: "107876066770",
  appId: "1:107876066770:web:7970267951e6dc28f9540b",
  firestoreDatabaseId: "ai-studio-swadeep-c9f5f4f9-12f6-4ef3-a3b0-884128973d8b"
};

// Initialize Firebase App safely (singleton)
export const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

export const FIRESTORE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;

// Initialize Firestore targeting the dedicated cloud database with robust multi-tab offline cache
export const db = (() => {
  try {
    let cacheConfig;
    try {
      cacheConfig = persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      });
    } catch {
      cacheConfig = memoryLocalCache();
    }

    return initializeFirestore(
      app,
      {
        ignoreUndefinedProperties: true,
        localCache: cacheConfig,
        experimentalAutoDetectLongPolling: true,
      },
      FIRESTORE_DATABASE_ID
    );
  } catch {
    return getFirestore(app, FIRESTORE_DATABASE_ID);
  }
})();

// Initialize Auth with localStorage & session persistence to avoid IndexedDB "Database is closing/hidden" issues
export const auth = (() => {
  try {
    return initializeAuth(app, {
      persistence: [browserLocalPersistence, browserSessionPersistence, inMemoryPersistence],
    });
  } catch {
    return getAuth(app);
  }
})();

export const storage = getStorage(app);

// Isolated secondary Firebase App & Auth instance strictly for provisioning manual Staff/Admin IDs
// so the currently logged-in Admin session on primary `auth` is never signed out.
const PROVISIONER_APP_NAME = 'SwadeepStaffProvisionerApp';

function getProvisionerAuth() {
  const existing = getApps().find((a) => a.name === PROVISIONER_APP_NAME);
  const provApp = existing || initializeApp(firebaseConfig, PROVISIONER_APP_NAME);
  try {
    return initializeAuth(provApp, {
      persistence: inMemoryPersistence,
    });
  } catch {
    return getAuth(provApp);
  }
}

/**
 * Normalizes any manual ID, username, phone, or email into a valid Firebase Auth email.
 */
export function normalizeToFirebaseEmail(rawIdOrEmail: string): string {
  const clean = String(rawIdOrEmail || '').trim().toLowerCase();
  if (!clean) return '';
  if (clean.includes('@')) return clean;
  const safeLocal = clean.replace(/[^a-z0-9._-]/g, '') || 'staff';
  return `${safeLocal}@staff.swadeep.app`;
}

/**
 * Ensures passwords/PINs shorter than 6 chars (e.g. 4-digit PINs) satisfy Firebase Auth's 6-char minimum.
 */
export function normalizeToFirebasePassword(rawPassword: string): string {
  const clean = String(rawPassword || '').trim();
  if (clean.length >= 6) return clean;
  return `swd#${clean}#pin`;
}

/**
 * Feeds a manually added Admin or Staff ID & password directly into Firebase Authentication
 * without affecting the primary logged-in Admin user.
 */
export async function provisionFirebaseAccount(
  rawIdOrEmail: string,
  rawPassword: string
): Promise<{ uid?: string; authEmail: string }> {
  const authEmail = normalizeToFirebaseEmail(rawIdOrEmail);
  const fbPassword = normalizeToFirebasePassword(rawPassword);
  if (!authEmail || !rawPassword) {
    return { authEmail };
  }

  const provAuth = getProvisionerAuth();
  try {
    const cred = await createUserWithEmailAndPassword(provAuth, authEmail, fbPassword);
    const uid = cred.user?.uid;
    await fbSignOut(provAuth).catch(() => {});
    return { uid, authEmail };
  } catch (err: any) {
    const code = String(err?.code || '');
    if (code === 'auth/email-already-in-use') {
      try {
        const existingCred = await signInWithEmailAndPassword(provAuth, authEmail, fbPassword);
        const uid = existingCred.user?.uid;
        await fbSignOut(provAuth).catch(() => {});
        return { uid, authEmail };
      } catch {
        await fbSignOut(provAuth).catch(() => {});
        return { authEmail };
      }
    }
    await fbSignOut(provAuth).catch(() => {});
    return { authEmail };
  }
}

/**
 * Verifies a Staff or Admin login ID & password against Firebase Authentication
 * using the isolated secondary Auth instance so that Staff logins ('kitchen', 'preparing', 'delivery')
 * never set `auth.currentUser` on the primary Master Admin Auth instance.
 */
export async function verifyFirebaseAccountCredentials(
  rawIdOrEmail: string,
  rawPassword: string
): Promise<boolean> {
  const authEmail = normalizeToFirebaseEmail(rawIdOrEmail);
  const normalizedPw = normalizeToFirebasePassword(rawPassword);
  if (!authEmail || !rawPassword) return false;

  const provAuth = getProvisionerAuth();
  try {
    await signInWithEmailAndPassword(provAuth, authEmail, normalizedPw);
    await fbSignOut(provAuth).catch(() => {});
    return true;
  } catch {
    if (normalizedPw !== rawPassword) {
      try {
        await signInWithEmailAndPassword(provAuth, authEmail, rawPassword);
        await fbSignOut(provAuth).catch(() => {});
        return true;
      } catch {}
    }
    await fbSignOut(provAuth).catch(() => {});
    return false;
  }
}



