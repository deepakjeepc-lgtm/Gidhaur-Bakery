import React, { useState, useEffect, useRef } from 'react';
import {
  Smartphone,
  MapPin,
  Cake,
  Camera,
  Phone,
  MessageCircle,
  Instagram,
  ChevronRight,
  ChevronDown,
  Heart,
  ShoppingBag,
  LogOut,
  User,
  Mail,
  Check,
  X,
  Palette,
  ShieldCheck,
  Loader2,
  Pencil,
  Bike,
  ChefHat,
  PackageCheck,
  Bell,
} from 'lucide-react';
import { updateProfile } from 'firebase/auth';
import { triggerHaptic } from '../utils/haptics';
import { useAuth } from '../context/AuthContext';
import { registerPushSubscription, triggerServerTestPush } from '../utils/sound';
import { getCustomerTrackedOrderIds } from '../services/customerNotificationService';
import { GBCoin } from './GBCoin';
import {
  CustomerProfileData,
  getCachedCustomerProfile,
  fetchCustomerProfile,
  updateCustomerProfile,
  directVerifyCustomerPhone,
  setCachedCustomerProfile,
  getEffectiveUserRole,
  getRewardRules,
  getEffectiveSpendableCoins,
} from './customerUserHelper';
import {
  getCachedUserPresets,
  UserPresetsData,
} from './admin/userPresetsHelper';
import { CustomerAuthScreen } from './CustomerAuthScreen';
import { BakeryRewardsWalletView } from './BakeryRewardsWalletView';
import { SavedAddressesView } from './SavedAddressesView';

interface CustomerProfileViewProps {
  isOpen: boolean;
  onClose: () => void;
  likedCount: number;
  ordersCount: number;
  phone?: string;
  whatsapp?: string;
  onOpenOrders: () => void;
  onOpenLikedItems: () => void;
  onOpenAdminPanel?: () => void;
  previewProfile?: CustomerProfileData | null;
}

