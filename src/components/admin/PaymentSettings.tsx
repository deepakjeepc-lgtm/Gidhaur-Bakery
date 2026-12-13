import React, { useState, useRef, useEffect } from 'react';
import {
  Globe,
  CreditCard,
  Truck,
  CheckCircle2,
  AlertCircle,
  Save,
  X,
  Upload,
  Trash2,
  Mail,
  Eye,
  EyeOff,
  Send,
  Loader2,
  Phone
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { RestaurantSettings, WebsiteBrandingSettings } from '../../types';
import { saveRestaurantSettings, sanitizeStorePhone } from '../../services/staffService';
import { uploadOptimizedImages, deleteStorageImage } from '../../services/storageService';
import { applyWebsiteBrandingToDocument } from '../../utils/branding';
import {
  isQuotaExhausted,
  isQuotaTestMode,
  setQuotaTestMode,
  resetQuotaStatus
} from '../../services/quotaService';
import { triggerHaptic } from '../../utils/haptics';

interface PaymentSettingsProps {
  settings: RestaurantSettings;
  onUpdate: (settings: RestaurantSettings) => void;
}

type SettingsSection = 'website' | 'payments' | 'delivery' | 'emails';

export const PaymentSettings = React.memo<PaymentSettingsProps>(({ settings, onUpdate }) => {
  const [activeSection, setActiveSection] = useState<SettingsSection>('website');

  const [fssaiLicenseNumber, setFssaiLicenseNumber] = useState(
    settings.fssaiLicenseNumber || '20426191000010'
  );

  const [isEmailMandatory, setIsEmailMandatory] = useState<boolean>(
    settings.isEmailMandatory === true
  );
  const [enableEmailNotifications, setEnableEmailNotifications] = useState<boolean>(
    settings.enableEmailNotifications !== false
  );
  const [senderEmail, setSenderEmail] = useState(settings.senderEmail || '');
  const [senderEmailPassword, setSenderEmailPassword] = useState(
    settings.senderEmailPassword || ''
  );
  const [senderName, setSenderName] = useState(
    settings.senderName || settings.restaurantName || 'Gidhaur Bakery'
  );
  const [showPassword, setShowPassword] = useState(false);

  const [emailEventToggles, setEmailEventToggles] = useState({
    notifyOrderPlaced: settings.emailEventToggles?.notifyOrderPlaced === true,
    notifyOrderConfirmed: settings.emailEventToggles?.notifyOrderConfirmed !== false,
    notifyKitchenSent: settings.emailEventToggles?.notifyKitchenSent === true,
    notifyOutForDelivery: settings.emailEventToggles?.notifyOutForDelivery !== false,
    notifyDelivered: settings.emailEventToggles?.notifyDelivered !== false,
    notifyCancellationAccepted: settings.emailEventToggles?.notifyCancellationAccepted !== false,
    notifyCancellationDeclined: settings.emailEventToggles?.notifyCancellationDeclined !== false,
  });

  const [testEmailRecipient, setTestEmailRecipient] = useState('');
  const [isSendingTestEmail, setIsSendingTestEmail] = useState(false);
  const [testEmailFeedback, setTestEmailFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [quotaTestActive, setQuotaTestActive] = useState<boolean>(
    () => Boolean(settings.whatsappFallbackEnabled) || isQuotaTestMode()
  );
  const [quotaExhaustedActive, setQuotaExhaustedActive] = useState<boolean>(
    () => Boolean(settings.whatsappFallbackEnabled) || isQuotaExhausted()
  );
  const [quotaResetToast, setQuotaResetToast] = useState<string | null>(null);

  useEffect(() => {
    const syncQuotaFlags = () => {
      const active = Boolean(settings.whatsappFallbackEnabled) || isQuotaTestMode();
      setQuotaTestActive(active);
      setQuotaExhaustedActive(active || isQuotaExhausted());
    };
    syncQuotaFlags();
    window.addEventListener('swadeep_quota_status_changed', syncQuotaFlags);
    return () => window.removeEventListener('swadeep_quota_status_changed', syncQuotaFlags);
  }, [settings.whatsappFallbackEnabled]);

  const [branding, setBranding] = useState<WebsiteBrandingSettings>({
    websiteTitle: settings.websiteTitle || 'Gidhaur Bakery',
    websiteTagline: settings.websiteTagline || 'Freshly Baked Every Morning with Premium Love',
    websiteDescription: settings.websiteDescription || 'Gidhaur Bakery - Order delicious cakes, bakery delicacies, snacks, and beverages directly with quick checkout and live order tracking.',
    faviconUrl: settings.faviconUrl || '',
    searchLogoUrl: settings.searchLogoUrl || settings.faviconUrl || '',
    headerLogoUrl: settings.headerLogoUrl || '',
    headerLogoFit: settings.headerLogoFit || 'contain',
    headerLogoHeight: settings.headerLogoHeight || 38,
    pwaIconUrl: settings.pwaIconUrl || '',
  });

  const [enableOnlinePayment, setEnableOnlinePayment] = useState<boolean>(
    settings.enableOnlinePayment !== false
  );
  const [upiId, setUpiId] = useState(settings.upiId || 'gidhaurbakery@upi');
  const [upiPayeeName, setUpiPayeeName] = useState(settings.upiPayeeName || 'Gidhaur Bakery');

  const [restaurantName] = useState(settings.restaurantName || 'Gidhaur Bakery');
  const [homeScreenMessage] = useState(settings.homeScreenMessage || 'I want to Eat...');
  const [homeHeadlineFont] = useState(settings.homeHeadlineFont || 'Plus Jakarta Sans');
  const [homeHeadlineColor] = useState(settings.homeHeadlineColor || '#0f172a');
  const [homeHeadlineSize] = useState<number>(settings.homeHeadlineSize || 28);
  const [globalTracking] = useState<number>(settings.globalTracking ?? 0.018);
  const [homeCardShape, setHomeCardShape] = useState<'rounded' | 'square'>(
    settings.homeCardShape || 'rounded'
  );
  const [categoryActiveColor] = useState(settings.categoryActiveColor || '#0f172a');
  const [categoryInactiveColor] = useState(settings.categoryInactiveColor || '#64748b');
  const [contactPhone, setContactPhone] = useState(() => sanitizeStorePhone(settings.contactPhone));
  const [address] = useState(settings.address || 'Main Road, Gidhaur');
  const [openingHours] = useState(settings.openingHours || '08:00 AM - 10:30 PM (Everyday)');
  const [isStoreOpen, setIsStoreOpen] = useState<boolean>(settings.isStoreOpen !== false);
  const [defaultPrepTimeMinutes] = useState<number>(settings.defaultPrepTimeMinutes || 15);
  const [minOrderAmount] = useState<number>(settings.minOrderAmount || 99);

  const [freeDeliveryRadiusKm, setFreeDeliveryRadiusKm] = useState<number>(settings.freeDeliveryRadiusKm ?? 5);
  const [tier1MaxKm, setTier1MaxKm] = useState<number>(settings.tier1MaxKm ?? 8);
  const [tier1Fee, setTier1Fee] = useState<number>(settings.tier1Fee ?? 20);
  const [tier2MaxKm, setTier2MaxKm] = useState<number>(settings.tier2MaxKm ?? 12);
  const [tier2Fee, setTier2Fee] = useState<number>(settings.tier2Fee ?? 35);
  const [beyondTier2PerKmFee, setBeyondTier2PerKmFee] = useState<number>(settings.beyondTier2PerKmFee ?? 0);

  const [isSaving, setIsSaving] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isUploadingLogo, setIsUploadingLogo] = useState<string | null>(null);
  const [previewAmount, setPreviewAmount] = useState('249');

  const headerLogoInputRef = useRef<HTMLInputElement>(null);
  const websiteLogoInputRef = useRef<HTMLInputElement>(null);
  const appIconInputRef = useRef<HTMLInputElement>(null);

  const handleUploadHeaderLogo = async (file: File) => {
    try {
      setIsUploadingLogo('headerLogo');
      setError(null);

      const [res] = await uploadOptimizedImages([file], {
        maxWidth: 1000,
        maxHeight: 400,
        quality: 0.95,
        folder: 'branding',
      });

      if (res?.url) {
        const oldUrl = branding.headerLogoUrl;
        if (oldUrl && (oldUrl.includes('firebasestorage.googleapis.com') || oldUrl.includes('/branding/'))) {
          deleteStorageImage(oldUrl).catch((err) =>
            console.warn('Previous header logo storage cleanup note:', err?.message || err)
          );
        }

        setBranding((prev) => ({
          ...prev,
          headerLogoUrl: res.url,
        }));
        setSuccessMessage('Navbar brand logo uploaded.');
        setTimeout(() => setSuccessMessage(null), 3500);
      }
    } catch (err: any) {
      setError(`Failed to upload navbar logo: ${err?.message || err}`);
    } finally {
      setIsUploadingLogo(null);
    }
  };

  const handleRemoveHeaderLogo = async () => {
    const currentUrl = branding.headerLogoUrl;
    if (!currentUrl) return;

    try {
      if (currentUrl.includes('firebasestorage.googleapis.com') || currentUrl.includes('/branding/')) {
        await deleteStorageImage(currentUrl);
      }
      setBranding((prev) => ({
        ...prev,
        headerLogoUrl: '',
      }));
      setSuccessMessage('Navbar logo removed.');
      setTimeout(() => setSuccessMessage(null), 3500);
    } catch (err: any) {
      setError(`Failed to remove navbar logo: ${err?.message || err}`);
    }
  };

  const handleUploadWebsiteLogo = async (file: File) => {
    try {
      setIsUploadingLogo('websiteLogo');
      setError(null);

      const [res] = await uploadOptimizedImages([file], {
        maxWidth: 512,
        maxHeight: 512,
        quality: 0.92,
        folder: 'branding',
        cropMode: 'cover',
      });

      if (res?.url) {
        const oldUrls = [branding.faviconUrl, branding.searchLogoUrl].filter(Boolean);
        for (const oldUrl of oldUrls) {
          if (oldUrl && (oldUrl.includes('firebasestorage.googleapis.com') || oldUrl.includes('/branding/'))) {
            deleteStorageImage(oldUrl).catch((err) =>
              console.warn('Previous website logo storage cleanup note:', err?.message || err)
            );
          }
        }

        try {
          const reader = new FileReader();
          reader.onload = async () => {
            const base64 = reader.result as string;
            await fetch('/api/update-pwa-icons', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ imageBase64: base64, imageUrl: res.url }),
            }).catch(() => {});
          };
          reader.readAsDataURL(file);
        } catch (_) {}

        setBranding((prev) => ({
          ...prev,
          faviconUrl: res.url,
          searchLogoUrl: res.url,
        }));
        setSuccessMessage('Website & Google Search logo updated.');
        setTimeout(() => setSuccessMessage(null), 3500);
      }
    } catch (err: any) {
      setError(`Failed to upload website logo: ${err?.message || err}`);
    } finally {
      setIsUploadingLogo(null);
    }
  };

  const handleRemoveWebsiteLogo = async () => {
    const currentUrl = branding.faviconUrl || branding.searchLogoUrl;
    if (!currentUrl) return;

    try {
      if (currentUrl.includes('firebasestorage.googleapis.com') || currentUrl.includes('/branding/')) {
        await deleteStorageImage(currentUrl);
      }
      setBranding((prev) => ({
        ...prev,
        faviconUrl: '',
        searchLogoUrl: '',
      }));
      setSuccessMessage('Website logo removed.');
      setTimeout(() => setSuccessMessage(null), 3500);
    } catch (err: any) {
      setError(`Failed to remove website logo: ${err?.message || err}`);
    }
  };

  const handleUploadAppIcon = async (file: File) => {
    try {
      setIsUploadingLogo('appIcon');
      setError(null);

      const [res] = await uploadOptimizedImages([file], {
        maxWidth: 512,
        maxHeight: 512,
        quality: 0.92,
        folder: 'branding',
        cropMode: 'cover',
      });

      if (res?.url) {
        const oldUrl = branding.pwaIconUrl;
        if (oldUrl && (oldUrl.includes('firebasestorage.googleapis.com') || oldUrl.includes('/branding/'))) {
          deleteStorageImage(oldUrl).catch((err) =>
            console.warn('Previous app icon storage cleanup note:', err?.message || err)
          );
        }

        try {
          const reader = new FileReader();
          reader.onload = async () => {
            const base64 = reader.result as string;
            await fetch('/api/update-pwa-icons', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ imageBase64: base64, imageUrl: res.url }),
            }).catch(() => {});
          };
          reader.readAsDataURL(file);
        } catch (_) {}

        setBranding((prev) => ({ ...prev, pwaIconUrl: res.url }));
        setSuccessMessage('Mobile App launcher icon updated.');
        setTimeout(() => setSuccessMessage(null), 3500);
      }
    } catch (err: any) {
      setError(`Failed to upload app icon: ${err?.message || err}`);
    } finally {
      setIsUploadingLogo(null);
    }
  };

  const handleRemoveAppIcon = async () => {
    const currentUrl = branding.pwaIconUrl;
    if (!currentUrl) return;

    try {
      if (currentUrl.includes('firebasestorage.googleapis.com') || currentUrl.includes('/branding/')) {
        await deleteStorageImage(currentUrl);
      }
      setBranding((prev) => ({ ...prev, pwaIconUrl: '' }));
      setSuccessMessage('Mobile App Icon removed.');
      setTimeout(() => setSuccessMessage(null), 3500);
    } catch (err: any) {
      setError(`Failed to remove app icon: ${err?.message || err}`);
    }
  };

  const handleSendTestEmail = async () => {
    const targetEmail = testEmailRecipient.trim();
    if (!targetEmail || !targetEmail.includes('@')) {
      setTestEmailFeedback({ type: 'error', text: 'Please enter a valid recipient email address.' });
      return;
    }
    if (!senderEmail.trim() || !senderEmailPassword.trim()) {
      setTestEmailFeedback({
        type: 'error',
        text: 'Please enter your Sender Gmail address and Google App Password above first.'
      });
      return;
    }

    setIsSendingTestEmail(true);
    setTestEmailFeedback(null);
    try {
      const res = await fetch('/api/test-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipientEmail: targetEmail,
          settings: {
            ...settings,
            senderEmail: senderEmail.trim(),
            senderEmailPassword: senderEmailPassword.trim(),
            senderName: senderName.trim() || restaurantName.trim() || 'Gidhaur Bakery',
            fssaiLicenseNumber: fssaiLicenseNumber.trim() || '20426191000010',
            restaurantName: restaurantName.trim() || 'Gidhaur Bakery',
          }
        })
      });
      const data = await res.json();
      if (data.success) {
        setTestEmailFeedback({
          type: 'success',
          text: `Test email sent to ${targetEmail}.`
        });
      } else {
        setTestEmailFeedback({
          type: 'error',
          text: data.message || 'Failed to send test email.'
        });
      }
    } catch (err: any) {
      setTestEmailFeedback({
        type: 'error',
        text: err?.message || 'Network error while contacting email server.'
      });
    } finally {
      setIsSendingTestEmail(false);
    }
  };

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!upiId.trim() || !upiPayeeName.trim()) {
      setError('UPI ID (VPA) and Business Payee Name are required.');
      return;
    }

    setIsSaving(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const cleanTitle = (branding.websiteTitle && branding.websiteTitle.trim()) || 'Gidhaur Bakery';
      const updated: RestaurantSettings = {
        ...settings,
        ...branding,
        websiteTitle: cleanTitle,
        faviconUrl: branding.faviconUrl || '',
        searchLogoUrl: branding.faviconUrl || '',
        headerLogoUrl: branding.headerLogoUrl || '',
        headerLogoFit: branding.headerLogoFit || 'contain',
        headerLogoHeight: Number(branding.headerLogoHeight) || 38,
        pwaIconUrl: branding.pwaIconUrl || '',
        enableOnlinePayment,
        upiId: upiId.trim(),
        upiPayeeName: upiPayeeName.trim() || 'Gidhaur Bakery',
        restaurantName: restaurantName.trim() || 'Gidhaur Bakery',
        homeScreenMessage: homeScreenMessage.trim() || 'I want to Eat...',
        homeHeadlineFont,
        homeHeadlineColor: homeHeadlineColor.trim() || '#0f172a',
        homeHeadlineSize: Number(homeHeadlineSize) || 28,
        globalTracking: Number(globalTracking) ?? 0.015,
        homeCardShape,
        categoryActiveColor: categoryActiveColor.trim() || '#0f172a',
        categoryInactiveColor: categoryInactiveColor.trim() || '#64748b',
        contactPhone: sanitizeStorePhone(contactPhone),
        address: address.trim(),
        openingHours: openingHours.trim(),
        isStoreOpen,
        defaultPrepTimeMinutes: Number(defaultPrepTimeMinutes) || 15,
        minOrderAmount: Number(minOrderAmount) || 99,
        freeDeliveryRadiusKm: Math.max(0, Number(freeDeliveryRadiusKm) || 0),
        tier1MaxKm: Math.max(0, Number(tier1MaxKm) || 0),
        tier1Fee: Math.max(0, Number(tier1Fee) || 0),
        tier2MaxKm: Math.max(0, Number(tier2MaxKm) || 0),
        tier2Fee: Math.max(0, Number(tier2Fee) || 0),
        beyondTier2PerKmFee: Math.max(0, Number(beyondTier2PerKmFee) || 0),
        fssaiLicenseNumber: fssaiLicenseNumber.trim() || '20426191000010',
        isEmailMandatory,
        enableEmailNotifications,
        senderEmail: senderEmail.trim(),
        senderEmailPassword: senderEmailPassword.trim() ? '••••••••' : '',
        senderName: senderName.trim() || restaurantName.trim() || 'Gidhaur Bakery',
        emailEventToggles,
        whatsappFallbackEnabled: quotaTestActive,
        settingsUpdatedAtMs: Date.now(),
      };

      const serverSettingsPayload: RestaurantSettings = {
        ...updated,
        senderEmailPassword: senderEmailPassword.trim(),
      };

      await saveRestaurantSettings(updated);
      try {
        fetch('/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(serverSettingsPayload),
        }).catch(() => {});
      } catch {}
      applyWebsiteBrandingToDocument(updated);
      onUpdate(updated);
      setSuccessMessage('All store settings saved.');
      setTimeout(() => setSuccessMessage(null), 3500);
    } catch (err: any) {
      setError(err.message || 'Failed to save settings.');
    } finally {
      setIsSaving(false);
    }
  };

  const activeUpiId = upiId.trim() || 'gidhaurbakery@upi';
  const activePayeeName = upiPayeeName.trim() || 'Gidhaur Bakery';
  const sampleUpiUri = `upi://pay?pa=${encodeURIComponent(activeUpiId)}&pn=${encodeURIComponent(
    activePayeeName
  )}&am=${previewAmount}&tn=Order_Payment&cu=INR`;

  const SECTIONS = [
    {
      id: 'website' as SettingsSection,
      name: 'Website & Logos',
      icon: Globe,
    },
    {
      id: 'payments' as SettingsSection,
      name: 'Payments & UPI',
      icon: CreditCard,
    },
    {
      id: 'delivery' as SettingsSection,
      name: 'Delivery & Coverage',
      icon: Truck,
    },
    {
      id: 'emails' as SettingsSection,
      name: 'Email Notifications',
      icon: Mail,
    },
  ];

  return (
    <div className="space-y-4">
      {/* Top Header Bar & iOS Segmented Sub-Tabs */}
      <div className="bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] rounded-[16px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-[22px] font-bold tracking-[-0.015em] text-[#1D1D1F]">
              Settings
            </h2>
            <span className="px-2.5 py-0.5 border border-[#E5E5EA] bg-[#F2F2F7] text-[#48484A] text-[11px] font-semibold rounded-[6px]">
              System
            </span>
            <span className="text-[12px] font-semibold text-[#636366]">
              Store Configuration &amp; Preferences
            </span>
          </div>

          <button
            onClick={() => handleSave()}
            disabled={isSaving}
            className="px-4 py-1.5 bg-[#007AFF] hover:bg-[#0066D6] text-white font-semibold text-[13px] tracking-[-0.01em] rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all flex items-center justify-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{isSaving ? 'Saving...' : 'Save All Changes'}</span>
          </button>
        </div>

        {/* iOS Segmented Control Track for Settings Sub-Tabs */}
        <div className="bg-[#E5E5EA]/70 p-1 rounded-[10px] flex gap-1 overflow-x-auto no-scrollbar">
          {SECTIONS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSection(tab.id)}
                className={
                  isActive
                    ? 'apple-seg-pill bg-[#FFFFFF] text-[#1D1D1F] font-bold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[8px] shadow-sm cursor-pointer flex items-center gap-1.5 select-none whitespace-nowrap shrink-0 transition-all'
                    : 'text-[#48484A] hover:text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[8px] cursor-pointer flex items-center gap-1.5 select-none whitespace-nowrap shrink-0 transition-all'
                }
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Toast Feedback */}
      {successMessage && (
        <div className="p-3.5 rounded-[12px] bg-[#34C759]/12 border border-[#34C759]/25 text-[13px] text-[#248A3D] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#248A3D] shrink-0" />
            <span className="font-semibold">{successMessage}</span>
          </div>
          <button
            onClick={() => setSuccessMessage(null)}
            className="text-[#248A3D] hover:text-[#1D1D1F] cursor-pointer p-1"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-[12px] bg-[#FF3B30]/10 border border-[#FF3B30]/25 text-[13px] text-[#D70015] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-[#D70015] shrink-0" />
            <span className="font-semibold">{error}</span>
          </div>
          <button
            onClick={() => setError(null)}
            className="text-[#D70015] hover:text-[#1D1D1F] cursor-pointer p-1"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ========================================================================= */}
      {/* SECTION 1: WEBSITE INFORMATION, LOGOS & STORE STATUS (0ms Persistent Tab) */}
      {/* ========================================================================= */}
      <div className={activeSection === 'website' ? 'block space-y-4' : 'hidden'}>
        {/* Live Store Order Acceptance Status Card */}
        <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="text-[14px] font-bold text-[#1D1D1F]">
              Store Order Acceptance
            </span>
            <span
              className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-[6px] border ${
                isStoreOpen
                  ? 'bg-[#34C759]/12 text-[#248A3D] border-[#34C759]/25'
                  : 'bg-[#FF9500]/12 text-[#C96F00] border-[#FF9500]/25'
              }`}
            >
              {isStoreOpen ? 'Accepting Orders' : 'Store Paused'}
            </span>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={isStoreOpen}
            onClick={() => setIsStoreOpen((prev) => !prev)}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full p-0.5 transition-colors focus:outline-none ${
              isStoreOpen ? 'bg-[#34C759]' : 'bg-[#E5E5EA]'
            }`}
            aria-label="Toggle live store order acceptance"
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-[#FFFFFF] shadow-sm transition-transform ${
                isStoreOpen ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {/* Store Contact & Fallback WhatsApp Number Card */}
        <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-[9px] bg-[#34C759]/12 border border-[#34C759]/25 flex items-center justify-center shrink-0">
              <Phone className="w-4 h-4 text-[#248A3D]" />
            </div>
            <div>
              <div className="text-[14px] font-bold text-[#1D1D1F]">
                Fallback WhatsApp &amp; Helpline Number
              </div>
              <div className="text-[12px] font-medium text-[#636366]">
                Used for WhatsApp fallback orders, customer support &amp; footer helpline
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <input
              type="tel"
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              placeholder="7488601665"
              className="flex-1 sm:w-44 px-3 py-1.5 bg-[#F9F9FB] border border-[#E5E5EA] focus:border-[#007AFF] focus:bg-[#FFFFFF] rounded-[8px] text-[13px] font-bold text-[#1D1D1F] outline-none transition-colors"
            />
            <button
              type="button"
              onClick={() => handleSave()}
              disabled={isSaving}
              className="px-3.5 py-1.5 bg-[#007AFF] hover:bg-[#0066D6] text-white text-[13px] font-semibold rounded-[8px] cursor-pointer transition-colors disabled:opacity-50 shrink-0"
            >
              Save
            </button>
          </div>
        </div>

        {/* Navbar Brand Logo */}
        <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 space-y-3">
          <div className="flex items-center justify-between pb-2.5 border-b border-[#E5E5EA]">
            <span className="text-[14px] font-bold text-[#1D1D1F]">
              Navbar Brand Logo
            </span>
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-semibold text-[#636366]">Fit:</span>
              <div className="bg-[#E5E5EA]/70 p-0.5 rounded-[7px] inline-flex gap-0.5">
                <button
                  type="button"
                  onClick={() => setBranding((prev) => ({ ...prev, headerLogoFit: 'contain' }))}
                  className={`px-2 py-0.5 rounded-[6px] text-[11px] font-semibold cursor-pointer transition-all ${
                    branding.headerLogoFit !== 'cover'
                      ? 'bg-white text-[#1D1D1F] shadow-sm'
                      : 'text-[#636366] hover:text-[#1D1D1F]'
                  }`}
                >
                  Fit
                </button>
                <button
                  type="button"
                  onClick={() => setBranding((prev) => ({ ...prev, headerLogoFit: 'cover' }))}
                  className={`px-2 py-0.5 rounded-[6px] text-[11px] font-semibold cursor-pointer transition-all ${
                    branding.headerLogoFit === 'cover'
                      ? 'bg-white text-[#1D1D1F] shadow-sm'
                      : 'text-[#636366] hover:text-[#1D1D1F]'
                  }`}
                >
                  Fill
                </button>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 p-3 rounded-[12px] bg-[#F9F9FB] border border-[#E5E5EA]">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-12 h-10 rounded-[8px] bg-[#FFFFFF] border border-[#E5E5EA] flex items-center justify-center overflow-hidden shrink-0 p-1">
                {branding.headerLogoUrl ? (
                  <img
                    src={branding.headerLogoUrl}
                    alt="Navbar Logo"
                    className={`h-full w-full ${branding.headerLogoFit === 'cover' ? 'object-cover' : 'object-contain'}`}
                  />
                ) : (
                  <span className="text-[10px] font-bold text-[#8E8E93]">No Logo</span>
                )}
              </div>
              <div className="min-w-0">
                <span className="text-[13px] font-bold text-[#1D1D1F] block truncate">
                  {branding.headerLogoUrl ? 'Custom Logo Active' : 'Default Brand Text'}
                </span>
                <span className="text-[11px] font-medium text-[#636366] block">
                  PNG, SVG, or WebP
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <input
                type="file"
                ref={headerLogoInputRef}
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleUploadHeaderLogo(file);
                  e.target.value = '';
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => headerLogoInputRef.current?.click()}
                disabled={isUploadingLogo === 'headerLogo'}
                className="py-1.5 px-3 rounded-[8px] bg-[#FFFFFF] hover:bg-[#F2F2F7] disabled:opacity-40 text-[#1D1D1F] border border-[#D1D1D6] font-semibold text-[12px] tracking-[-0.01em] flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Upload className="w-3.5 h-3.5 text-[#007AFF]" />
                <span>
                  {isUploadingLogo === 'headerLogo'
                    ? 'Uploading...'
                    : branding.headerLogoUrl
                    ? 'Replace'
                    : 'Upload'}
                </span>
              </button>
              {branding.headerLogoUrl && (
                <button
                  type="button"
                  onClick={() => handleRemoveHeaderLogo()}
                  className="p-1.5 rounded-[8px] bg-[#FFFFFF] hover:bg-[#FF3B30]/10 text-[#8E8E93] hover:text-[#FF3B30] border border-[#D1D1D6] cursor-pointer transition-colors"
                  title="Remove Logo"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Website Favicon & PWA App Icons */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Website Favicon */}
          <div className="rounded-[16px] bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 space-y-3 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between pb-2.5 border-b border-[#E5E5EA] mb-3">
                <span className="text-[14px] font-bold text-[#1D1D1F]">
                  Website Favicon
                </span>
                <span className="text-[11px] font-semibold text-[#48484A] bg-[#F2F2F7] px-2 py-0.5 rounded-[6px] border border-[#E5E5EA]">
                  1:1 Square
                </span>
              </div>

              <div className="p-3 rounded-[12px] bg-[#F9F9FB] border border-[#E5E5EA] flex items-center gap-3">
                <div className="w-10 h-10 rounded-[8px] bg-[#FFFFFF] border border-[#E5E5EA] flex items-center justify-center overflow-hidden shrink-0 aspect-square">
                  {branding.faviconUrl ? (
                    <img
                      src={branding.faviconUrl}
                      alt="Website Logo"
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Globe className="w-4 h-4 text-[#636366]" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <span className="text-[13px] font-bold text-[#1D1D1F] block truncate">
                    {branding.faviconUrl ? 'Custom Favicon' : 'Default Icon'}
                  </span>
                  <span className="text-[11px] font-medium text-[#636366] block">
                    Browser tab icon
                  </span>
                </div>
              </div>
            </div>

            <div className="pt-1 flex items-center gap-2">
              <input
                type="file"
                ref={websiteLogoInputRef}
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleUploadWebsiteLogo(file);
                  e.target.value = '';
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => websiteLogoInputRef.current?.click()}
                disabled={isUploadingLogo === 'websiteLogo'}
                className="flex-1 py-1.5 px-3 rounded-[8px] bg-[#FFFFFF] hover:bg-[#F2F2F7] disabled:opacity-40 text-[#1D1D1F] border border-[#D1D1D6] font-semibold text-[12px] tracking-[-0.01em] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Upload className="w-3.5 h-3.5 text-[#007AFF]" />
                <span>
                  {isUploadingLogo === 'websiteLogo' ? 'Uploading...' : 'Upload'}
                </span>
              </button>
              {branding.faviconUrl && (
                <button
                  type="button"
                  onClick={() => handleRemoveWebsiteLogo()}
                  className="p-1.5 rounded-[8px] bg-[#FFFFFF] hover:bg-[#FF3B30]/10 text-[#8E8E93] hover:text-[#FF3B30] border border-[#D1D1D6] cursor-pointer transition-colors"
                  title="Remove Logo"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* PWA App Icon */}
          <div className="rounded-[16px] bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 space-y-3 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between pb-2.5 border-b border-[#E5E5EA] mb-3">
                <span className="text-[14px] font-bold text-[#1D1D1F]">
                  PWA App Icon
                </span>
                <span className="text-[11px] font-semibold text-[#48484A] bg-[#F2F2F7] px-2 py-0.5 rounded-[6px] border border-[#E5E5EA]">
                  Mobile Icon
                </span>
              </div>

              <div className="p-3 rounded-[12px] bg-[#F9F9FB] border border-[#E5E5EA] flex items-center gap-3">
                <div className="w-10 h-10 rounded-[8px] bg-[#FFFFFF] border border-[#E5E5EA] flex items-center justify-center overflow-hidden shrink-0 aspect-square">
                  <img
                    src={branding.pwaIconUrl || '/icon-192.png?v=3'}
                    alt="PWA Icon"
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <span className="text-[13px] font-bold text-[#1D1D1F] block truncate">
                    {branding.pwaIconUrl ? 'Custom PWA Icon' : 'Default Icon'}
                  </span>
                  <span className="text-[11px] font-medium text-[#636366] block">
                    Homescreen launcher
                  </span>
                </div>
              </div>
            </div>

            <div className="pt-1 flex items-center gap-2">
              <input
                type="file"
                ref={appIconInputRef}
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleUploadAppIcon(file);
                  e.target.value = '';
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => appIconInputRef.current?.click()}
                disabled={isUploadingLogo === 'appIcon'}
                className="flex-1 py-1.5 px-3 rounded-[8px] bg-[#FFFFFF] hover:bg-[#F2F2F7] disabled:opacity-40 text-[#1D1D1F] border border-[#D1D1D6] font-semibold text-[12px] tracking-[-0.01em] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Upload className="w-3.5 h-3.5 text-[#007AFF]" />
                <span>
                  {isUploadingLogo === 'appIcon' ? 'Uploading...' : 'Upload'}
                </span>
              </button>

              {branding.pwaIconUrl && (
                <button
                  type="button"
                  onClick={() => handleRemoveAppIcon()}
                  className="p-1.5 rounded-[8px] bg-[#FFFFFF] hover:bg-[#FF3B30]/10 text-[#8E8E93] hover:text-[#FF3B30] border border-[#D1D1D6] cursor-pointer shrink-0 transition-colors"
                  title="Reset to Default"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Website SEO Description (Google Search Snippet) */}
        <div className="p-4 rounded-[16px] bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] space-y-2">
          <label className="block text-[13px] font-bold text-[#1D1D1F]">
            Website SEO Description (Google Search Snippet)
          </label>
          <textarea
            rows={2}
            value={branding.websiteDescription || ''}
            onChange={(e) => setBranding((prev) => ({ ...prev, websiteDescription: e.target.value }))}
            placeholder="Gidhaur Bakery - Order delicious cakes, bakery delicacies, snacks, and beverages..."
            className="w-full px-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 text-[13px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none resize-none"
          />
        </div>

        {/* FSSAI */}
        <div className="p-4 rounded-[16px] bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] space-y-3">
          <div className="flex items-center justify-between pb-2.5 border-b border-[#E5E5EA]">
            <span className="text-[14px] font-bold text-[#1D1D1F]">
              FSSAI
            </span>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-[6px] bg-[#F2F2F7] text-[#48484A] border border-[#E5E5EA] tabular-nums">
              {fssaiLicenseNumber || '20426191000010'}
            </span>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[#636366] mb-1.5">
              14-Digit License Number
            </label>
            <input
              type="text"
              value={fssaiLicenseNumber}
              onChange={(e) => setFssaiLicenseNumber(e.target.value.replace(/[^0-9]/g, '').slice(0, 14))}
              placeholder="20426191000010"
              maxLength={14}
              className="w-full max-w-md px-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 text-[13px] font-semibold text-[#1D1D1F] focus:outline-none tabular-nums"
              id="fssai-license-input"
            />
          </div>
        </div>

        {/* Product Card Shape */}
        <div className="p-4 rounded-[16px] bg-[#FFFFFF] backdrop-blur-none border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] flex items-center justify-between gap-4">
          <div>
            <span className="text-[14px] font-bold text-[#1D1D1F] block">
              Product Card Shape
            </span>
            <span className="text-[11px] font-medium text-[#636366]">
              Storefront catalog card border style
            </span>
          </div>

          <div className="bg-[#E5E5EA]/70 p-1 rounded-[10px] inline-flex gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setHomeCardShape('rounded');
              }}
              className={`px-3.5 py-1.5 rounded-[7px] text-[12px] font-semibold cursor-pointer transition-all ${
                homeCardShape === 'rounded'
                  ? 'bg-white text-[#1D1D1F] font-bold shadow-sm'
                  : 'text-[#48484A] hover:text-[#1D1D1F]'
              }`}
            >
              Rounded
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setHomeCardShape('square');
              }}
              className={`px-3.5 py-1.5 rounded-[7px] text-[12px] font-semibold cursor-pointer transition-all ${
                homeCardShape === 'square'
                  ? 'bg-white text-[#1D1D1F] font-bold shadow-sm'
                  : 'text-[#48484A] hover:text-[#1D1D1F]'
              }`}
            >
              Square
            </button>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* SECTION 2: PAYMENTS & UPI (0ms Persistent Tab)                            */}
      {/* ========================================================================= */}
      <div className={activeSection === 'payments' ? 'block space-y-4' : 'hidden'}>
        <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#E5E5EA]">
            <span className="text-[15px] font-bold text-[#1D1D1F]">
              01. Payment Collection &amp; UPI QR Setup
            </span>
          </div>

          <div className="flex items-center justify-between p-3.5 rounded-[12px] bg-[#F9F9FB] border border-[#E5E5EA]">
            <div className="space-y-0.5">
              <span className="text-[13px] font-semibold text-[#1D1D1F] block">
                Enable Online UPI Payment at Checkout
              </span>
              <span className="text-[12px] font-medium text-[#636366] block">
                Customers scan QR or tap intent to pay directly
              </span>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={enableOnlinePayment}
              onClick={() => setEnableOnlinePayment((prev) => !prev)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full p-0.5 transition-colors focus:outline-none ${
                enableOnlinePayment ? 'bg-[#34C759]' : 'bg-[#E5E5EA]'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-[#FFFFFF] shadow-sm transition-transform ${
                  enableOnlinePayment ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[12px] font-semibold text-[#1D1D1F] mb-1.5">
                Merchant UPI ID (VPA) *
              </label>
              <input
                type="text"
                value={upiId}
                onChange={(e) => setUpiId(e.target.value)}
                placeholder="e.g. gidhaurbakery@upi"
                className="w-full px-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 text-[13px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-[#1D1D1F] mb-1.5">
                Business / Payee Display Name *
              </label>
              <input
                type="text"
                value={upiPayeeName}
                onChange={(e) => setUpiPayeeName(e.target.value)}
                placeholder="Gidhaur Bakery"
                className="w-full px-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 text-[13px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
              />
            </div>
          </div>

          <div className="p-4 rounded-[12px] bg-[#F9F9FB] border border-[#E5E5EA] flex flex-col sm:flex-row items-center gap-5">
            <div className="p-3 rounded-[12px] bg-[#FFFFFF] border border-[#E5E5EA] shadow-sm shrink-0">
              <QRCodeSVG
                value={sampleUpiUri}
                size={112}
                level="H"
                includeMargin={false}
              />
            </div>

            <div className="space-y-2 text-center sm:text-left min-w-0">
              <span className="text-[12px] font-semibold text-[#636366] block">
                Live QR Code Verification Test
              </span>
              <h5 className="font-bold text-[15px] text-[#1D1D1F]">
                {activePayeeName} ({activeUpiId})
              </h5>

              <div className="flex items-center justify-center sm:justify-start gap-2 pt-1 text-xs">
                <span className="font-semibold text-[12px] text-[#48484A]">Test Amount: ₹</span>
                <input
                  type="number"
                  value={previewAmount}
                  onChange={(e) => setPreviewAmount(e.target.value)}
                  className="w-24 px-2.5 py-1 rounded-[7px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-bold text-[#1D1D1F] focus:outline-none tabular-nums"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* SECTION 3: DELIVERY & COVERAGE (0ms Persistent Tab)                       */}
      {/* ========================================================================= */}
      <div className={activeSection === 'delivery' ? 'block space-y-4' : 'hidden'}>
        <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#E5E5EA]">
            <div>
              <span className="text-[15px] font-bold text-[#1D1D1F] block">
                01. Delivery Range &amp; Distance Tier Charges
              </span>
              <span className="text-[12px] font-medium text-[#636366]">
                Configure distance thresholds (km) and delivery fees (₹) for storefront orders
              </span>
            </div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] bg-[#F2F2F7] border border-[#E5E5EA] text-[11px] font-semibold text-[#48484A]">
              <span>Store Coverage: 0 to {tier2MaxKm} km</span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Box 1: Free Delivery */}
            <div className="p-4 rounded-[14px] bg-[#F9F9FB] border border-[#E5E5EA] space-y-3.5 flex flex-col justify-between">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-bold text-[#1D1D1F]">
                    01. Free Delivery
                  </span>
                  <span className="px-2 py-0.5 rounded-[6px] text-[11px] font-bold bg-[#34C759]/12 text-[#248A3D] border border-[#34C759]/25">
                    ₹0 Free
                  </span>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#636366] mb-1">
                    Free Range (0 km up to):
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={freeDeliveryRadiusKm}
                      onChange={(e) => {
                        const val = Math.max(0, Number(e.target.value));
                        setFreeDeliveryRadiusKm(val);
                        if (tier1MaxKm <= val) {
                          setTier1MaxKm(val + 3);
                        }
                        if (tier2MaxKm <= val + 3) {
                          setTier2MaxKm(val + 6);
                        }
                      }}
                      className="w-full px-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-bold text-[#1D1D1F] focus:outline-none tabular-nums"
                      id="free-delivery-km-input"
                    />
                    <span className="text-[12px] font-semibold text-[#636366] shrink-0">km</span>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#636366] mb-1">
                    Delivery Fee
                  </label>
                  <div className="w-full px-3 py-2 rounded-[8px] bg-[#E5E5EA]/50 border border-[#E5E5EA] text-[13px] font-bold text-[#248A3D] tabular-nums flex items-center justify-between">
                    <span>₹0</span>
                    <span className="text-[11px] font-semibold text-[#248A3D]">Free Zone</span>
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-[#E5E5EA]/80">
                <div className="text-[11px] font-medium text-[#636366]">
                  Active Range:{' '}
                  <strong className="text-[#1D1D1F] font-bold">
                    0 to {freeDeliveryRadiusKm} km
                  </strong>
                </div>
              </div>
            </div>

            {/* Box 2: Tier 1 Delivery */}
            <div className="p-4 rounded-[14px] bg-[#F9F9FB] border border-[#E5E5EA] space-y-3.5 flex flex-col justify-between">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-bold text-[#1D1D1F]">
                    02. Tier 1 Delivery
                  </span>
                  <span className="px-2 py-0.5 rounded-[6px] text-[11px] font-bold bg-[#007AFF]/10 text-[#007AFF] border border-[#007AFF]/25">
                    ₹{tier1Fee}
                  </span>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#636366] mb-1">
                    Distance (After {freeDeliveryRadiusKm} km up to):
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={freeDeliveryRadiusKm}
                      step={1}
                      value={tier1MaxKm}
                      onChange={(e) => {
                        const val = Math.max(freeDeliveryRadiusKm, Number(e.target.value));
                        setTier1MaxKm(val);
                        if (tier2MaxKm <= val) {
                          setTier2MaxKm(val + 3);
                        }
                      }}
                      className="w-full px-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-bold text-[#1D1D1F] focus:outline-none tabular-nums"
                      id="tier1-max-km-input"
                    />
                    <span className="text-[12px] font-semibold text-[#636366] shrink-0">km</span>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#636366] mb-1">
                    Delivery Fee (₹)
                  </label>
                  <div className="flex items-center gap-2">
                    <div className="relative w-full flex items-center">
                      <span className="absolute left-3 text-[13px] font-semibold text-[#8E8E93]">₹</span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={tier1Fee}
                        onChange={(e) => setTier1Fee(Math.max(0, Number(e.target.value)))}
                        className="w-full pl-7 pr-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-bold text-[#1D1D1F] focus:outline-none tabular-nums"
                        id="tier1-fee-input"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-[#E5E5EA]/80">
                <div className="text-[11px] font-medium text-[#636366]">
                  Active Range:{' '}
                  <strong className="text-[#1D1D1F] font-bold">
                    {freeDeliveryRadiusKm} to {tier1MaxKm} km
                  </strong>
                </div>
              </div>
            </div>

            {/* Box 3: Tier 2 Delivery */}
            <div className="p-4 rounded-[14px] bg-[#F9F9FB] border border-[#E5E5EA] space-y-3.5 flex flex-col justify-between">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-bold text-[#1D1D1F]">
                    03. Tier 2 Delivery
                  </span>
                  <span className="px-2 py-0.5 rounded-[6px] text-[11px] font-bold bg-[#5856D6]/10 text-[#5856D6] border border-[#5856D6]/25">
                    ₹{tier2Fee}
                  </span>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#636366] mb-1">
                    Distance (After {tier1MaxKm} km up to):
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={tier1MaxKm}
                      step={1}
                      value={tier2MaxKm}
                      onChange={(e) => {
                        const val = Math.max(tier1MaxKm, Number(e.target.value));
                        setTier2MaxKm(val);
                      }}
                      className="w-full px-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-bold text-[#1D1D1F] focus:outline-none tabular-nums"
                      id="tier2-max-km-input"
                    />
                    <span className="text-[12px] font-semibold text-[#636366] shrink-0">km</span>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#636366] mb-1">
                    Delivery Fee (₹)
                  </label>
                  <div className="flex items-center gap-2">
                    <div className="relative w-full flex items-center">
                      <span className="absolute left-3 text-[13px] font-semibold text-[#8E8E93]">₹</span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={tier2Fee}
                        onChange={(e) => setTier2Fee(Math.max(0, Number(e.target.value)))}
                        className="w-full pl-7 pr-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-bold text-[#1D1D1F] focus:outline-none tabular-nums"
                        id="tier2-fee-input"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-[#E5E5EA]/80">
                <div className="text-[11px] font-medium text-[#636366]">
                  Active Range:{' '}
                  <strong className="text-[#1D1D1F] font-bold">
                    {tier1MaxKm} to {tier2MaxKm} km
                  </strong>
                </div>
              </div>
            </div>
          </div>

          {/* Beyond Tier 2 Optional Rate */}
          <div className="p-3.5 rounded-[12px] bg-[#F2F2F7] border border-[#E5E5EA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <span className="text-[13px] font-bold text-[#1D1D1F] block">
                Beyond Tier 2 Coverage (&gt; {tier2MaxKm} km)
              </span>
              <span className="text-[11px] font-medium text-[#636366]">
                Additional rate charged per km for extreme long distances (0 to disable)
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="relative w-28 flex items-center">
                <span className="absolute left-2.5 text-[12px] font-semibold text-[#8E8E93]">₹</span>
                <input
                  type="number"
                  min={0}
                  value={beyondTier2PerKmFee}
                  onChange={(e) => setBeyondTier2PerKmFee(Math.max(0, Number(e.target.value)))}
                  className="w-full pl-6 pr-2 py-1.5 rounded-[7px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[12px] font-bold text-[#1D1D1F] focus:outline-none tabular-nums"
                />
              </div>
              <span className="text-[12px] font-semibold text-[#636366]">/ km</span>
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* SECTION 4: EMAIL NOTIFICATIONS & CUSTOMER DIRECTORY (0ms Persistent Tab)  */}
      {/* ========================================================================= */}
      <div className={activeSection === 'emails' ? 'block space-y-4' : 'hidden'}>
        {/* Daily Limit & WhatsApp Fallback Card */}
        <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E5E5EA]">
            <span className="text-[15px] font-bold text-[#1D1D1F]">
              Daily Limit &amp; WhatsApp Fallback
            </span>

            <span
              className={`inline-flex items-center px-2.5 py-0.5 rounded-[6px] text-[11px] font-semibold border ${
                quotaExhaustedActive
                  ? 'bg-[#FF9500]/12 text-[#C96F00] border-[#FF9500]/25'
                  : 'bg-[#34C759]/12 text-[#248A3D] border-[#34C759]/25'
              }`}
            >
              {quotaExhaustedActive ? 'Limit Full (WhatsApp Active)' : 'Normal Booking Active'}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-[12px] bg-[#F9F9FB] border border-[#E5E5EA]">
            <span className="font-semibold text-[13px] text-[#1D1D1F]">
              Simulate Daily Limit Full (Test WhatsApp Fallback)
            </span>

            <button
              type="button"
              role="switch"
              aria-checked={quotaTestActive}
              onClick={async () => {
                triggerHaptic('selection');
                const nextVal = !quotaTestActive;
                setQuotaTestMode(nextVal);
                setQuotaTestActive(nextVal);
                setQuotaExhaustedActive(nextVal || isQuotaExhausted());

                const nextSettings: RestaurantSettings = {
                  ...settings,
                  contactPhone: sanitizeStorePhone(contactPhone),
                  whatsappFallbackEnabled: nextVal,
                  settingsUpdatedAtMs: Date.now(),
                };
                onUpdate(nextSettings);
                await saveRestaurantSettings(nextSettings);
                try {
                  fetch('/api/settings', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(nextSettings),
                  }).catch(() => {});
                } catch {}
                setQuotaResetToast(
                  nextVal
                    ? '✓ WhatsApp Fallback enabled for all customers.'
                    : '✓ WhatsApp Fallback disabled. Normal checkout restored.'
                );
                setTimeout(() => setQuotaResetToast(null), 3000);
              }}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full p-0.5 transition-colors focus:outline-none ${
                quotaTestActive ? 'bg-[#34C759]' : 'bg-[#E5E5EA]'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-[#FFFFFF] shadow-sm transition-transform ${
                  quotaTestActive ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="fallback-whatsapp-input"
                className="text-[13px] font-medium text-[#636366] whitespace-nowrap"
              >
                Fallback WhatsApp:
              </label>
              <input
                id="fallback-whatsapp-input"
                type="tel"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                placeholder="7488601665"
                className="w-40 px-2.5 py-1.5 bg-[#F9F9FB] border border-[#E5E5EA] focus:border-[#007AFF] focus:bg-[#FFFFFF] rounded-[8px] text-[13px] font-bold text-[#1D1D1F] outline-none transition-colors"
              />
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  handleSave();
                }}
                disabled={isSaving}
                className="px-3 py-1.5 rounded-[8px] bg-[#007AFF] hover:bg-[#0066D6] text-white text-[13px] font-semibold cursor-pointer transition-colors disabled:opacity-50"
              >
                {isSaving ? 'Saving...' : 'Save'}
              </button>
            </div>
            <button
              type="button"
              onClick={async () => {
                triggerHaptic('selection');
                resetQuotaStatus();
                setQuotaTestActive(false);
                setQuotaExhaustedActive(false);
                const nextSettings: RestaurantSettings = {
                  ...settings,
                  contactPhone: sanitizeStorePhone(contactPhone),
                  whatsappFallbackEnabled: false,
                  settingsUpdatedAtMs: Date.now(),
                };
                onUpdate(nextSettings);
                await saveRestaurantSettings(nextSettings);
                try {
                  fetch('/api/settings', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(nextSettings),
                  }).catch(() => {});
                } catch {}
                setQuotaResetToast('✓ Daily quota status reset to normal.');
                setTimeout(() => setQuotaResetToast(null), 3000);
              }}
              className="px-3.5 py-1.5 rounded-[8px] border border-[#E5E5EA] bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] text-[13px] font-semibold tracking-[-0.01em] cursor-pointer transition-colors shrink-0"
            >
              Reset Quota Status
            </button>
          </div>

          {quotaResetToast && (
            <div className="text-[13px] font-semibold text-[#248A3D]">{quotaResetToast}</div>
          )}
        </div>

        {/* Card 1: Sender Gmail & Checkout Rules */}
        <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#E5E5EA]">
            <span className="text-[15px] font-bold text-[#1D1D1F]">
              01. Gmail Sender Configuration &amp; Policy
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex items-center justify-between p-3.5 rounded-[12px] bg-[#F9F9FB] border border-[#E5E5EA]">
              <span className="text-[13px] font-semibold text-[#1D1D1F]">
                Real-Time Order Emails
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={enableEmailNotifications}
                onClick={() => setEnableEmailNotifications((prev) => !prev)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full p-0.5 transition-colors focus:outline-none ${
                  enableEmailNotifications ? 'bg-[#34C759]' : 'bg-[#E5E5EA]'
                }`}
                id="toggle-email-notifications-btn"
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-[#FFFFFF] shadow-sm transition-transform ${
                    enableEmailNotifications ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between p-3.5 rounded-[12px] bg-[#F9F9FB] border border-[#E5E5EA]">
              <span className="text-[13px] font-semibold text-[#1D1D1F]">
                Mandatory Email at Checkout
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={isEmailMandatory}
                onClick={() => setIsEmailMandatory((prev) => !prev)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full p-0.5 transition-colors focus:outline-none ${
                  isEmailMandatory ? 'bg-[#34C759]' : 'bg-[#E5E5EA]'
                }`}
                id="toggle-mandatory-email-btn"
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-[#FFFFFF] shadow-sm transition-transform ${
                    isEmailMandatory ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-[12px] font-semibold text-[#1D1D1F] mb-1.5">
                Sender Gmail Address *
              </label>
              <input
                type="email"
                value={senderEmail}
                onChange={(e) => setSenderEmail(e.target.value)}
                placeholder="yourbakery@gmail.com"
                className="w-full px-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                id="sender-gmail-input"
              />
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-[#1D1D1F] mb-1.5">
                Google App Password (16 Chars) *
              </label>
              <div className="relative flex items-center">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={senderEmailPassword}
                  onChange={(e) => setSenderEmailPassword(e.target.value)}
                  placeholder="xxxx xxxx xxxx xxxx"
                  className="w-full pl-3 pr-9 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                  id="sender-app-password-input"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-2.5 text-[#636366] hover:text-[#1D1D1F] cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-[#1D1D1F] mb-1.5">
                Sender Display Name
              </label>
              <input
                type="text"
                value={senderName}
                onChange={(e) => setSenderName(e.target.value)}
                placeholder="Gidhaur Bakery"
                className="w-full px-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                id="sender-display-name-input"
              />
            </div>
          </div>

          <div className="p-3.5 rounded-[12px] bg-[#F9F9FB] border border-[#E5E5EA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span className="text-[13px] font-semibold text-[#1D1D1F]">
              Instant Live Test Email
            </span>

            <div className="flex items-center gap-2">
              <input
                type="email"
                value={testEmailRecipient}
                onChange={(e) => setTestEmailRecipient(e.target.value)}
                placeholder="Enter recipient email"
                className="w-56 px-3 py-1.5 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                id="test-email-recipient-input"
              />
              <button
                type="button"
                onClick={handleSendTestEmail}
                disabled={isSendingTestEmail}
                className="px-3.5 py-1.5 rounded-[8px] bg-[#007AFF] hover:bg-[#0066D6] text-[#FFFFFF] font-semibold text-[13px] tracking-[-0.01em] shadow-sm flex items-center gap-1.5 disabled:opacity-50 cursor-pointer shrink-0"
                id="send-test-email-btn"
              >
                {isSendingTestEmail ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>{isSendingTestEmail ? 'Sending...' : 'Send Test'}</span>
              </button>
            </div>
          </div>

          {testEmailFeedback && (
            <div
              className={`p-3 rounded-[10px] border text-[13px] font-semibold flex items-center gap-2 ${
                testEmailFeedback.type === 'success'
                  ? 'bg-[#34C759]/12 text-[#248A3D] border-[#34C759]/25'
                  : 'bg-[#FF3B30]/10 border-[#FF3B30]/25 text-[#D70015]'
              }`}
            >
              {testEmailFeedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-[#248A3D] shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-[#D70015] shrink-0" />
              )}
              <span>{testEmailFeedback.text}</span>
            </div>
          )}
        </div>

        {/* Card 2: Notification Events Control */}
        <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#E5E5EA]">
            <span className="text-[15px] font-bold text-[#1D1D1F]">
              02. Notification Milestone Triggers
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {[
              { key: 'notifyOrderPlaced', label: '01. Order Placed (Receipt)' },
              { key: 'notifyOrderConfirmed', label: '02. Order Confirmed by Store' },
              { key: 'notifyKitchenSent', label: '03. Order in Preparation' },
              { key: 'notifyOutForDelivery', label: '04. Out for Delivery' },
              { key: 'notifyDelivered', label: '05. Order Delivered' },
              { key: 'notifyCancellationAccepted', label: '06. Cancellation Accepted' },
              { key: 'notifyCancellationDeclined', label: '07. Cancellation Declined' },
            ].map((item) => {
              const isOn = (emailEventToggles as any)[item.key];
              return (
                <div
                  key={item.key}
                  className="flex items-center justify-between p-3 rounded-[10px] bg-[#F9F9FB] border border-[#E5E5EA]"
                >
                  <span className="text-[13px] font-semibold pr-2 text-[#1D1D1F]">
                    {item.label}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isOn}
                    onClick={() =>
                      setEmailEventToggles((prev) => ({
                        ...prev,
                        [item.key]: !(prev as any)[item.key],
                      }))
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full p-0.5 transition-colors focus:outline-none ${
                      isOn ? 'bg-[#34C759]' : 'bg-[#E5E5EA]'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-[#FFFFFF] shadow-sm transition-transform ${
                        isOn ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
});

PaymentSettings.displayName = 'PaymentSettings';
