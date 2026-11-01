import { doc } from 'firebase/firestore';
import { db } from '../../firebase/config';
import { guardedGetDoc } from '../../services/firestoreReadGuard';
import { guardedSetDoc } from '../../services/firestoreWriteGuard';

export interface UserPresetsData {
  profilePhotos: string[];
  profileBanners: string[];
  updatedAt?: number;
}

const LOCAL_STORAGE_KEY = 'swadeep_user_presets';

// Default initial curated avatars (SVG data URIs)
export const DEFAULT_AVATARS: string[] = [
  // 1. Bakery Chef
  `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" rx="40" fill="%23FFF1F2"/><circle cx="40" cy="46" r="18" fill="%23FDBA74"/><circle cx="34" cy="44" r="2.5" fill="%231F2937"/><circle cx="46" cy="44" r="2.5" fill="%231F2937"/><circle cx="30" cy="49" r="3" fill="%23FB7185" fill-opacity="0.6"/><circle cx="50" cy="49" r="3" fill="%23FB7185" fill-opacity="0.6"/><path d="M35 51 Q40 56 45 51" stroke="%231F2937" stroke-width="2.5" fill="none" stroke-linecap="round"/><path d="M26 34 C26 24 33 20 40 20 C47 20 54 24 54 34 Z" fill="%23F43F5E"/><rect x="25" y="32" width="30" height="6" rx="3" fill="%23FFE4E6"/><circle cx="40" cy="18" r="3.5" fill="%23F43F5E"/></svg>`,
  // 2. Birthday Cake
  `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" rx="40" fill="%23FEF3C7"/><path d="M22 48 H58 V62 H22 Z" rx="4" fill="%23F59E0B"/><path d="M26 36 H54 V48 H26 Z" rx="3" fill="%23FDE68A"/><rect x="38" y="24" width="4" height="12" fill="%23EF4444"/><circle cx="40" cy="20" r="3" fill="%23FBBF24"/><circle cx="30" cy="42" r="2" fill="%23EF4444"/><circle cx="40" cy="42" r="2" fill="%2310B981"/><circle cx="50" cy="42" r="2" fill="%233B82F6"/></svg>`,
  // 3. Sweet Cupcake
  `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" rx="40" fill="%23FDF2F8"/><path d="M28 46 L32 64 H48 L52 46 Z" fill="%23D97706"/><path d="M24 46 C24 36 32 30 40 30 C48 30 56 36 56 46 Z" fill="%23F472B6"/><circle cx="40" cy="26" r="4.5" fill="%23DC2626"/><circle cx="34" cy="40" r="1.5" fill="%23FFFFFF"/><circle cx="42" cy="38" r="1.5" fill="%23FFFFFF"/><circle cx="47" cy="42" r="1.5" fill="%23FFFFFF"/></svg>`,
  // 4. Strawberry Pastry
  `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" rx="40" fill="%23ECFDF5"/><circle cx="40" cy="45" r="18" fill="%23F87171"/><path d="M34 27 L40 23 L46 27 L40 30 Z" fill="%2310B981"/><circle cx="34" cy="40" r="1.5" fill="%23FEF08A"/><circle cx="42" cy="38" r="1.5" fill="%23FEF08A"/><circle cx="38" cy="48" r="1.5" fill="%23FEF08A"/><circle cx="46" cy="46" r="1.5" fill="%23FEF08A"/></svg>`,
  // 5. Golden Donut
  `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" rx="40" fill="%23EEF2FF"/><circle cx="40" cy="40" r="22" fill="%23F59E0B"/><circle cx="40" cy="40" r="19" fill="%23EC4899"/><circle cx="40" cy="40" r="8" fill="%23EEF2FF"/><circle cx="32" cy="30" r="1.5" fill="%2360A5FA"/><circle cx="48" cy="32" r="1.5" fill="%2334D399"/><circle cx="30" cy="45" r="1.5" fill="%23FBBF24"/><circle cx="49" cy="46" r="1.5" fill="%23FFFFFF"/></svg>`,
  // 6. Foodie Star
  `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" rx="40" fill="%23FFFBEB"/><circle cx="40" cy="40" r="20" fill="%23FBBF24"/><circle cx="33" cy="37" r="2.5" fill="%2378350F"/><circle cx="47" cy="37" r="2.5" fill="%2378350F"/><circle cx="28" cy="43" r="3" fill="%23F87171" fill-opacity="0.5"/><circle cx="52" cy="43" r="3" fill="%23F87171" fill-opacity="0.5"/><path d="M35 45 Q40 50 45 45" stroke="%2378350F" stroke-width="2.5" fill="none" stroke-linecap="round"/></svg>`,
  // 7. Hot Cocoa Mug
  `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" rx="40" fill="%23F5F3FF"/><rect x="25" y="32" width="26" height="28" rx="6" fill="%238B5CF6"/><path d="M51 38 C56 38 58 42 58 46 C58 50 56 54 51 54" stroke="%238B5CF6" stroke-width="3.5" fill="none" stroke-linecap="round"/><circle cx="34" cy="30" r="4" fill="%23FFFFFF"/><circle cx="42" cy="29" r="4" fill="%23FFFFFF"/></svg>`,
  // 8. French Croissant
  `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" rx="40" fill="%23FFF7ED"/><path d="M20 48 Q40 22 60 48 Q40 38 20 48 Z" fill="%23D97706"/><path d="M26 46 Q40 28 54 46" stroke="%23F59E0B" stroke-width="3" fill="none"/></svg>`,
];