export const CustomerProfileView: React.FC<CustomerProfileViewProps> = ({
  isOpen,
  onClose,
  likedCount,
  ordersCount,
  phone = '919931860960',
  whatsapp = '919931860960',
  onOpenOrders,
  onOpenLikedItems,
  onOpenAdminPanel,
  previewProfile,
}) => {
  const [toastFeature, setToastFeature] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Profile inline disclosure state (default collapsed per user requirement)
  const [isProfileExpanded, setIsProfileExpanded] = useState(false);
  const [isLogoutConfirmOpen, setIsLogoutConfirmOpen] = useState(false);

  // Auth & Profile Data
  const { user, signOut } = useAuth();
  const [customerProfile, setCustomerProfile] = useState<CustomerProfileData | null>(() =>
    previewProfile || getCachedCustomerProfile()
  );

  // Full-Screen Auth Screen Modal State
  const [isAuthScreenOpen, setIsAuthScreenOpen] = useState(false);

  // Avatar & Banner Customization Picker Modals
  const [isAvatarPickerOpen, setIsAvatarPickerOpen] = useState(false);
  const [isBannerPickerOpen, setIsBannerPickerOpen] = useState(false);
  const [presets, setPresets] = useState<UserPresetsData>(() => getCachedUserPresets());

  // Phone Linking / Direct Verification State
  const [isPhoneVerifyOpen, setIsPhoneVerifyOpen] = useState(false);
  const [verifyPhoneInput, setVerifyPhoneInput] = useState('');
  const [isVerifyingPhone, setIsVerifyingPhone] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  // Profile Field Editing States (Name and Phone)
  const [isEditingName, setIsEditingName] = useState(false);
  const [nameEditInput, setNameEditInput] = useState('');
  const [isSavingName, setIsSavingName] = useState(false);

  const [isEditingPhone, setIsEditingPhone] = useState(false);
  const [phoneEditInput, setPhoneEditInput] = useState('');
  const [isSavingPhone, setIsSavingPhone] = useState(false);
  const [isRewardsWalletOpen, setIsRewardsWalletOpen] = useState(false);
  const [isSavedAddressesOpen, setIsSavedAddressesOpen] = useState(false);
  const [pushStatus, setPushStatus] = useState<string>(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return Notification.permission;
    }
    return 'default';
  });

  const handleTogglePushNotifications = async () => {
    triggerHaptic('medium');
    let savedGuestPhone = '';
    try {
      const rawGuest = localStorage.getItem('swadeep_customer_profile');
      if (rawGuest) {
        const parsed = JSON.parse(rawGuest);
        savedGuestPhone = String(parsed?.phone || parsed?.PHONE || '');
      }
    } catch {}

    const activeProf = previewProfile || customerProfile;
    const resolvedPhone = String(
      activeProf?.PHONE || (activeProf as any)?.phone || user?.phoneNumber || savedGuestPhone || ''
    )
      .replace(/\D/g, '')
      .slice(-10);
    const resolvedEmail = String(activeProf?.EMAIL || user?.email || '').trim().toLowerCase();

    const granted = await registerPushSubscription('customer', {
      phone: resolvedPhone,
      email: resolvedEmail,
      orderIds: getCustomerTrackedOrderIds(),
    });

    const role = getEffectiveUserRole(user, activeProf);
    if (granted && (role === 'admin' || role === 'kitchen' || role === 'prep' || role === 'rider')) {
      const mappedRole =
        role === 'prep' ? 'preparing' : role === 'rider' ? 'delivery' : role;
      await registerPushSubscription(mappedRole, {
        staffId: user?.uid || activeProf?.uid || '',
        email: resolvedEmail,
        phone: resolvedPhone,
        isAdminDevice: true,
      }).catch(() => {});
    }

    if (typeof window !== 'undefined' && 'Notification' in window) {
      setPushStatus(Notification.permission);
    }
    if (granted) {
      triggerHaptic('success');
      triggerServerTestPush(role === 'admin' ? 'admin' : 'customer', 4).catch(() => {});
      setToastFeature('Lock Screen Alerts Active! Lock phone now for 4s test alert');
    } else {
      triggerHaptic('warning');
      setToastFeature('Please allow notifications in device settings');
    }
  };

  // Synchronize customer profile from cache or previewProfile and listen for updates
  useEffect(() => {
    if (previewProfile) {
      setCustomerProfile(previewProfile);
      return;
    }
    if (!user) {
      setCustomerProfile(null);
      return;
    }

    // Initialize from fast memory/local cache first
    const cached = getCachedCustomerProfile();
    if (cached) {
      setCustomerProfile(cached);
    } else if (user.uid) {
      // Only fetch if cache is completely absent
      fetchCustomerProfile(user.uid).then((prof) => {
        if (prof) setCustomerProfile(prof);
      });
    }

    const handleProfileUpdate = (e: Event) => {
      const detail = (e as CustomEvent<CustomerProfileData>).detail;
      if (detail) setCustomerProfile(detail);
    };
    window.addEventListener('swadeep_customer_profile_updated', handleProfileUpdate);
    return () => window.removeEventListener('swadeep_customer_profile_updated', handleProfileUpdate);
  }, [user, previewProfile]);

  // Lock background body scroll when profile overlay is open to avoid background scroll lag
  useEffect(() => {
    if (isOpen) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      if (containerRef.current) {
        containerRef.current.scrollTop = 0;
      }
      return () => {
        document.body.style.overflow = prevOverflow;
      };
    }
  }, [isOpen]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  if (!isOpen) return null;

  const triggerFeatureToast = (featureName: string) => {
    triggerHaptic('selection');
    setToastFeature(featureName);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastFeature(null);
    }, 2500);
  };

  const isPreviewMode = Boolean(previewProfile);
  const effectiveProfile = previewProfile || customerProfile;
  const targetUid = previewProfile?.uid || user?.uid;
  const hasActiveSession = Boolean(user || isPreviewMode);

  const handleLogOut = async () => {
    triggerHaptic('medium');
    setIsLogoutConfirmOpen(false);
    if (isPreviewMode) {
      onClose();
      return;
    }
    try {
      sessionStorage.removeItem('swadeep_guest_session');
      localStorage.removeItem('swadeep_active_staff_session');
      localStorage.removeItem('swadeep_auth_cached');
      localStorage.removeItem('swadeep_is_admin_device');
      localStorage.removeItem('swadeep_customer_profile');
      sessionStorage.removeItem('swadeep_customer_profile');
      localStorage.setItem('swadeep_active_view', 'home');
      sessionStorage.setItem('swadeep_active_view', 'home');
      setCachedCustomerProfile(null);
      setCustomerProfile(null);
      window.dispatchEvent(new CustomEvent('swadeep_staff_session_recovered', { detail: null }));
      window.dispatchEvent(new CustomEvent('swadeep_customer_profile_updated', { detail: null }));
      if (signOut) {
        await signOut();
      }
    } catch {
      // ignore storage errors
    }
    onClose();
  };

  const handleSelectAvatar = async (photoUrl: string) => {
    triggerHaptic('selection');
    setIsAvatarPickerOpen(false);
    if (targetUid) {
      await updateCustomerProfile(targetUid, { profilePhoto: photoUrl });
      const updated = getCachedCustomerProfile();
      if (updated) setCustomerProfile(updated);
      else if (previewProfile) setCustomerProfile({ ...previewProfile, profilePhoto: photoUrl });
    }
  };

  const handleSelectBanner = async (bannerUrl: string) => {
    triggerHaptic('selection');
    setIsBannerPickerOpen(false);
    if (targetUid) {
      await updateCustomerProfile(targetUid, { bannerPhoto: bannerUrl });
      const updated = getCachedCustomerProfile();
      if (updated) setCustomerProfile(updated);
      else if (previewProfile) setCustomerProfile({ ...previewProfile, bannerPhoto: bannerUrl });
    }
  };

  // Direct Modal Verification for newly entered numbers
  const handleConfirmPhoneVerify = async () => {
    if (!targetUid) return;
    const raw = verifyPhoneInput.trim();
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 10) {
      setVerifyError('Please enter a valid 10-digit mobile number.');
      return;
    }

    setIsVerifyingPhone(true);
    setVerifyError(null);
    triggerHaptic('medium');

    try {
      if (user) {
        await directVerifyCustomerPhone(user, raw);
      } else {
        await updateCustomerProfile(targetUid, { PHONE: raw, phoneVerified: true });
      }
      triggerHaptic('success');
      const updated = getCachedCustomerProfile();
      if (updated) setCustomerProfile(updated);
      else if (previewProfile) setCustomerProfile({ ...previewProfile, PHONE: raw, phoneVerified: true });
      setIsPhoneVerifyOpen(false);
      triggerFeatureToast('Phone verified successfully! ✓');
    } catch (err) {
      console.debug('Phone verification note:', err);
      setVerifyError('Failed to verify phone number. Please try again.');
    } finally {
      setIsVerifyingPhone(false);
    }
  };

  // Name Editing Handlers
  const handleStartEditName = () => {
    triggerHaptic('selection');
    setNameEditInput(customerName || 'Deepak Kumar');
    setIsEditingName(true);
  };

  const handleSaveName = async () => {
    if (!targetUid) return;
    const clean = nameEditInput.trim();
    if (!clean) {
      triggerFeatureToast('Please enter a valid name');
      return;
    }
    setIsSavingName(true);
    try {
      if (user) {
        try {
          await updateProfile(user, { displayName: clean });
        } catch {}
      }
      await updateCustomerProfile(targetUid, { NAME: clean });
      const updated = getCachedCustomerProfile();
      if (updated) setCustomerProfile(updated);
      else if (previewProfile) setCustomerProfile({ ...previewProfile, NAME: clean });
      setIsEditingName(false);
      triggerHaptic('success');
      triggerFeatureToast('Name updated successfully! ✓');
    } catch (err) {
      console.debug('Error saving name:', err);
      triggerFeatureToast('Failed to update name');
    } finally {
      setIsSavingName(false);
    }
  };

  // Phone Editing Handlers
  const handleStartEditPhone = () => {
    triggerHaptic('selection');
    setPhoneEditInput(customerPhone || '');
    setIsEditingPhone(true);
  };

  const handleSavePhone = async () => {
    if (!targetUid) return;
    const raw = phoneEditInput.trim();
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 10) {
      triggerFeatureToast('Please enter a valid 10-digit mobile number');
      return;
    }
    setIsSavingPhone(true);
    try {
      await updateCustomerProfile(targetUid, {
        PHONE: raw,
        phoneVerified: true,
      });
      const updated = getCachedCustomerProfile();
      if (updated) setCustomerProfile(updated);
      else if (previewProfile) setCustomerProfile({ ...previewProfile, PHONE: raw, phoneVerified: true });
      setIsEditingPhone(false);
      triggerHaptic('success');
      triggerFeatureToast('Phone number updated successfully! ✓');
    } catch (err) {
      console.debug('Error saving phone:', err);
      triggerFeatureToast('Failed to update phone');
    } finally {
      setIsSavingPhone(false);
    }
  };

  const cleanPhone = (phone || '919931860960').replace(/[^\d+]/g, '');
  const cleanWhatsapp = (whatsapp || phone || '919931860960').replace(/\D/g, '');

  // Effective Customer Info
  const customerName = previewProfile
    ? previewProfile.NAME || 'Deepak Kumar'
    : user
    ? customerProfile?.NAME && customerProfile.NAME !== 'Foodie Member'
      ? customerProfile.NAME
      : user.displayName ||
        (user.email
          ? user.email.toLowerCase().includes('deepak')
            ? 'Deepak Kumar'
            : user.email.split('@')[0]
          : 'Deepak Kumar')
    : '';

  const customerPhone = previewProfile
    ? previewProfile.PHONE || ''
    : user
    ? customerProfile?.PHONE || user.phoneNumber || ''
    : '';

  const customerEmail = previewProfile
    ? previewProfile.EMAIL || ''
    : user
    ? customerProfile?.EMAIL || user.email || ''
    : '';

  const isPhoneVerified = Boolean(
    previewProfile ? previewProfile.phoneVerified : customerProfile?.phoneVerified
  );
  const activeUserRole = previewProfile
    ? previewProfile.role || 'user'
    : user
    ? getEffectiveUserRole(user, customerProfile)
    : 'user';
  const hasRoleConsole = Boolean(
    hasActiveSession && ['admin', 'rider', 'kitchen', 'prep'].includes(activeUserRole)
  );

  const activeAvatar =
    (previewProfile ? previewProfile.profilePhoto : customerProfile?.profilePhoto) ||
    presets.profilePhotos[0] ||
    '';
  const activeBanner =
    (previewProfile ? previewProfile.bannerPhoto : customerProfile?.bannerPhoto) ||
    presets.profileBanners[0] ||
    '';
  const isBannerGradient =
    activeBanner.startsWith('linear-gradient') || activeBanner.startsWith('radial-gradient');

  // 18 vertical color ticks for exp. segmented progress bar
  const expTicks = [
    'bg-[#F43F5E]',
    'bg-[#F43F5E]',
    'bg-[#F43F5E]',
    'bg-[#FB7185]',
    'bg-[#F97316]',
    'bg-[#F97316]',
    'bg-[#F59E0B]',
    'bg-[#F59E0B]',
    'bg-[#EAB308]',
    'bg-[#84CC16]',
    'bg-[#10B981]',
    'bg-[#10B981]',
    'bg-[#E5E7EB]',
    'bg-[#E5E7EB]',
    'bg-[#E5E7EB]',
    'bg-[#E5E7EB]',
    'bg-[#E5E7EB]',
    'bg-[#E5E7EB]',
  ];

  const memberFeaturesGroup = [
    {
      id: 'otp-login',
      title: 'One-Tap OTP Login',
      icon: Smartphone,
    },
    {
      id: 'saved-addresses',
      title: 'Saved Addresses',
      icon: MapPin,
    },
    {
      id: 'birthday-celebration',
      title: 'Birthday & Celebration',
      icon: Cake,
    },
    {
      id: 'rewards-wallet',
      title: getRewardRules().walletTitle || 'GB Coin Wallet',
      icon: GBCoin,
    },
    {
      id: 'custom-cake-studio',
      title: 'Custom Cake Studio',
      icon: Camera,
    },
  ];

  return (
    <>
      <div
        ref={containerRef}
        className={`fixed inset-0 ${isPreviewMode ? 'z-[135]' : 'z-50'} bg-[#FFFFFF] overflow-y-auto animate-fadeIn select-none`}
        id="customer-profile-fullscreen-view"
      >
        <div className="w-full max-w-lg mx-auto bg-[#FFFFFF] pb-12 pt-[max(env(safe-area-inset-top,0.75rem),0.75rem)]">
          {/* Main Profile Hero Card (Modern Bento Card Style) */}
          <div className="bg-[#FFFFFF] rounded-[28px] p-3.5 shadow-[0_8px_30px_rgba(0,0,0,0.04)] border border-[#E5E7EB]/80 mx-4 mt-2 mb-5">
            {/* 1. Soft Pastel Cloud Banner with Top-Left ← Back Button & Top-Right Action Button */}
            <div
              className="w-full aspect-[16/5] rounded-[20px] relative overflow-hidden p-3 flex items-start justify-between bg-cover bg-center"
              style={{
                background: isBannerGradient
                  ? activeBanner
                  : activeBanner
                  ? `url(${activeBanner}) center/cover no-repeat`
                  : 'linear-gradient(135deg, #DBEAFE 0%, #E0E7FF 50%, #F3E8FF 100%)',
              }}
            >
              {/* Soft decorative shapes if gradient */}
              {isBannerGradient && (
                <>
                  <div className="absolute -bottom-6 -left-6 w-28 h-28 rounded-full bg-white/40 pointer-events-none" />
                  <div className="absolute -bottom-8 left-14 w-24 h-24 rounded-full bg-white/35 pointer-events-none" />
                  <div className="absolute -top-6 left-1/3 w-20 h-20 rounded-full bg-white/25 pointer-events-none" />
                  <div className="absolute -bottom-5 right-8 w-24 h-24 rounded-full bg-white/30 pointer-events-none" />
                </>
              )}

              {/* Top-Left Corner of Banner: Sleek White Pill ← Back Button */}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  onClose();
                }}
                className="relative z-10 bg-white/95 hover:bg-white text-[#111827] font-bold text-[12px] px-3.5 py-1.5 rounded-full shadow-sm flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
                id="profile-back-to-store-btn"
              >
                <span>← Back</span>
              </button>

              {/* Top-Right Corner of Banner: Login / Join + OR Change Banner */}
              <div className="flex items-center gap-1.5 relative z-10">
                {hasActiveSession ? (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setIsBannerPickerOpen(true);
                    }}
                    className="bg-white/95 hover:bg-white text-[#111827] font-bold text-[11px] px-3 py-1.5 rounded-full shadow-sm flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer"
                    id="profile-change-banner-btn"
                    title="Choose preset banner"
                  >
                    <Palette className="w-3.5 h-3.5 text-[#007AFF]" />
                    <span>Banner</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setIsAuthScreenOpen(true);
                    }}
                    className="bg-white/95 hover:bg-white text-[#111827] font-bold text-[12px] px-3.5 py-1.5 rounded-full shadow-sm active:scale-95 transition-all cursor-pointer"
                    id="profile-login-join-btn"
                  >
                    Login / Join +
                  </button>
                )}
              </div>
            </div>

            {/* 2. Overlapping Avatar with Colorful Gradient Ring + pts. Meter */}
            <div className="-mt-10 ml-3 flex items-end justify-between pr-2 relative z-10">
              {/* Left Side Avatar */}
              <div className="relative group">
                <div
                  onClick={() => {
                    if (hasActiveSession) {
                      triggerHaptic('selection');
                      setIsAvatarPickerOpen(true);
                    }
                  }}
                  className={`w-20 h-20 rounded-full p-[3px] bg-gradient-to-tr from-[#F43F5E] via-[#F59E0B] to-[#10B981] shadow-md shrink-0 overflow-hidden ${
                    hasActiveSession ? 'cursor-pointer active:scale-95 transition-transform' : ''
                  }`}
                  title={hasActiveSession ? 'Click to change avatar' : 'Avatar'}
                >
                  <div className="bg-white rounded-full w-full h-full flex items-center justify-center overflow-hidden">
                    {activeAvatar ? (
                      <img
                        src={activeAvatar}
                        alt="Profile avatar"
                        className="w-full h-full object-cover rounded-full"
                      />
                    ) : (
                      <User className="w-9 h-9 text-[#111827]" />
                    )}
                  </div>
                </div>

                {hasActiveSession && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setIsAvatarPickerOpen(true);
                    }}
                    className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-white text-[#111827] border border-[#E5E5EA] shadow-xs flex items-center justify-center hover:bg-[#F2F2F7] cursor-pointer"
                    title="Change avatar"
                  >
                    <Camera className="w-3 h-3 text-[#007AFF]" />
                  </button>
                )}
              </div>

              {/* Right Side pts. Multi-Color Segmented Progress Bar */}
              <div className="flex items-center gap-2 pb-1.5">
                <span className="text-[12px] font-semibold text-[#6B7280]">pts.</span>
                <div className="flex items-center gap-[3px]" aria-label="Points progress">
                  {expTicks.map((colorClass, idx) => (
                    <span
                      key={idx}
                      className={`w-[3.5px] h-3.5 rounded-full ${colorClass}`}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* 3. Clean Minimal User Title with Role Badge */}
            <div className="mt-3 px-2 flex items-center gap-2">
              <h2 className="font-bold text-[19px] text-[#111827] tracking-[-0.02em]">
                {customerName || 'Deepak Kumar'}
              </h2>
              {hasRoleConsole && (
                <span className="text-[10px] uppercase tracking-wider font-extrabold bg-[#111827] text-white px-2 py-0.5 rounded-full shadow-2xs">
                  {activeUserRole}
                </span>
              )}
            </div>

            {/* 4. 3-Column Stats Pill Box (Clickable Likes & Orders) */}
            <div className="mt-3.5 bg-[#F8F9FA] border border-[#E5E7EB]/80 rounded-[18px] py-2.5 px-2 grid grid-cols-3 divide-x divide-[#E5E7EB] text-center">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  onOpenLikedItems();
                }}
                className="py-0.5 flex flex-col items-center justify-center cursor-pointer active:scale-95 transition-transform focus:outline-none"
                id="profile-hero-likes-btn"
              >
                <div className="font-bold text-[16px] text-[#111827]">{likedCount}</div>
                <div className="text-[11px] font-medium text-[#6B7280] mt-0.5">Likes</div>
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  onOpenOrders();
                }}
                className="py-0.5 flex flex-col items-center justify-center cursor-pointer active:scale-95 transition-transform focus:outline-none"
                id="profile-hero-orders-btn"
              >
                <div className="font-bold text-[16px] text-[#111827]">{ordersCount}</div>
                <div className="text-[11px] font-medium text-[#6B7280] mt-0.5">Orders</div>
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  setIsRewardsWalletOpen(true);
                }}
                className="py-0.5 flex flex-col items-center justify-center cursor-pointer active:scale-95 transition-transform focus:outline-none"
                id="profile-hero-coins-btn"
              >
                <div className="font-bold text-[16px] text-amber-700 tabular-nums flex items-center justify-center gap-1.5">
                  <GBCoin className="w-5 h-5 object-contain shrink-0" />
                  <span>{hasActiveSession ? getEffectiveSpendableCoins(previewProfile || customerProfile, getRewardRules()) : getRewardRules().welcomeBonusCoins}</span>
                </div>
                <div className="text-[11px] font-medium text-[#6B7280] mt-0.5">
                  {hasActiveSession ? 'Reward Coins' : 'Welcome Coins'}
                </div>
              </button>
            </div>

            {/* 5. Bottom Social / Quick Connect Row */}
            <div className="mt-3 pt-2.5 border-t border-[#F3F4F6] grid grid-cols-3 text-center">
              <button
                type="button"
                onClick={() => triggerFeatureToast('Official Instagram Page')}
                className="text-[#374151] hover:text-[#111827] py-1 flex items-center justify-center gap-1.5 text-[12px] font-semibold active:scale-95 transition-all cursor-pointer"
                aria-label="Instagram"
              >
                <Instagram className="w-4 h-4 stroke-[2]" />
                <span>Instagram</span>
              </button>

              <a
                href={`https://wa.me/${cleanWhatsapp}?text=${encodeURIComponent('Hi Gidhaur Bakery! I have a query.')}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => triggerHaptic('selection')}
                className="text-[#374151] hover:text-[#111827] py-1 flex items-center justify-center gap-1.5 text-[12px] font-semibold active:scale-95 transition-all cursor-pointer"
                aria-label="WhatsApp Support"
              >
                <MessageCircle className="w-4 h-4 stroke-[2]" />
                <span>WhatsApp</span>
              </a>

              <a
                href={`tel:${cleanPhone}`}
                onClick={() => triggerHaptic('selection')}
                className="text-[#374151] hover:text-[#111827] py-1 flex items-center justify-center gap-1.5 text-[12px] font-semibold active:scale-95 transition-all cursor-pointer"
                aria-label="Direct Call"
              >
                <Phone className="w-4 h-4 stroke-[2]" />
                <span>Call Us</span>
              </a>
            </div>
          </div>

          {/* iOS Settings Group 1: General (Profile, My Liked, My Orders) */}
          <div className="px-5 mb-2">
            <h3 className="text-[14px] font-semibold text-[#6B7280] tracking-[-0.01em]">
              General
            </h3>
          </div>
          <div
            className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[20px] overflow-hidden shadow-sm mx-4 mb-4"
            id="profile-general-group"
          >
            {/* Dedicated Role Console Entry Row (Admin Panel / Rider Panel / Kitchen Panel / Prep Panel) */}
            {hasRoleConsole && onOpenAdminPanel && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  onOpenAdminPanel();
                }}
                className="w-full px-3.5 py-3 flex items-center justify-between gap-3 bg-[#FFFFFF] hover:bg-[#F9FAFB] active:bg-[#F3F4F6] border-b border-[#F2F2F7] text-left transition-colors cursor-pointer"
                id="profile-row-admin-panel"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-[11px] bg-[#111827] text-white flex items-center justify-center shrink-0 shadow-2xs">
                    {activeUserRole === 'rider' ? (
                      <Bike className="w-[18px] h-[18px] stroke-[2]" />
                    ) : activeUserRole === 'kitchen' ? (
                      <ChefHat className="w-[18px] h-[18px] stroke-[2]" />
                    ) : activeUserRole === 'prep' ? (
                      <PackageCheck className="w-[18px] h-[18px] stroke-[2]" />
                    ) : (
                      <ShieldCheck className="w-[18px] h-[18px] stroke-[2]" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <span className="font-bold text-[13px] text-[#111827] block truncate">
                      {activeUserRole === 'rider'
                        ? 'Rider Panel'
                        : activeUserRole === 'kitchen'
                        ? 'Kitchen Panel'
                        : activeUserRole === 'prep'
                        ? 'Prep Panel'
                        : 'Admin Panel'}
                    </span>
                    <span className="text-[11px] font-medium text-[#6B7280] block truncate">
                      {activeUserRole === 'rider'
                        ? 'View & deliver assigned orders'
                        : activeUserRole === 'kitchen'
                        ? 'View & prepare kitchen orders'
                        : activeUserRole === 'prep'
                        ? 'View & pack order items'
                        : 'Manage store, orders & catalog'}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[11px] font-bold text-[#111827] bg-[#F2F2F7] px-2.5 py-0.5 rounded-full">
                    Open
                  </span>
                  <ChevronRight className="w-4 h-4 text-[#C7C7CC] stroke-[2]" />
                </div>
              </button>
            )}

            {/* Profile Row: Directly above My Liked (Inline, No Popup, No Photo, Exactly 3 Basic Non-Editable Details: NAME, PHONE, EMAIL ID) */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setIsProfileExpanded((prev) => !prev);
              }}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-3 bg-[#FFFFFF] hover:bg-[#F9FAFB] active:bg-[#F3F4F6] border-b border-[#F2F2F7] text-left transition-colors cursor-pointer"
              id="profile-row-user-profile"
              aria-expanded={isProfileExpanded}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-[11px] bg-[#F8F9FA] text-[#111827] flex items-center justify-center shrink-0">
                  <User className="w-[18px] h-[18px] stroke-[1.8]" />
                </div>
                <div className="min-w-0">
                  <span className="font-bold text-[13px] text-[#111827] block truncate">
                    Profile
                  </span>
                  <span className="text-[11px] font-medium text-[#8E8E93] block truncate">
                    {user ? 'Account verified' : 'Basic details (Sign in to view)'}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <ChevronDown
                  className={`w-4 h-4 text-[#C7C7CC] stroke-[2] transition-transform duration-200 ${
                    isProfileExpanded ? 'rotate-180' : ''
                  }`}
                />
              </div>
            </button>

            {/* Basic Details (NAME, PHONE, EMAIL ID with Edit Option for Name & Phone) */}
            {isProfileExpanded && (
              <div
                className="bg-[#FAFAFC] border-b border-[#F2F2F7] px-4 py-1 divide-y divide-[#F2F2F7]"
                id="profile-inline-details-section"
              >
                {/* Row 1: NAME (Editable) */}
                <div className="py-2.5 flex items-center justify-between gap-3 text-left">
                  <div className="flex items-center gap-2.5 min-w-0 text-[#6B7280]">
                    <User className="w-4 h-4 stroke-[2] shrink-0" />
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
                      NAME
                    </span>
                  </div>
                  {isEditingName ? (
                    <div className="flex items-center gap-1.5 flex-1 max-w-[220px] justify-end">
                      <input
                        type="text"
                        value={nameEditInput}
                        onChange={(e) => setNameEditInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveName();
                          if (e.key === 'Escape') setIsEditingName(false);
                        }}
                        autoFocus
                        placeholder="Enter Full Name"
                        className="w-full text-xs font-bold text-[#111827] bg-white border border-[#007AFF] rounded-lg px-2 py-1 focus:outline-none shadow-2xs"
                      />
                      <button
                        type="button"
                        disabled={isSavingName}
                        onClick={handleSaveName}
                        className="p-1 rounded-lg bg-[#007AFF] text-white hover:bg-[#0066D6] transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                        title="Save Name"
                      >
                        {isSavingName ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsEditingName(false)}
                        className="p-1 rounded-lg bg-[#E5E5EA] text-[#6B7280] hover:bg-[#D1D1D6] transition-colors cursor-pointer shrink-0"
                        title="Cancel"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[13px] font-bold text-[#111827] text-right truncate">
                        {customerName || 'Deepak Kumar'}
                      </span>
                      {user && (
                        <button
                          type="button"
                          onClick={handleStartEditName}
                          className="p-1 rounded-md text-[#8E8E93] hover:text-[#007AFF] hover:bg-[#007AFF]/10 active:scale-95 transition-all cursor-pointer shrink-0"
                          title="Edit Name"
                          id="edit-profile-name-btn"
                        >
                          <Pencil className="w-3.5 h-3.5 stroke-[2]" />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Row 2: PHONE (Editable + Verify Button) */}
                <div className="py-2.5 flex items-center justify-between gap-3 text-left">
                  <div className="flex items-center gap-2.5 min-w-0 text-[#6B7280]">
                    <Phone className="w-4 h-4 stroke-[2] shrink-0" />
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
                      PHONE
                    </span>
                  </div>
                  {isEditingPhone ? (
                    <div className="flex items-center gap-1.5 flex-1 max-w-[220px] justify-end">
                      <input
                        type="tel"
                        inputMode="numeric"
                        value={phoneEditInput}
                        onChange={(e) => setPhoneEditInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSavePhone();
                          if (e.key === 'Escape') setIsEditingPhone(false);
                        }}
                        autoFocus
                        placeholder="10-digit Phone"
                        className="w-full text-xs font-bold text-[#111827] bg-white border border-[#007AFF] rounded-lg px-2 py-1 focus:outline-none shadow-2xs"
                      />
                      <button
                        type="button"
                        disabled={isSavingPhone}
                        onClick={handleSavePhone}
                        className="p-1 rounded-lg bg-[#007AFF] text-white hover:bg-[#0066D6] transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                        title="Save Phone"
                      >
                        {isSavingPhone ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsEditingPhone(false)}
                        className="p-1 rounded-lg bg-[#E5E5EA] text-[#6B7280] hover:bg-[#D1D1D6] transition-colors cursor-pointer shrink-0"
                        title="Cancel"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[13px] font-bold text-[#111827] truncate">
                        {customerPhone || '—'}
                      </span>
                      {user && (
                        <>
                          {customerPhone && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#248A3D] bg-[#34C759]/10 border border-[#34C759]/25 px-2.5 py-0.5 rounded-full">
                              <Check className="w-3 h-3 stroke-[2.5]" />
                              <span>Verified</span>
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={handleStartEditPhone}
                            className="p-1 rounded-md text-[#8E8E93] hover:text-[#007AFF] hover:bg-[#007AFF]/10 active:scale-95 transition-all cursor-pointer shrink-0"
                            title="Edit Phone Number"
                            id="edit-profile-phone-btn"
                          >
                            <Pencil className="w-3.5 h-3.5 stroke-[2]" />
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {/* Row 3: EMAIL ID */}
                <div className="py-2.5 flex items-center justify-between gap-3 text-left">
                  <div className="flex items-center gap-2.5 min-w-0 text-[#6B7280]">
                    <Mail className="w-4 h-4 stroke-[2] shrink-0" />
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
                      EMAIL ID
                    </span>
                  </div>
                  <span className="text-[13px] font-bold text-[#111827] text-right truncate">
                    {customerEmail || '—'}
                  </span>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                onOpenLikedItems();
              }}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-3 bg-[#FFFFFF] hover:bg-[#F9FAFB] active:bg-[#F3F4F6] border-b border-[#F2F2F7] text-left transition-colors cursor-pointer"
              id="profile-row-my-liked"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-[11px] bg-[#F8F9FA] text-[#111827] flex items-center justify-center shrink-0">
                  <Heart className="w-[18px] h-[18px] stroke-[1.8]" />
                </div>
                <span className="font-bold text-[13px] text-[#111827] truncate">
                  My Liked
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {likedCount > 0 && (
                  <span className="text-[12px] font-semibold text-[#6B7280]">
                    {likedCount}
                  </span>
                )}
                <ChevronRight className="w-4 h-4 text-[#C7C7CC] stroke-[2]" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                onOpenOrders();
              }}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-3 bg-[#FFFFFF] hover:bg-[#F9FAFB] active:bg-[#F3F4F6] text-left transition-colors cursor-pointer"
              id="profile-row-my-orders"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-[11px] bg-[#F8F9FA] text-[#111827] flex items-center justify-center shrink-0">
                  <ShoppingBag className="w-[18px] h-[18px] stroke-[1.8]" />
                </div>
                <span className="font-bold text-[13px] text-[#111827] truncate">
                  My Orders
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {ordersCount > 0 && (
                  <span className="text-[12px] font-semibold text-[#6B7280]">
                    {ordersCount}
                  </span>
                )}
                <ChevronRight className="w-4 h-4 text-[#C7C7CC] stroke-[2]" />
              </div>
            </button>

            {/* Lock Screen Notifications Row */}
            <button
              type="button"
              onClick={handleTogglePushNotifications}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-3 bg-[#FFFFFF] hover:bg-[#F9FAFB] active:bg-[#F3F4F6] text-left transition-colors cursor-pointer"
              id="profile-row-notifications"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-[11px] bg-[#F8F9FA] text-[#111827] flex items-center justify-center shrink-0">
                  <Bell className="w-[18px] h-[18px] stroke-[1.8]" />
                </div>
                <div className="min-w-0">
                  <span className="font-bold text-[13px] text-[#111827] block truncate">
                    Lock Screen Notifications
                  </span>
                  <span className="text-[11px] font-medium text-[#8E8E93] block truncate">
                    Get updates even when app is closed
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded-[6px] ${
                    pushStatus === 'granted'
                      ? 'text-emerald-700 bg-emerald-50 border border-emerald-200'
                      : 'text-amber-800 bg-amber-50 border border-amber-200'
                  }`}
                >
                  {pushStatus === 'granted' ? 'Enabled' : 'Enable'}
                </span>
                <ChevronRight className="w-4 h-4 text-[#C7C7CC] stroke-[2]" />
              </div>
            </button>
          </div>

          {/* iOS Settings Group 2: Member Benefits */}
          <div className="px-5 mb-2">
            <h3 className="text-[14px] font-semibold text-[#6B7280] tracking-[-0.01em]">
              Member Benefits
            </h3>
          </div>
          <div
            className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[20px] overflow-hidden shadow-sm mx-4 mb-4 divide-y divide-[#F2F2F7]"
            id="profile-member-benefits-group"
          >
            {memberFeaturesGroup.map((feature) => {
              const IconComp = feature.icon;
              const isLiveWallet = feature.id === 'rewards-wallet';
              const isSavedAddresses = feature.id === 'saved-addresses';

              const spendableCoins = user
                ? getEffectiveSpendableCoins(customerProfile, getRewardRules())
                : getRewardRules().welcomeBonusCoins;
              const savedCount = customerProfile?.savedAddresses?.length || 0;

              return (
                <button
                  key={feature.id}
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    if (isLiveWallet) {
                      setIsRewardsWalletOpen(true);
                    } else if (isSavedAddresses) {
                      if (user) {
                        setIsSavedAddressesOpen(true);
                      } else {
                        setIsAuthScreenOpen(true);
                      }
                    } else {
                      triggerFeatureToast(feature.title);
                    }
                  }}
                  className="w-full px-3.5 py-3 flex items-center justify-between gap-3 bg-[#FFFFFF] hover:bg-[#F9FAFB] active:bg-[#F3F4F6] text-left transition-colors cursor-pointer"
                  id={`profile-row-${feature.id}`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-[11px] bg-[#F8F9FA] text-[#111827] flex items-center justify-center shrink-0">
                      <IconComp className="w-[18px] h-[18px] stroke-[1.8]" />
                    </div>
                    <span className="font-bold text-[13px] text-[#111827] truncate">
                      {feature.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {isLiveWallet ? (
                      <span className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-[6px] inline-flex items-center gap-1">
                        <GBCoin className="w-4 h-4 object-contain shrink-0" />
                        <span>{spendableCoins} Coins</span>
                      </span>
                    ) : isSavedAddresses ? (
                      user ? (
                        <span className="text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-[6px]">
                          {savedCount > 0 ? `${savedCount} Saved` : 'Active'}
                        </span>
                      ) : (
                        <span className="text-[11px] font-semibold text-[#8E8E93] bg-[#F2F2F7] px-2 py-0.5 rounded-[6px]">
                          Sign in
                        </span>
                      )
                    ) : (
                      <span className="text-[11px] font-semibold text-[#8E8E93] bg-[#F2F2F7] px-2 py-0.5 rounded-[6px]">
                        Coming Soon
                      </span>
                    )}
                    <ChevronRight className="w-4 h-4 text-[#C7C7CC] stroke-[2]" />
                  </div>
                </button>
              );
            })}
          </div>

          {/* Dedicated iOS Destructive Style Log Out / Exit Preview Button */}
          {hasActiveSession && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                if (isPreviewMode) {
                  onClose();
                } else {
                  setIsLogoutConfirmOpen(true);
                }
              }}
              className="bg-[#FEF2F2] hover:bg-[#FEE2E2] active:bg-[#FECACA] border border-[#FCA5A5]/40 text-[#DC2626] font-bold text-[14px] py-3.5 px-4 rounded-[16px] text-center w-[calc(100%-2rem)] mx-auto block my-6 transition-all shadow-sm active:scale-[0.98] cursor-pointer"
              id="profile-logout-btn"
            >
              <div className="flex items-center justify-center gap-2">
                <LogOut className="w-4 h-4 stroke-[2]" />
                <span>{isPreviewMode ? 'Close Profile View' : 'Log Out'}</span>
              </div>
            </button>
          )}
        </div>
      </div>

      {/* Dedicated Logout Confirmation Modal */}
      {isLogoutConfirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className={`fixed inset-0 ${isPreviewMode ? 'z-[160]' : 'z-70'} bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150`}
          onClick={() => setIsLogoutConfirmOpen(false)}
        >
          <div
            className="bg-[#FFFFFF] rounded-[24px] p-6 max-w-xs w-full shadow-2xl border border-[#E5E7EB] text-center animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
            id="logout-confirmation-modal"
          >
            <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-500 flex items-center justify-center mx-auto mb-3">
              <LogOut className="w-6 h-6 stroke-[2]" />
            </div>
            <h3 className="font-extrabold text-[17px] text-[#111827]">Log Out?</h3>
            <p className="text-[13px] text-[#6B7280] font-medium mt-1 mb-5">
              Are you sure you want to log out of your account?
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  setIsLogoutConfirmOpen(false);
                }}
                className="w-full py-2.5 px-4 rounded-[14px] bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#374151] font-bold text-[13px] active:scale-95 transition-all cursor-pointer"
                id="profile-logout-cancel-btn"
              >
                No, Cancel
              </button>
              <button
                type="button"
                onClick={handleLogOut}
                className="w-full py-2.5 px-4 rounded-[14px] bg-[#DC2626] hover:bg-[#B91C1C] text-white font-bold text-[13px] shadow-xs active:scale-95 transition-all cursor-pointer"
                id="profile-logout-confirm-btn"
              >
                Yes, Log Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Preset Profile Avatar Picker Bottom Sheet / Modal */}
      {isAvatarPickerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className={`fixed inset-0 ${isPreviewMode ? 'z-[145]' : 'z-60'} bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fadeIn`}
          onClick={() => setIsAvatarPickerOpen(false)}
        >
          <div
            className="bg-white rounded-t-[28px] sm:rounded-[24px] max-w-md w-full p-5 space-y-4 shadow-2xl max-h-[80vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#F2F2F7]">
              <div>
                <h3 className="text-base font-bold text-[#111827]">
                  Choose Profile Avatar
                </h3>
                <span className="text-xs text-[#8E8E93]">
                  Select from {presets.profilePhotos.length} available avatars
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsAvatarPickerOpen(false)}
                className="w-8 h-8 rounded-full bg-[#F2F2F7] hover:bg-[#E5E5EA] flex items-center justify-center text-[#8E8E93] hover:text-[#111827] transition-all cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-4 gap-3 overflow-y-auto pr-1 py-2 flex-1">
              {presets.profilePhotos.map((photoUrl, idx) => {
                const isSelected = activeAvatar === photoUrl;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSelectAvatar(photoUrl)}
                    className={`relative p-1.5 rounded-[16px] flex flex-col items-center gap-1.5 transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-[#007AFF]/10 border-2 border-[#007AFF]'
                        : 'bg-[#F8F9FA] hover:bg-[#F2F2F7] border border-[#E5E5EA]'
                    }`}
                  >
                    <div className="w-14 h-14 rounded-full overflow-hidden bg-white shadow-xs flex items-center justify-center">
                      <img
                        src={photoUrl}
                        alt={`Avatar ${idx + 1}`}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    {isSelected && (
                      <span className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-[#007AFF] text-white flex items-center justify-center shadow-xs">
                        <Check className="w-3 h-3 stroke-[3]" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Preset Profile Banner Picker Bottom Sheet / Modal */}
      {isBannerPickerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-60 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fadeIn"
          onClick={() => setIsBannerPickerOpen(false)}
        >
          <div
            className="bg-white rounded-t-[28px] sm:rounded-[24px] max-w-md w-full p-5 space-y-4 shadow-2xl max-h-[80vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#F2F2F7]">
              <div>
                <h3 className="text-base font-bold text-[#111827]">
                  Choose Profile Banner
                </h3>
                <span className="text-xs text-[#8E8E93]">
                  Select from {presets.profileBanners.length} available banners
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsBannerPickerOpen(false)}
                className="w-8 h-8 rounded-full bg-[#F2F2F7] hover:bg-[#E5E5EA] flex items-center justify-center text-[#8E8E93] hover:text-[#111827] transition-all cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 overflow-y-auto pr-1 py-2 flex-1">
              {presets.profileBanners.map((bannerValue, idx) => {
                const isSelected = activeBanner === bannerValue;
                const isGradient =
                  bannerValue.startsWith('linear-gradient') ||
                  bannerValue.startsWith('radial-gradient');
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSelectBanner(bannerValue)}
                    className={`relative rounded-[16px] overflow-hidden p-1 border-2 transition-all cursor-pointer text-left ${
                      isSelected ? 'border-[#007AFF] shadow-sm' : 'border-transparent hover:border-[#D1D1D6]'
                    }`}
                  >
                    <div
                      className="w-full aspect-[16/5] rounded-[12px] overflow-hidden flex items-center justify-center"
                      style={{
                        background: isGradient ? bannerValue : undefined,
                      }}
                    >
                      {!isGradient && (
                        <img
                          src={bannerValue}
                          alt={`Banner ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                    {isSelected && (
                      <span className="absolute top-2 right-2 w-5 h-5 rounded-full bg-[#007AFF] text-white flex items-center justify-center shadow-xs">
                        <Check className="w-3 h-3 stroke-[3]" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Direct Phone Verification Modal (Zero fake OTP boxes, 100% direct verify) */}
      {isPhoneVerifyOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-60 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn"
          onClick={() => setIsPhoneVerifyOpen(false)}
        >
          <div
            className="bg-white border border-[#E5E5EA] rounded-[24px] shadow-2xl max-w-sm w-full p-6 text-center space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-12 h-12 rounded-full bg-[#007AFF]/10 text-[#007AFF] flex items-center justify-center mx-auto">
              <ShieldCheck className="w-6 h-6 stroke-[2]" />
            </div>

            <div>
              <h3 className="text-lg font-bold text-[#111827] tracking-tight">
                Verify &amp; Link Phone
              </h3>
              <p className="text-xs text-[#6B7280] mt-1">
                Enter your 10-digit mobile number to directly verify and link it with your account.
              </p>
            </div>

            {/* 10-Digit Phone Number Input */}
            <div className="bg-[#F8F9FA] border border-[#E5E5EA] rounded-[14px] p-2 flex items-center gap-2 text-left">
              <Phone className="w-4 h-4 text-[#8E8E93] shrink-0 ml-1" />
              <input
                type="tel"
                inputMode="numeric"
                maxLength={13}
                placeholder="Enter 10-digit Phone (e.g. 7004241943)"
                value={verifyPhoneInput}
                onChange={(e) => {
                  setVerifyPhoneInput(e.target.value);
                  if (verifyError) setVerifyError(null);
                }}
                className="w-full text-xs font-bold text-[#111827] bg-transparent focus:outline-none placeholder:font-normal placeholder:text-[#8E8E93]"
                autoFocus
              />
            </div>

            {/* Error Notice */}
            {verifyError && (
              <div className="text-xs font-semibold text-[#EF4444] bg-[#EF4444]/10 py-2 px-3 rounded-[12px] border border-[#EF4444]/20 text-left flex items-start gap-1.5 animate-fadeIn">
                <X className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#EF4444]" />
                <span>{verifyError}</span>
              </div>
            )}

            <div className="space-y-2 pt-2">
              <button
                type="button"
                disabled={isVerifyingPhone}
                onClick={handleConfirmPhoneVerify}
                className="w-full bg-[#111827] hover:bg-[#000000] text-white font-bold text-[14px] py-3 rounded-[14px] shadow-xs active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                id="modal-confirm-verify-btn"
              >
                {isVerifyingPhone ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Verifying &amp; Saving...</span>
                  </>
                ) : (
                  <span>Verify &amp; Save Phone</span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setIsPhoneVerifyOpen(false)}
                className="w-full py-2 text-xs font-semibold text-[#8E8E93] hover:text-[#111827] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-Screen Customer Auth Screen */}
      <CustomerAuthScreen
        isOpen={isAuthScreenOpen}
        onClose={() => setIsAuthScreenOpen(false)}
        onAuthSuccess={(profile) => {
          setCustomerProfile(profile);
          setIsAuthScreenOpen(false);
          onClose();
        }}
      />

      {/* Full-Screen Bakery Rewards Wallet View */}
      <BakeryRewardsWalletView
        isOpen={isRewardsWalletOpen}
        onClose={() => setIsRewardsWalletOpen(false)}
        profile={previewProfile || customerProfile}
        isLoggedIn={hasActiveSession}
        onOpenAuth={() => {
          setIsRewardsWalletOpen(false);
          setIsAuthScreenOpen(true);
        }}
      />

      {/* Full-Screen Saved Addresses View */}
      <SavedAddressesView
        isOpen={isSavedAddressesOpen}
        onClose={() => setIsSavedAddressesOpen(false)}
        profile={previewProfile || customerProfile}
        isLoggedIn={hasActiveSession}
        onOpenAuth={() => {
          setIsSavedAddressesOpen(false);
          setIsAuthScreenOpen(true);
        }}
        onAddressesUpdated={(updatedList) => {
          if (customerProfile) {
            setCustomerProfile({ ...customerProfile, savedAddresses: updatedList });
          }
        }}
      />
    </>
  );
};

export default CustomerProfileView;
