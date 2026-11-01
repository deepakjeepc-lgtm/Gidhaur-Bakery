const STAFF_TOKEN_KEY = 'swadeep_staff_auth_token';
const FIREBASE_TOKEN_KEY = 'swadeep_firebase_id_token';
const DEVICE_ID_KEY = 'swadeep_device_id';
const ORDER_TIMESTAMPS_KEY = 'swadeep_order_rate_timestamps';

const ORDER_RATE_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
export const MAX_ORDERS_PER_10_MIN = 5;

const DUMMY_SEQUENTIAL_PHONES = new Set([
  '1234567890',
  '0123456789',
  '9876543210',
  '0987654321',
]);

function setClientCookie(name: string, value: string, maxAgeSeconds: number): void {
  try {
    if (typeof document === 'undefined') return;
    const isSecure = typeof window !== 'undefined' && window.location?.protocol === 'https:';
    const sameSite = isSecure ? 'SameSite=None; Secure' : 'SameSite=Lax';
    document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSeconds}; ${sameSite}`;
  } catch {}
}

export function getOrCreateDeviceId(): string {
  try {
    let existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.length >= 10) {
      setClientCookie('swadeep_device_id', existing, 365 * 24 * 60 * 60);
      return existing;
    }
    const randomPart =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    existing = `dev-${randomPart}`;
    localStorage.setItem(DEVICE_ID_KEY, existing);
    setClientCookie('swadeep_device_id', existing, 365 * 24 * 60 * 60);
    return existing;
  } catch {
    return 'dev-fallback-client';
  }
}

export function getStaffAuthToken(): string | null {
  try {
    return localStorage.getItem(STAFF_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function saveStaffAuthToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(STAFF_TOKEN_KEY, token);
      setClientCookie('swadeep_staff_token', token, 7 * 24 * 60 * 60);
    } else {
      localStorage.removeItem(STAFF_TOKEN_KEY);
      setClientCookie('swadeep_staff_token', '', 0);
    }
  } catch {}
}

export function getFirebaseIdToken(): string | null {
  try {
    return localStorage.getItem(FIREBASE_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function saveFirebaseIdToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(FIREBASE_TOKEN_KEY, token);
      setClientCookie('swadeep_firebase_token', token, 3600);
    } else {
      localStorage.removeItem(FIREBASE_TOKEN_KEY);
      setClientCookie('swadeep_firebase_token', '', 0);
    }
  } catch {}
}

export function clearStaffAuthToken(): void {
  try {
    localStorage.removeItem(STAFF_TOKEN_KEY);
    localStorage.removeItem(FIREBASE_TOKEN_KEY);
    setClientCookie('swadeep_staff_token', '', 0);
    setClientCookie('swadeep_firebase_token', '', 0);
  } catch {}
}

export function getStaffAuthHeaders(extraHeaders?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Device-Id': getOrCreateDeviceId(),
    ...(extraHeaders || {}),
  };
  const staffToken = getStaffAuthToken();
  if (staffToken) {
    headers['X-Staff-Token'] = staffToken;
  }
  const fbToken = getFirebaseIdToken();
  if (fbToken) {
    headers['X-Firebase-Token'] = fbToken;
  }
  return headers;
}

/**
 * Validates a 10-digit customer mobile number:
 * - Must be exactly 10 numeric digits
 * - Blocks repeated identical digits (0000000000 through 9999999999)
 * - Blocks sequential dummy numbers (1234567890, 9876543210, etc.)
 */
export function validateTenDigitPhone(rawPhone: string): {
  valid: boolean;
  error?: string;
} {
  const clean = String(rawPhone || '').trim().replace(/\D/g, '');
  if (!clean || clean.length !== 10) {
    return { valid: false, error: 'Enter valid 10-digit mobile number' };
  }
  if (/^(\d)\1{9}$/.test(clean)) {
    return {
      valid: false,
      error: 'Repeated digits (e.g. 9999999999) are not allowed. Enter a real 10-digit number.',
    };
  }
  if (DUMMY_SEQUENTIAL_PHONES.has(clean)) {
    return {
      valid: false,
      error: 'Invalid sequential phone number. Enter a real 10-digit mobile number.',
    };
  }
  return { valid: true };
}

/**
 * Enforces Max 5 Orders per 10 Minutes per Device on the client before any Firestore/API call.
 */
export function checkClientOrderRateLimit(): {
  allowed: boolean;
  waitMinutes: number;
  remaining: number;
} {
  try {
    const now = Date.now();
    const raw = localStorage.getItem(ORDER_TIMESTAMPS_KEY);
    const list: number[] = raw ? JSON.parse(raw) : [];
    const active = Array.isArray(list)
      ? list.filter((ts) => typeof ts === 'number' && now - ts < ORDER_RATE_WINDOW_MS)
      : [];
    localStorage.setItem(ORDER_TIMESTAMPS_KEY, JSON.stringify(active));

    if (active.length >= MAX_ORDERS_PER_10_MIN) {
      const oldest = active[0];
      const waitMs = Math.max(1000, ORDER_RATE_WINDOW_MS - (now - oldest));
      return {
        allowed: false,
        waitMinutes: Math.max(1, Math.ceil(waitMs / 60000)),
        remaining: 0,
      };
    }

    return {
      allowed: true,
      waitMinutes: 0,
      remaining: MAX_ORDERS_PER_10_MIN - active.length,
    };
  } catch {
    return { allowed: true, waitMinutes: 0, remaining: MAX_ORDERS_PER_10_MIN };
  }
}

export function recordClientOrderPlacement(): void {
  try {
    const now = Date.now();
    const raw = localStorage.getItem(ORDER_TIMESTAMPS_KEY);
    const list: number[] = raw ? JSON.parse(raw) : [];
    const active = Array.isArray(list)
      ? list.filter((ts) => typeof ts === 'number' && now - ts < ORDER_RATE_WINDOW_MS)
      : [];
    active.push(now);
    localStorage.setItem(ORDER_TIMESTAMPS_KEY, JSON.stringify(active));
  } catch {}
}

let fetchInterceptorInstalled = false;

/**
 * Installs a transparent window.fetch interceptor that automatically attaches
 * X-Device-Id and X-Staff-Token headers to all same-origin /api/* requests,
 * and falls back gracefully to same-origin cookies when window.fetch is a getter-only property.
 */
export function installSecurityFetchInterceptor(): void {
  if (typeof window === 'undefined' || fetchInterceptorInstalled) return;
  fetchInterceptorInstalled = true;

  const originalFetch = window.fetch.bind(window);
  const deviceId = getOrCreateDeviceId();
  const initialToken = getStaffAuthToken();
  if (initialToken) {
    setClientCookie('swadeep_staff_token', initialToken, 7 * 24 * 60 * 60);
  }

  const wrappedFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    try {
      const urlStr =
        typeof input === 'string'
          ? input
          : input instanceof URL
          ? input.toString()
          : input?.url || '';

      const isInternalApi =
        urlStr.startsWith('/api/') ||
        (typeof window !== 'undefined' && urlStr.startsWith(`${window.location.origin}/api/`));

      if (isInternalApi) {
        const headers = new Headers(init?.headers || {});
        if (!headers.has('X-Device-Id')) {
          headers.set('X-Device-Id', deviceId);
        }
        const token = getStaffAuthToken();
        if (token && !headers.has('X-Staff-Token')) {
          headers.set('X-Staff-Token', token);
        }
        const fbToken = getFirebaseIdToken();
        if (fbToken && !headers.has('X-Firebase-Token')) {
          headers.set('X-Firebase-Token', fbToken);
        }
        return originalFetch(input, {
          ...init,
          headers,
        });
      }
    } catch {
      // Fallback to native fetch if header construction fails
    }
    return originalFetch(input, init);
  };

  try {
    const descriptor =
      Object.getOwnPropertyDescriptor(window, 'fetch') ||
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(window), 'fetch');
    if (!descriptor || descriptor.writable) {
      window.fetch = wrappedFetch;
    } else if (descriptor.configurable) {
      Object.defineProperty(window, 'fetch', {
        value: wrappedFetch,
        writable: true,
        configurable: true,
      });
    }
  } catch {
    // Host environment locks window.fetch as a non-configurable getter; cookie sync handles auth & device ID
  }
}