// Default initial curated banners (SVG data URIs / CSS gradients)
export const DEFAULT_BANNERS: string[] = [
  // 1. Soft Cloud Pastel (Default)
  'linear-gradient(135deg, #DBEAFE 0%, #E0E7FF 50%, #F3E8FF 100%)',
  // 2. Sweet Rose & Peach
  'linear-gradient(135deg, #FFE4E6 0%, #FECDD3 50%, #FED7AA 100%)',
  // 3. Golden Caramel Honey
  'linear-gradient(135deg, #FEF3C7 0%, #FDE68A 50%, #FED7AA 100%)',
  // 4. Fresh Mint & Sage
  'linear-gradient(135deg, #D1FAE5 0%, #A7F3D0 50%, #E0E7FF 100%)',
  // 5. Lavender Twilight
  'linear-gradient(135deg, #EDE9FE 0%, #DDD6FE 50%, #FCE7F3 100%)',
  // 6. Sunset Apricot
  'linear-gradient(135deg, #FFEDD5 0%, #FDBA74 50%, #F472B6 100%)',
  // 7. Oceanic Breeze
  'linear-gradient(135deg, #E0F2FE 0%, #BAE6FD 50%, #C7D2FE 100%)',
  // 8. Celebration Confetti
  'linear-gradient(135deg, #FDF2F8 0%, #FCE7F3 40%, #FEF9C3 100%)',
];

export function getCachedUserPresets(): UserPresetsData {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.profilePhotos) && Array.isArray(parsed.profileBanners)) {
        return {
          profilePhotos: parsed.profilePhotos.length > 0 ? parsed.profilePhotos : DEFAULT_AVATARS,
          profileBanners: parsed.profileBanners.length > 0 ? parsed.profileBanners : DEFAULT_BANNERS,
          updatedAt: parsed.updatedAt || Date.now(),
        };
      }
    }
  } catch {}

  return {
    profilePhotos: DEFAULT_AVATARS,
    profileBanners: DEFAULT_BANNERS,
    updatedAt: Date.now(),
  };
}

export async function fetchUserPresets(): Promise<UserPresetsData> {
  const local = getCachedUserPresets();

  try {
    const snap = await guardedGetDoc(doc(db, 'settings', 'user_presets'), 'userPresets.fetch');
    if (snap.exists()) {
      const data = snap.data() as any;
      const remotePhotos = Array.isArray(data?.profilePhotos) ? data.profilePhotos : [];
      const remoteBanners = Array.isArray(data?.profileBanners) ? data.profileBanners : [];

      const merged: UserPresetsData = {
        profilePhotos: remotePhotos.length > 0 ? remotePhotos : local.profilePhotos,
        profileBanners: remoteBanners.length > 0 ? remoteBanners : local.profileBanners,
        updatedAt: data?.updatedAt || Date.now(),
      };

      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(merged));
      } catch {}

      return merged;
    } else {
      // Seed initial defaults if document doesn't exist yet
      await guardedSetDoc(
        doc(db, 'settings', 'user_presets'),
        {
          profilePhotos: DEFAULT_AVATARS,
          profileBanners: DEFAULT_BANNERS,
          updatedAt: Date.now(),
        },
        undefined,
        'userPresets.seedInitial'
      );
    }
  } catch (err) {
    console.debug('userPresets fetch fallback to local:', err);
  }

  return local;
}

export async function saveUserPresets(presets: UserPresetsData): Promise<void> {
  const payload: UserPresetsData = {
    profilePhotos: presets.profilePhotos.slice(0, 50),
    profileBanners: presets.profileBanners.slice(0, 50),
    updatedAt: Date.now(),
  };

  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(payload));
  } catch {}

  window.dispatchEvent(new CustomEvent('swadeep_user_presets_updated', { detail: payload }));

  await guardedSetDoc(
    doc(db, 'settings', 'user_presets'),
    payload,
    { merge: true },
    'userPresets.save'
  );
}

/**
 * Fast, zero-lag image compression (default 30% compressed -> quality = 0.70)
 * Uses object URLs and WebP encoding to preserve transparency (e.g. for coins) while minimizing size.
 */
export function compressImageFile(file: File, maxDim: number, quality: number = 0.7): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      let width = img.width;
      let height = img.height;

      if (width > height) {
        if (width > maxDim) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        }
      } else {
        if (height > maxDim) {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context unavailable'));
        return;
      }

      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      // Use image/webp so 30% compression (quality = 0.7) works on both transparent PNGs and photos
      let dataUrl = canvas.toDataURL('image/webp', quality);
      if (!dataUrl.startsWith('data:image/webp')) {
        dataUrl = canvas.toDataURL('image/jpeg', quality);
      }
      resolve(dataUrl);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(objectUrl);
      reject(err);
    };
    img.src = objectUrl;
  });
}
