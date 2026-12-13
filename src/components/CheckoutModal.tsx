import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ArrowLeft as ArrowLeftIcon,
  X as XIcon,
  Phone as PhoneIcon,
  User as UserIcon,
  MessageSquare as MessageSquareIcon,
  AlertCircle as AlertCircleIcon,
  Loader2 as Loader2Icon,
  Check as CheckIcon,
  Banknote as BanknoteIcon,
  MapPin as MapPinIcon,
  Clock as ClockIcon,
  QrCode as QrCodeIcon,
  Smartphone as SmartphoneIcon,
  Copy as CopyIcon,
  ExternalLink as ExternalLinkIcon,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  Zap,
  Ban,
  Mail as MailIcon,
  Home as HomeIcon,
  Briefcase as BriefcaseIcon,
  Navigation as NavigationIcon,
  Star as StarIcon
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { doc } from 'firebase/firestore';
import { db, auth } from '../firebase/config';
import { guardedSetDoc } from '../services/firestoreWriteGuard';
import { generateDailyOrderId } from '../utils/orderIdGenerator';
import { useCart } from '../context/CartContext';
import { useLocation } from '../context/LocationContext';
import { Order } from '../types';
import { triggerHaptic } from '../utils/haptics';
import { lockBodyScroll, unlockBodyScroll } from '../utils/scrollLock';
import { recordCustomerEmail, sendOrderStatusEmail } from '../services/customerEmailService';
import { QuotaExhaustedModal } from './QuotaExhaustedModal';
import { isQuotaExhausted, markQuotaExhausted, isFirestoreQuotaError } from '../services/quotaService';
import { refreshRestaurantSettingsLive, sanitizeStorePhone } from '../services/staffService';
import { WhatsAppOrderDetails } from '../utils/whatsappOrder';
import { saveCustomerOwnOrder } from '../services/orderArchiveService';
import { registerCustomerOrderForNotifications } from '../services/customerNotificationService';
import {
  validateTenDigitPhone,
  checkClientOrderRateLimit,
  recordClientOrderPlacement,
} from '../utils/securityClient';
import {
  CustomerProfileData,
  getCachedCustomerProfile,
  fetchCustomerProfile,
  getRewardRules,
  calculateProductCoins,
  calculateUsableCoinsForCart,
  deductCustomerCoinsOnCheckout,
} from './customerUserHelper';
import { GBCoin } from './GBCoin';

interface CheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOrderSuccess: (order: Order) => void;
}

const QUICK_NOTES = [
  'Less spicy 🌶️',
  'Extra spoons 🥄',
  'Ring doorbell 🔔',
  'Call before delivery 📞',
  'Leave at door 🚪',
];

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  isOpen,
  onClose,
  onOrderSuccess,
}) => {
  const { items, subtotal, clearCart, setIsCartOpen } = useCart();
  const { userLocation, settings } = useLocation();

  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [notes, setNotes] = useState('');

  // Payment method: NONE selected by default as required
  const [paymentMethod, setPaymentMethod] = useState<'cod' | 'upi' | null>(null);
  const [showUpiQr, setShowUpiQr] = useState(false);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [upiUnavailableNotice, setUpiUnavailableNotice] = useState(false);
  const [paymentErrorGlow, setPaymentErrorGlow] = useState(false);
  const paymentSectionRef = useRef<HTMLDivElement>(null);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [quotaModalOpen, setQuotaModalOpen] = useState(false);
  const [pendingWhatsAppData, setPendingWhatsAppData] = useState<WhatsAppOrderDetails | null>(null);
  const [isWhatsAppFallbackActive, setIsWhatsAppFallbackActive] = useState<boolean>(
    () => Boolean(settings?.whatsappFallbackEnabled) || isQuotaExhausted()
  );

  // Loyalty & Reward Coins State
  const [loggedInProfile, setLoggedInProfile] = useState<CustomerProfileData | null>(() =>
    auth.currentUser ? getCachedCustomerProfile() : null
  );
  const [redeemCoinsEnabled, setRedeemCoinsEnabled] = useState<boolean>(true);

  const rewardRules = settings?.rewardRules
    ? { ...getRewardRules(), ...settings.rewardRules }
    : getRewardRules();
  const earnedCoinsEstimate = calculateProductCoins(subtotal, rewardRules);
  const coinCalc = calculateUsableCoinsForCart(subtotal, loggedInProfile, rewardRules);
  const activeRedeemedCoins =
    rewardRules.enabled && loggedInProfile && redeemCoinsEnabled ? coinCalc.usableCoins : 0;

  const deliveryFee = 0;
  const grandTotal = Math.max(0, subtotal + deliveryFee - activeRedeemedCoins);

  const isOnlinePaymentEnabled =
    settings?.enableOnlinePayment !== false && Boolean(settings?.upiId?.trim());
  const upiId = settings?.upiId?.trim() || 'gidhaurbakery@upi';
  const upiPayeeName = settings?.upiPayeeName?.trim() || 'Gidhaur Bakery';

  // Keep WhatsApp fallback status reactive to live Admin settings & quota events
  useEffect(() => {
    const syncFallbackState = () => {
      setIsWhatsAppFallbackActive(Boolean(settings?.whatsappFallbackEnabled) || isQuotaExhausted());
    };
    syncFallbackState();
    window.addEventListener('swadeep_quota_status_changed', syncFallbackState);
    window.addEventListener('swadeep_settings_updated', syncFallbackState);
    window.addEventListener('storage', syncFallbackState);
    return () => {
      window.removeEventListener('swadeep_quota_status_changed', syncFallbackState);
      window.removeEventListener('swadeep_settings_updated', syncFallbackState);
      window.removeEventListener('storage', syncFallbackState);
    };
  }, [settings?.whatsappFallbackEnabled]);

  // Auto-fill saved customer profile from this device (Name, Phone, Address, Email ONLY).
  // Cooking/delivery notes box must ALWAYS start fresh & empty for every order!
  useEffect(() => {
    if (!isOpen) {
      setQuotaModalOpen(false);
      return;
    }
    if (isOpen) {
      triggerHaptic('medium');
      // Refresh live settings (including WhatsApp fallback toggle & contact phone) so all devices stay in sync
      refreshRestaurantSettingsLive()
        .then((freshSettings) => {
          setIsWhatsAppFallbackActive(Boolean(freshSettings?.whatsappFallbackEnabled) || isQuotaExhausted());
        })
        .catch(() => {});
      // Reset payment method selection to null every time modal opens
      setPaymentMethod(null);
      setPaymentErrorGlow(false);
      setShowUpiQr(false);
      setUpiUnavailableNotice(false);
      setNotes(''); // Strictly reset cooking/delivery note box to empty

      const currentUser = auth.currentUser;
      if (currentUser) {
        const cachedProf = getCachedCustomerProfile();
        if (cachedProf && cachedProf.uid === currentUser.uid) {
          setLoggedInProfile(cachedProf);
          const defAddr = Array.isArray(cachedProf.savedAddresses)
            ? cachedProf.savedAddresses.find((a: any) => a.isDefault) || cachedProf.savedAddresses[0]
            : null;
          if (defAddr) {
            if (defAddr.customerName) setCustomerName(defAddr.customerName);
            if (defAddr.phone) setPhone(defAddr.phone.replace(/\D/g, '').slice(-10));
            if (defAddr.address) setAddress(defAddr.address);
            if (defAddr.email) setCustomerEmail(defAddr.email);
          } else {
            if (cachedProf.NAME) setCustomerName(cachedProf.NAME);
            if (cachedProf.PHONE) setPhone(cachedProf.PHONE.replace(/\D/g, '').slice(-10));
            if (cachedProf['NEWEST ADDRESS']) setAddress(cachedProf['NEWEST ADDRESS']);
            if (cachedProf.EMAIL && !cachedProf.EMAIL.endsWith('@swadeep.local')) {
              setCustomerEmail(cachedProf.EMAIL);
            }
          }
        } else {
          fetchCustomerProfile(currentUser.uid)
            .then((prof) => {
              if (prof) {
                setLoggedInProfile(prof);
                const defAddr = Array.isArray(prof.savedAddresses)
                  ? prof.savedAddresses.find((a: any) => a.isDefault) || prof.savedAddresses[0]
                  : null;
                if (defAddr) {
                  if (defAddr.customerName) setCustomerName((prev) => prev || defAddr.customerName);
                  if (defAddr.phone) setPhone((prev) => prev || defAddr.phone.replace(/\D/g, '').slice(-10));
                  if (defAddr.address) setAddress((prev) => prev || defAddr.address);
                  if (defAddr.email) setCustomerEmail((prev) => prev || defAddr.email);
                } else {
                  if (prof.NAME) setCustomerName((prev) => prev || prof.NAME);
                  if (prof.PHONE) setPhone((prev) => prev || prof.PHONE.replace(/\D/g, '').slice(-10));
                  if (prof['NEWEST ADDRESS']) setAddress((prev) => prev || prof['NEWEST ADDRESS']);
                }
              }
            })
            .catch(() => {});
        }
      } else {
        setLoggedInProfile(null);
      }

      try {
        const savedProfileStr = localStorage.getItem('swadeep_customer_profile');
        if (savedProfileStr) {
          const profile = JSON.parse(savedProfileStr);
          if (profile.customerName) setCustomerName(profile.customerName);
          if (profile.phone) setPhone(profile.phone);
          if (profile.address) setAddress(profile.address);
          if (profile.customerEmail) setCustomerEmail(profile.customerEmail);

          // Purge legacy saved notes from stored profile so it never reappears
          if (profile.notes) {
            delete profile.notes;
            localStorage.setItem('swadeep_customer_profile', JSON.stringify(profile));
          }
        }
      } catch (e) {
        console.warn('Could not read saved profile:', e);
      }
    }
  }, [isOpen]);

  // Prevent background home screen from scrolling while checkout is open
  useEffect(() => {
    if (!isOpen) return;
    lockBodyScroll();

    return () => {
      unlockBodyScroll();
    };
  }, [isOpen]);

  const handleCloseNavigation = useCallback(() => {
    triggerHaptic('light');
    onClose();
    setIsCartOpen(true);
  }, [onClose, setIsCartOpen]);

  const validate = () => {
    const errs: Record<string, string> = {};
    if (!customerName.trim() || customerName.trim().length < 2) {
      errs.customerName = 'Please enter your name';
    }

    const phoneValidation = validateTenDigitPhone(phone);
    if (!phoneValidation.valid) {
      errs.phone = phoneValidation.error || 'Enter valid 10-digit number';
    }

    if (!address.trim() || address.trim().length < 5) {
      errs.address = 'Please enter complete delivery address';
    }

    const isEmailMandatory = settings?.isEmailMandatory === true;
    const cleanEmail = customerEmail.trim();

    if (isEmailMandatory) {
      if (!cleanEmail) {
        errs.customerEmail = 'Email is required for order status updates';
      } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        errs.customerEmail = 'Please enter a valid email address';
      }
    } else if (cleanEmail) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        errs.customerEmail = 'Please enter a valid email address';
      }
    }

    if (!paymentMethod) {
      errs.paymentMethod = 'required';
      setPaymentErrorGlow(true);
      setTimeout(() => {
        paymentSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 50);
    } else {
      setPaymentErrorGlow(false);
    }

    setErrors(errs);
    if (Object.keys(errs).length > 0) {
      triggerHaptic('error');
      return false;
    }
    return true;
  };

  const handleAddQuickNote = (noteText: string) => {
    triggerHaptic('light');
    setNotes((prev) => {
      if (!prev.trim()) return noteText;
      if (prev.includes(noteText)) return prev;
      return `${prev.trim()}, ${noteText}`;
    });
  };

  const handleCopyUpiId = (e: React.MouseEvent) => {
    e.stopPropagation();
    triggerHaptic('light');
    if (navigator.clipboard) {
      navigator.clipboard.writeText(upiId);
      setCopiedUpi(true);
      setTimeout(() => setCopiedUpi(false), 2000);
    }
  };

  const handleSelectUpiOption = () => {
    if (!isOnlinePaymentEnabled) {
      triggerHaptic('error');
      setUpiUnavailableNotice(true);
      setTimeout(() => setUpiUnavailableNotice(false), 4000);
      return;
    }
    triggerHaptic('selection');
    setPaymentErrorGlow(false);
    setUpiUnavailableNotice(false);
    setPaymentMethod('upi');
    if (errors.paymentMethod) setErrors((prev) => ({ ...prev, paymentMethod: '' }));
  };

  const executeOrderPlacement = async () => {
    if (items.length === 0) {
      triggerHaptic('error');
      setServerError('Your cart is empty.');
      return;
    }

    const fallbackActive = Boolean(settings?.whatsappFallbackEnabled) || isQuotaExhausted();

    if (!fallbackActive && !validate()) return;

    const cleanPhone = phone.trim().replace(/\D/g, '').slice(0, 10);
    const cleanName = customerName.trim().slice(0, 80);
    const cleanAddress = address.trim().slice(0, 300);
    const cleanEmail = customerEmail.trim().slice(0, 120);
    const cleanNotes = notes.trim().slice(0, 250);

    const orderItems = items.map((cartItem) => {
      const basePrice = cartItem.selectedVariant ? cartItem.selectedVariant.price : cartItem.product.price;
      const extrasTotal = cartItem.selectedExtras && cartItem.selectedExtras.length > 0
        ? cartItem.selectedExtras.reduce((sum, e) => sum + (Number(e.price) || 0), 0)
        : 0;
      const unitPrice = basePrice + extrasTotal;

      let itemName = cartItem.product.name;
      if (cartItem.selectedVariant && !itemName.toLowerCase().includes(cartItem.selectedVariant.name.toLowerCase())) {
        itemName = `${itemName} (${cartItem.selectedVariant.name})`;
      }

      const prepTime =
        typeof cartItem.product.prepTimeMinutes === 'number' && cartItem.product.prepTimeMinutes > 0
          ? cartItem.product.prepTimeMinutes
          : undefined;

      return {
        productId: cartItem.product.id,
        name: itemName,
        selectedSize: cartItem.selectedVariant?.name,
        selectedExtras: cartItem.selectedExtras && cartItem.selectedExtras.length > 0 ? cartItem.selectedExtras : undefined,
        price: unitPrice,
        quantity: cartItem.quantity,
        imageUrl: cartItem.selectedVariant?.imageUrl || cartItem.product.imageUrl || '',
        category: cartItem.product.category,
        prepTimeMinutes: prepTime,
        hasKitchenPrepTime: typeof prepTime === 'number' && prepTime > 0,
        isNonFood: !(typeof prepTime === 'number' && prepTime > 0),
      };
    });

    const chosenPaymentMethod = paymentMethod === 'upi' ? 'upi' : 'cod';

    const whatsAppData: WhatsAppOrderDetails = {
      restaurantName: settings?.restaurantName || 'Gidhaur Bakery',
      customerName: cleanName,
      phone: cleanPhone,
      address: cleanAddress,
      notes: cleanNotes,
      items: orderItems.map((oi) => ({
        name: oi.name,
        selectedSize: oi.selectedSize,
        selectedExtras: oi.selectedExtras,
        quantity: oi.quantity,
        price: oi.price,
      })),
      subtotal,
      totalAmount: grandTotal,
      paymentMethod: chosenPaymentMethod,
    };

    // If Admin WhatsApp fallback toggle is ON or Firestore daily limit is exhausted,
    // divert immediately to the WhatsApp direct checkout popup before touching rate limits or Firestore.
    if (fallbackActive) {
      setErrors({});
      setPaymentErrorGlow(false);
      setIsSubmitting(false);
      setPendingWhatsAppData(whatsAppData);
      setQuotaModalOpen(true);
      return;
    }

    // Rule 6: Client-side 5 orders per 10 minutes per device anti-spam check
    const rateCheck = checkClientOrderRateLimit();
    if (!rateCheck.allowed) {
      triggerHaptic('error');
      setServerError(
        `Security limit reached: Maximum 5 orders allowed within 10 minutes on this device. Please try again in ${rateCheck.waitMinutes} min.`
      );
      return;
    }

    triggerHaptic('heavy');
    setIsSubmitting(true);
    setServerError(null);

    // Generate 5-digit random order ID as requested
    let generatedOrderId = String(Math.floor(10000 + Math.random() * 90000));
    try {
      generatedOrderId = await generateDailyOrderId();
    } catch {
      generatedOrderId = String(Math.floor(10000 + Math.random() * 90000));
    }

    // Auto-save ONLY permanent identity details (Name, Phone, Address, Email) for future checkout.
    // Cooking/delivery note is per-order only and is excluded so the note box stays completely fresh and empty.
    try {
      localStorage.setItem(
        'swadeep_customer_profile',
        JSON.stringify({
          customerName: cleanName,
          phone: cleanPhone,
          address: cleanAddress,
          customerEmail: cleanEmail,
          lastUpdated: new Date().toISOString(),
        })
      );
    } catch (e) {
      console.warn('LocalStorage profile save error:', e);
    }

    const orderPayload = {
      orderId: generatedOrderId,
      customerUid: loggedInProfile?.uid || undefined,
      customerName: cleanName,
      phone: cleanPhone,
      customerEmail: cleanEmail || undefined,
      address: cleanAddress,
      notes: cleanNotes,
      paymentMethod: chosenPaymentMethod,
      paymentStatus: 'unpaid' as const,
      items: orderItems,
      subtotal,
      deliveryFee: 0,
      pointsRedeemed: activeRedeemedCoins > 0 ? activeRedeemedCoins : 0,
      pointsEarnedEstimate: earnedCoinsEstimate > 0 ? earnedCoinsEstimate : 0,
      pointsCredited: false,
      totalAmount: grandTotal,
      status: 'pending' as const,
      customerLocation: userLocation || null,
      createdAt: new Date().toISOString(),
    };

    // Record Guest User profile (keyed by 10-digit phone, storing latest name, email & address)
    try {
      Promise.resolve(
        recordCustomerEmail({
          name: cleanName,
          email: cleanEmail,
          phone: cleanPhone,
          address: cleanAddress,
          orderId: generatedOrderId,
        })
      ).catch(() => {});
    } catch {}

    if (cleanEmail && settings?.emailEventToggles?.notifyOrderPlaced === true) {
      sendOrderStatusEmail(orderPayload as any, 'pending', settings);
    }

    const sanitizedOrderPayload = JSON.parse(JSON.stringify(orderPayload));

    // Save recent order to localStorage immediately for instant persistence
    const fullRecentOrder = {
      id: generatedOrderId,
      orderId: generatedOrderId,
      customerUid: loggedInProfile?.uid || undefined,
      phone: cleanPhone,
      customerName: cleanName,
      address: cleanAddress,
      notes: cleanNotes,
      createdAt: new Date().toISOString(),
      totalAmount: grandTotal,
      subtotal,
      deliveryFee: 0,
      pointsRedeemed: activeRedeemedCoins > 0 ? activeRedeemedCoins : 0,
      pointsEarnedEstimate: earnedCoinsEstimate > 0 ? earnedCoinsEstimate : 0,
      paymentMethod: chosenPaymentMethod,
      paymentStatus: 'unpaid',
      status: 'pending',
      items: orderItems,
      itemCount: items.reduce((s, i) => s + i.quantity, 0),
    };

    // Sync to backend Express server first and verify rate limit / phone / price rules
    try {
      const apiRes = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...sanitizedOrderPayload,
          id: generatedOrderId,
        }),
      });
      if (apiRes.status === 429 || apiRes.status === 400) {
        const errData = await apiRes.json().catch(() => ({}));
        setIsSubmitting(false);
        triggerHaptic('error');
        setServerError(
          errData?.error || 'Order rejected by security policy (check phone number or 5-orders/10-min rate limit).'
        );
        return;
      }
    } catch {
      // Offline fallback allowed if client rate limit & phone validation passed
    }

    recordClientOrderPlacement();

    // Deduct redeemed loyalty coins from logged-in user's wallet (allowed by anti-spoofing rules)
    if (loggedInProfile?.uid && activeRedeemedCoins > 0) {
      deductCustomerCoinsOnCheckout({
        uid: loggedInProfile.uid,
        redeemCoins: activeRedeemedCoins,
        orderId: generatedOrderId,
      })
        .then((updatedProf) => {
          if (updatedProf) setLoggedInProfile(updatedProf);
        })
        .catch(() => {});
    }

    try {
      saveCustomerOwnOrder(fullRecentOrder);
      registerCustomerOrderForNotifications(generatedOrderId, cleanPhone);
    } catch (e) {
      console.warn('LocalStorage recent orders error:', e);
    }

    try {
      const orderRef = doc(db, 'orders', generatedOrderId);
      // Persist to Firestore via Write Guard
      guardedSetDoc(orderRef, sanitizedOrderPayload, undefined, 'checkout.placeOrder').catch((err) => {
        console.warn('Firestore background order sync notice:', err);
        if (isFirestoreQuotaError(err)) {
          markQuotaExhausted();
          setIsSubmitting(false);
          setPendingWhatsAppData(whatsAppData);
          setQuotaModalOpen(true);
        }
      });

      const confirmedOrderData: Order = {
        id: generatedOrderId,
        orderId: generatedOrderId,
        customerUid: loggedInProfile?.uid || undefined,
        customerName: cleanName,
        phone: cleanPhone,
        customerEmail: cleanEmail || undefined,
        address: cleanAddress,
        notes: cleanNotes,
        paymentMethod: chosenPaymentMethod,
        paymentStatus: 'unpaid',
        items: orderItems,
        subtotal,
        deliveryFee: 0,
        pointsRedeemed: activeRedeemedCoins > 0 ? activeRedeemedCoins : 0,
        pointsEarnedEstimate: earnedCoinsEstimate > 0 ? earnedCoinsEstimate : 0,
        totalAmount: grandTotal,
        status: 'pending',
        customerLocation: userLocation || undefined,
        createdAt: new Date(),
      };

      // If user selected UPI, try opening the UPI Intent Deep link automatically on mobile devices
      if (chosenPaymentMethod === 'upi') {
        const upiIntentUri = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(
          upiPayeeName
        )}&am=${grandTotal}&cu=INR&tn=${encodeURIComponent(`Gidhaur Bakery Order ${generatedOrderId}`)}`;
        
        try {
          if (typeof window !== 'undefined' && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
            window.location.href = upiIntentUri;
          }
        } catch (e) {
          console.warn('UPI intent invoke:', e);
        }
      }

      clearCart();
      setNotes('');
      setIsSubmitting(false);
      triggerHaptic('success');
      onClose();
      onOrderSuccess(confirmedOrderData);
    } catch (err: any) {
      console.warn('Order sync note: placing order locally (Firestore network/permission fallback):', err?.message || err);
      // Fallback in case of local firestore error
      const fallbackOrderData: Order = {
        id: generatedOrderId,
        orderId: generatedOrderId,
        customerUid: loggedInProfile?.uid || undefined,
        customerName: cleanName,
        phone: cleanPhone,
        customerEmail: cleanEmail || undefined,
        address: cleanAddress,
        notes: cleanNotes,
        paymentMethod: chosenPaymentMethod,
        paymentStatus: 'unpaid',
        items: orderItems,
        subtotal,
        deliveryFee: 0,
        pointsRedeemed: activeRedeemedCoins > 0 ? activeRedeemedCoins : 0,
        pointsEarnedEstimate: earnedCoinsEstimate > 0 ? earnedCoinsEstimate : 0,
        totalAmount: grandTotal,
        status: 'pending',
        customerLocation: userLocation || undefined,
        createdAt: new Date(),
      };

      try {
        fetch('/api/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...fallbackOrderData,
            createdAt: new Date().toISOString(),
          }),
        }).catch(() => {});

        saveCustomerOwnOrder({ ...fallbackOrderData, createdAt: new Date().toISOString() });
      } catch {}

      clearCart();
      setNotes('');
      setIsSubmitting(false);
      triggerHaptic('success');
      onClose();
      onOrderSuccess(fallbackOrderData);
    }
  };

  const handleSubmitOrder = (e: React.FormEvent) => {
    e.preventDefault();
    executeOrderPlacement();
  };

  // Active UPI deep link for current grand total
  const activeUpiDeeplink = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(
    upiPayeeName
  )}&am=${grandTotal}&cu=INR&tn=${encodeURIComponent('Gidhaur Bakery Order')}`;

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#FFFFFF] flex flex-col overflow-hidden select-none"
      id="checkout-fullscreen-view"
    >
      {/* Container - Native iOS Mobile Presentation max-w-xl */}
      <div
        className="relative bg-[#FFFFFF] w-full h-full max-w-xl mx-auto flex flex-col overflow-hidden sm:border-x sm:border-black/[0.06] sm:shadow-xl"
        onClick={(e) => e.stopPropagation()}
        id="checkout-modal"
      >
        {/* Form Body with Profile-Style Unified Top Delivery Card */}
        <form onSubmit={handleSubmitOrder} className="modal-scroll-container flex-1 overflow-y-auto px-3.5 pt-[max(env(safe-area-inset-top,0.75rem),0.75rem)] sm:px-5 space-y-4 select-text pb-28 sm:pb-32">
          {isWhatsAppFallbackActive && (
            <div className="p-3.5 bg-amber-50 border border-amber-200/90 text-amber-900 text-xs rounded-2xl flex items-center gap-2.5 shadow-2xs">
              <AlertCircleIcon className="w-4 h-4 shrink-0 text-amber-600" />
              <span className="font-medium leading-relaxed">
                Online order limit is full for today. Tap <strong>Checkout via WhatsApp</strong> below to send your order directly on WhatsApp.
              </span>
            </div>
          )}

          {serverError && (
            <div className="p-3.5 bg-red-50 border border-red-200/90 text-red-700 text-xs rounded-2xl flex items-center gap-2.5 shadow-2xs">
              <AlertCircleIcon className="w-4 h-4 shrink-0 text-red-600" />
              <span className="font-medium leading-relaxed">{serverError}</span>
            </div>
          )}

          {/* SECTION 1: Expanded Top Delivery Details Card (Profile View Design Language — No Banner, No Avatar) */}
          <div className="bg-[#FFFFFF] rounded-[28px] p-3.5 sm:p-4 shadow-[0_8px_30px_rgba(0,0,0,0.04)] border border-[#E5E7EB]/80 space-y-3">
            {/* Top Bar Inside Card: Left = ← Back Button, Right = Horizontally Scrollable Saved Address Pills (No Default Star/Text, No Item Badge) */}
            <div className="flex items-center justify-between gap-2.5 pt-0.5">
              <button
                type="button"
                onClick={handleCloseNavigation}
                className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#111827] font-bold text-[12px] px-3.5 py-1.5 rounded-full flex items-center gap-1 active:scale-95 transition-all cursor-pointer shrink-0 touch-manipulation"
                aria-label="Back to Cart"
                id="checkout-back-btn"
              >
                <span>← Back</span>
              </button>

              {loggedInProfile && Array.isArray(loggedInProfile.savedAddresses) && loggedInProfile.savedAddresses.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 ml-auto min-w-0">
                  {loggedInProfile.savedAddresses.map((addr) => {
                    const isCurrent = address === addr.address && phone === addr.phone.replace(/\D/g, '').slice(-10);
                    const normLabel = (addr.label || 'Home').trim().toLowerCase();
                    const AddrSvgIcon =
                      normLabel === 'work' || normLabel === 'office'
                        ? BriefcaseIcon
                        : normLabel === 'other'
                        ? NavigationIcon
                        : HomeIcon;
                    const activeColorClass =
                      normLabel === 'work' || normLabel === 'office'
                        ? 'bg-[#F5F3FF] text-[#6D28D9] border-[#C4B5FD] shadow-2xs'
                        : normLabel === 'other'
                        ? 'bg-[#F0FDFA] text-[#0D9488] border-[#99F6E4] shadow-2xs'
                        : 'bg-[#EFF6FF] text-[#2563EB] border-[#93C5FD] shadow-2xs';

                    return (
                      <button
                        key={addr.id}
                        type="button"
                        onClick={() => {
                          triggerHaptic('selection');
                          if (addr.phone) setPhone(addr.phone.replace(/\D/g, '').slice(-10));
                          if (addr.customerName) setCustomerName(addr.customerName);
                          if (addr.address) setAddress(addr.address);
                          if (addr.email) setCustomerEmail(addr.email);
                          if (addr.notes) setNotes(addr.notes);
                          setErrors({});
                        }}
                        className={`px-3 py-1.5 rounded-full text-[11.5px] font-bold shrink-0 cursor-pointer active:scale-95 transition-all flex items-center gap-1.5 border ${
                          isCurrent
                            ? activeColorClass
                            : 'bg-[#F8F9FA] hover:bg-[#F2F2F7] text-[#111827] border-[#E5E7EB]'
                        }`}
                      >
                        <AddrSvgIcon className="w-3.5 h-3.5 stroke-[2.2] shrink-0" />
                        <span>{addr.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Inset Grouped Address Fields Inside Unified Card */}
            <div className="bg-[#FFFFFF] rounded-[20px] border border-[#E5E7EB]/90 overflow-hidden divide-y divide-slate-200/60">
              {/* Row 1: Phone Number */}
              <div className="px-3.5 py-2.5 flex items-center gap-3 transition-colors focus-within:bg-white">
                <div className="w-8 h-8 rounded-[10px] bg-white border border-[#E5E7EB]/80 text-slate-600 flex items-center justify-center shrink-0">
                  <PhoneIcon className="w-4 h-4 text-slate-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <input
                    type="tel"
                    value={phone}
                    onFocus={() => triggerHaptic('selection')}
                    onChange={(e) => {
                      const val = e.target.value.replace(/\D/g, '').slice(0, 10);
                      setPhone(val);
                      if (errors.phone) setErrors((prev) => ({ ...prev, phone: '' }));
                    }}
                    placeholder="10-digit Mobile Number *"
                    maxLength={10}
                    className="w-full bg-transparent text-[13.5px] font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
                    id="checkout-phone-input"
                  />
                  {errors.phone && (
                    <p className="text-[10px] text-red-500 font-semibold mt-0.5">{errors.phone}</p>
                  )}
                </div>
              </div>

              {/* Row 2: Full Name */}
              <div className="px-3.5 py-2.5 flex items-center gap-3 transition-colors focus-within:bg-white">
                <div className="w-8 h-8 rounded-[10px] bg-white border border-[#E5E7EB]/80 text-slate-600 flex items-center justify-center shrink-0">
                  <UserIcon className="w-4 h-4 text-slate-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <input
                    type="text"
                    maxLength={80}
                    value={customerName}
                    onFocus={() => triggerHaptic('selection')}
                    onChange={(e) => {
                      setCustomerName(e.target.value.slice(0, 80));
                      if (errors.customerName) setErrors((prev) => ({ ...prev, customerName: '' }));
                    }}
                    placeholder="Full Name *"
                    className="w-full bg-transparent text-[13.5px] font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
                    id="checkout-name-input"
                  />
                  {errors.customerName && (
                    <p className="text-[10px] text-red-500 font-semibold mt-0.5">{errors.customerName}</p>
                  )}
                </div>
              </div>

              {/* Row 3: Address */}
              <div className="px-3.5 py-2.5 flex items-start gap-3 transition-colors focus-within:bg-white">
                <div className="w-8 h-8 rounded-[10px] bg-white border border-[#E5E7EB]/80 text-slate-600 flex items-center justify-center shrink-0 mt-0.5">
                  <MapPinIcon className="w-4 h-4 text-slate-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <textarea
                    maxLength={300}
                    value={address}
                    onFocus={() => triggerHaptic('selection')}
                    onChange={(e) => {
                      setAddress(e.target.value.slice(0, 300));
                      if (errors.address) setErrors((prev) => ({ ...prev, address: '' }));
                    }}
                    placeholder="Complete Delivery Address (House No, Flat, Street, Landmark) *"
                    rows={2}
                    className="w-full bg-transparent text-[13.5px] font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none resize-none leading-snug"
                    id="checkout-address-input"
                  />
                  {errors.address && (
                    <p className="text-[10px] text-red-500 font-semibold mt-0.5">{errors.address}</p>
                  )}
                </div>
              </div>

              {/* Row 4: Email */}
              <div className="px-3.5 py-2.5 flex items-center gap-3 transition-colors focus-within:bg-white">
                <div className="w-8 h-8 rounded-[10px] bg-white border border-[#E5E7EB]/80 text-slate-600 flex items-center justify-center shrink-0">
                  <MailIcon className="w-4 h-4 text-slate-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <input
                    type="email"
                    maxLength={120}
                    value={customerEmail}
                    onFocus={() => triggerHaptic('selection')}
                    onChange={(e) => {
                      setCustomerEmail(e.target.value.slice(0, 120));
                      if (errors.customerEmail) setErrors((prev) => ({ ...prev, customerEmail: '' }));
                    }}
                    placeholder={settings?.isEmailMandatory ? "Email for order receipt & tracking *" : "Email for order receipt (optional)"}
                    className="w-full bg-transparent text-[13.5px] font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
                    id="checkout-email-input"
                  />
                  {errors.customerEmail && (
                    <p className="text-[10px] text-red-500 font-semibold mt-0.5">{errors.customerEmail}</p>
                  )}
                </div>
              </div>

              {/* Row 5: Cooking / Delivery Note */}
              <div className="px-3.5 py-2.5 flex items-center gap-3 transition-colors focus-within:bg-white">
                <div className="w-8 h-8 rounded-[10px] bg-white border border-[#E5E7EB]/80 text-slate-600 flex items-center justify-center shrink-0">
                  <MessageSquareIcon className="w-4 h-4 text-slate-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <input
                    type="text"
                    maxLength={250}
                    value={notes}
                    onFocus={() => triggerHaptic('selection')}
                    onChange={(e) => setNotes(e.target.value.slice(0, 250))}
                    placeholder="Cooking or delivery note (optional)"
                    className="w-full bg-transparent text-[13.5px] font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
                    id="checkout-notes-input"
                  />
                </div>
              </div>
            </div>

            {/* Quick Note Pills Inside Same Card */}
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pt-0.5 pb-0.5">
              {QUICK_NOTES.map((qNote) => (
                <button
                  key={qNote}
                  type="button"
                  onClick={() => handleAddQuickNote(qNote)}
                  className="text-[12px] font-semibold whitespace-nowrap px-3.5 py-1.5 rounded-full bg-[#F8F9FA] hover:bg-[#F2F2F7] active:scale-95 text-slate-800 border border-[#E5E7EB] transition-all cursor-pointer shrink-0 inline-flex items-center"
                >
                  + {qNote}
                </button>
              ))}
            </div>
          </div>

          {/* Delivery ETA Inset Pill */}
          <div className="flex items-center justify-between bg-white px-4 py-2.5 rounded-[16px] border border-black/[0.05] shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
            <span className="flex items-center gap-2 text-slate-600 font-medium text-[12.5px]">
              <ClockIcon className="w-4 h-4 text-emerald-600" />
              <span>Estimated Delivery</span>
            </span>
            <span className="font-bold text-slate-900 text-[13px] bg-slate-100 px-2.5 py-0.5 rounded-full">
              20–30 mins
            </span>
          </div>

          {/* LOYALTY & REWARD COINS (Apple Wallet Card Experience) */}
          {rewardRules.enabled && (
            <div className="rounded-[20px] bg-gradient-to-br from-amber-500/[0.08] via-amber-500/[0.03] to-white border border-amber-500/20 p-4 shadow-[0_1px_3px_rgba(0,0,0,0.02)] space-y-3">
              {loggedInProfile ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-amber-500/15 border border-amber-500/30 flex items-center justify-center p-1.5 shrink-0 shadow-2xs">
                        <GBCoin className="w-full h-full object-contain" />
                      </div>
                      <span className="text-[14px] font-bold text-slate-900 tracking-tight whitespace-nowrap">
                        {coinCalc.spendableCoins} GB Coins
                      </span>
                    </div>

                    {earnedCoinsEstimate > 0 && (
                      <span className="text-[11.5px] font-bold text-emerald-700 bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/20 shrink-0 whitespace-nowrap inline-flex items-center gap-1.5">
                        <GBCoin className="w-3.5 h-3.5 object-contain inline-block" />
                        <span>+Earn {earnedCoinsEstimate} Coins</span>
                      </span>
                    )}
                  </div>

                  {coinCalc.spendableCoins > 0 && (
                    <>
                      {coinCalc.canRedeem && coinCalc.usableCoins > 0 ? (
                        <div
                          onClick={() => {
                            triggerHaptic('selection');
                            setRedeemCoinsEnabled(!redeemCoinsEnabled);
                          }}
                          className="flex items-center justify-between p-3 rounded-[14px] bg-white border border-amber-200/80 cursor-pointer shadow-2xs hover:bg-amber-50/30 transition-all select-none"
                        >
                          <div className="space-y-0.5">
                            <span className="text-[12.5px] font-bold text-slate-900 flex items-center gap-1.5">
                              <GBCoin className="w-4 h-4 object-contain" />
                              <span>Redeem {coinCalc.usableCoins} GB Coins</span>
                            </span>
                            <span className="text-[11px] text-emerald-700 font-semibold block">
                              Instant ₹{coinCalc.usableCoins} discount on this order
                            </span>
                          </div>

                          {/* Native iOS Switch Toggle */}
                          <div
                            className={`w-12 h-7 rounded-full transition-colors relative flex items-center p-0.5 shrink-0 ${
                              redeemCoinsEnabled ? 'bg-emerald-600' : 'bg-slate-200'
                            }`}
                          >
                            <div
                              className={`w-6 h-6 rounded-full bg-white shadow-md transform transition-transform ${
                                redeemCoinsEnabled ? 'translate-x-5' : 'translate-x-0'
                              }`}
                            />
                          </div>
                        </div>
                      ) : coinCalc.amountNeededForMinOrder > 0 ? (
                        <div className="p-3 rounded-[14px] bg-white/90 border border-amber-200/70 text-[11.5px] font-medium text-amber-900 flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 flex-wrap">
                            <span>Add <strong>₹{coinCalc.amountNeededForMinOrder}</strong> more to unlock your</span>
                            <span className="inline-flex items-center gap-0.5 font-bold">
                              <GBCoin className="w-4 h-4 object-contain" />
                              <span>{coinCalc.spendableCoins} GB Coins!</span>
                            </span>
                          </span>
                          <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full shrink-0">
                            Min ₹{rewardRules.minOrderForRedeem}
                          </span>
                        </div>
                      ) : null}
                    </>
                  )}
                </>
              ) : (
                /* Guest User Clean Conversion Card */
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-amber-500/15 border border-amber-500/30 flex items-center justify-center p-1.5 shrink-0 shadow-2xs">
                    <GBCoin className="w-full h-full object-contain" />
                  </div>
                  <div className="text-[12px] leading-snug text-slate-700">
                    You will earn <strong className="text-amber-900 font-bold">+{earnedCoinsEstimate} GB Coins (₹{earnedCoinsEstimate})</strong> on this order. Login anytime with your phone to claim coins + get <strong className="text-amber-900 font-bold">{rewardRules.welcomeBonusCoins} Welcome GB Coins</strong>!
                  </div>
                </div>
              )}
            </div>
          )}

          {/* SECTION 2: Bill Summary (iOS Receipt Card) */}
          <div className="space-y-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 px-2">
              Bill Summary
            </span>

            <div className="bg-white rounded-[20px] p-4 border border-black/[0.05] shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-2.5">
              <div className="space-y-2 text-[13px] text-slate-600">
                <div className="flex justify-between items-center">
                  <span className="font-normal text-slate-600">Items Subtotal</span>
                  <span className="font-medium text-slate-900">₹{subtotal}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="font-normal text-slate-600 flex items-center gap-1">
                    Delivery Fee <span className="text-[11px] text-slate-400">(0–{settings?.freeDeliveryRadiusKm ?? 5} km)</span>
                  </span>
                  <span className="text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded-full text-[10.5px] border border-emerald-200/70">
                    FREE
                  </span>
                </div>
                {activeRedeemedCoins > 0 && (
                  <div className="flex justify-between items-center text-emerald-700 font-semibold">
                    <span className="flex items-center gap-1.5">
                      <GBCoin className="w-5 h-5 object-contain inline-block" />
                      <span>GB Coins Discount</span>
                    </span>
                    <span>-₹{activeRedeemedCoins}</span>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-slate-100 pt-3">
                <span className="text-[13px] font-bold text-slate-900">
                  To Pay
                </span>
                <span className="font-heading font-black text-xl text-slate-950">
                  ₹{grandTotal}
                </span>
              </div>
            </div>
          </div>

          {/* SECTION 3: Payment Method (iOS Inset Selector - Clean & Premium) */}
          <div ref={paymentSectionRef} className="space-y-1.5 scroll-mt-24" id="checkout-payment-selection-section">
            <div className="flex items-center justify-between px-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1">
                <span>Payment Method</span>
                <span className="text-red-500 font-bold">*</span>
              </span>
              {!paymentMethod ? (
                <span className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-full border transition-all ${
                  paymentErrorGlow 
                    ? 'text-red-700 bg-red-50 border-red-300' 
                    : 'text-amber-700 bg-amber-50 border-amber-200'
                }`}>
                  Select 1 option
                </span>
              ) : (
                <span className="text-[10.5px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 flex items-center gap-1">
                  <CheckIcon className="w-2.5 h-2.5 stroke-[3]" /> Selected
                </span>
              )}
            </div>

            {/* Inset Grouped Payment Options */}
            <div className="bg-white rounded-[20px] shadow-[0_1px_3px_rgba(0,0,0,0.03)] border border-black/[0.05] overflow-hidden divide-y divide-slate-100">
              {/* Option 1: Pay on Delivery */}
              <div
                onClick={() => {
                  triggerHaptic('selection');
                  setPaymentMethod('cod');
                  setPaymentErrorGlow(false);
                  setUpiUnavailableNotice(false);
                  if (errors.paymentMethod) setErrors((prev) => ({ ...prev, paymentMethod: '' }));
                }}
                className={`p-3.5 flex items-center justify-between cursor-pointer transition-colors select-none ${
                  paymentMethod === 'cod'
                    ? 'bg-slate-50/80'
                    : 'hover:bg-slate-50/50'
                }`}
                id="payment-method-cod-btn"
              >
                <div className="flex items-center gap-3">
                  {/* Clean Tinted Icon Wrapper - Never Solid Black */}
                  <div
                    className={`w-10 h-10 rounded-[14px] flex items-center justify-center transition-all ${
                      paymentMethod === 'cod'
                        ? 'bg-emerald-50 text-emerald-600 border border-emerald-200/90 shadow-2xs'
                        : 'bg-slate-100/80 text-slate-600 border border-slate-200/50'
                    }`}
                  >
                    <BanknoteIcon className="w-5 h-5 stroke-[1.8]" />
                  </div>
                  <div>
                    <span className="text-[14px] font-bold text-slate-900 block leading-tight">
                      Pay on Delivery
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2.5">
                  <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200/80">
                    CASH / UPI
                  </span>
                  {/* iOS Radio */}
                  <div
                    className={`w-5 h-5 rounded-full border flex items-center justify-center transition-all ${
                      paymentMethod === 'cod'
                        ? 'border-emerald-600 bg-emerald-600 text-white shadow-2xs'
                        : 'border-slate-300 bg-white'
                    }`}
                  >
                    {paymentMethod === 'cod' && <CheckIcon className="w-3 h-3 stroke-[3]" />}
                  </div>
                </div>
              </div>

              {/* Option 2: Pay Online / UPI */}
              <div
                onClick={handleSelectUpiOption}
                className={`p-3.5 space-y-3 cursor-pointer transition-colors select-none ${
                  paymentMethod === 'upi'
                    ? 'bg-blue-50/30'
                    : 'hover:bg-slate-50/50'
                }`}
                id="payment-method-upi-btn"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    {/* Clean Tinted Icon Wrapper - Never Solid Black */}
                    <div
                      className={`w-10 h-10 rounded-[14px] flex items-center justify-center transition-all ${
                        !isOnlinePaymentEnabled
                          ? 'bg-slate-100 text-slate-400 border border-slate-200/60'
                          : paymentMethod === 'upi'
                          ? 'bg-blue-50 text-blue-600 border border-blue-200/90 shadow-2xs'
                          : 'bg-slate-100/80 text-slate-600 border border-slate-200/50'
                      }`}
                    >
                      <SmartphoneIcon className="w-5 h-5 stroke-[1.8]" />
                    </div>
                    <div>
                      <span className={`text-[14px] font-bold block leading-tight ${!isOnlinePaymentEnabled ? 'text-slate-500' : 'text-slate-900'}`}>
                        Pay Online / UPI
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5">
                    {!isOnlinePaymentEnabled ? (
                      <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-200 flex items-center gap-1">
                        <Ban className="w-2.5 h-2.5" /> Unavailable
                      </span>
                    ) : (
                      <>
                        <span className="text-[10px] font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-200 flex items-center gap-1">
                          <Zap className="w-2.5 h-2.5 text-blue-600 fill-blue-600" /> Instant
                        </span>
                        {/* iOS Radio */}
                        <div
                          className={`w-5 h-5 rounded-full border flex items-center justify-center transition-all ${
                            paymentMethod === 'upi'
                              ? 'border-blue-600 bg-blue-600 text-white shadow-2xs'
                              : 'border-slate-300 bg-white'
                          }`}
                        >
                          {paymentMethod === 'upi' && <CheckIcon className="w-3 h-3 stroke-[3]" />}
                        </div>
                      </>
                    )}
                  </div>
                </div>

                {/* Inline Notice when Online Payment is Toggled OFF and clicked */}
                {!isOnlinePaymentEnabled && upiUnavailableNotice && (
                  <div className="p-2.5 bg-amber-50 rounded-[12px] border border-amber-200 text-amber-900 text-[11px] font-medium flex items-center gap-1.5 animate-in fade-in duration-150">
                    <AlertCircleIcon className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                    <span>Currently unavailable. Please choose <strong>Pay on Delivery</strong>.</span>
                  </div>
                )}

                {/* UPI Interactive Box when selected */}
                {isOnlinePaymentEnabled && paymentMethod === 'upi' && (
                  <div className="pt-2 border-t border-blue-100 space-y-2.5 animate-in fade-in duration-150">
                    {/* Copy UPI VPA chip */}
                    <div className="flex items-center justify-between text-[11.5px] bg-white p-2.5 rounded-[12px] border border-blue-200/80 shadow-2xs">
                      <div className="flex items-center gap-1.5 truncate">
                        <span className="text-slate-400 text-[11px]">UPI VPA:</span>
                        <span className="font-mono font-bold text-slate-900 text-[11.5px] truncate">{upiId}</span>
                      </div>
                      <button
                        type="button"
                        onClick={handleCopyUpiId}
                        className="shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-[8px] bg-slate-100 hover:bg-slate-200 text-[10.5px] font-bold text-slate-700 transition-colors cursor-pointer"
                      >
                        {copiedUpi ? (
                          <>
                            <CheckIcon className="w-3 h-3 text-emerald-600 stroke-[3]" />
                            <span className="text-emerald-700">Copied</span>
                          </>
                        ) : (
                          <>
                            <CopyIcon className="w-3 h-3" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>

                    {/* Pay with App & Toggle QR Controls */}
                    <div className="flex items-center gap-2">
                      <a
                        href={activeUpiDeeplink}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => {
                          e.stopPropagation();
                          triggerHaptic('medium');
                        }}
                        className="flex-1 py-2.5 px-3 bg-blue-600 hover:bg-blue-700 text-white text-[12.5px] font-bold rounded-[12px] flex items-center justify-center gap-1.5 shadow-2xs active:scale-[0.98] transition-all cursor-pointer"
                      >
                        <ExternalLinkIcon className="w-3.5 h-3.5" />
                        <span>Pay ₹{grandTotal} with UPI App</span>
                      </a>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          triggerHaptic('light');
                          setShowUpiQr(!showUpiQr);
                        }}
                        className="py-2.5 px-3 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-[12px] font-bold rounded-[12px] flex items-center gap-1 transition-all cursor-pointer shrink-0"
                      >
                        <QrCodeIcon className="w-3.5 h-3.5 text-slate-600" />
                        <span>{showUpiQr ? 'Hide QR' : 'Show QR'}</span>
                        {showUpiQr ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                      </button>
                    </div>

                    {/* Expandable Clean QR Code Card */}
                    {showUpiQr && (
                      <div className="p-4 bg-white rounded-[16px] border border-slate-200 flex flex-col items-center justify-center space-y-2 text-center animate-in fade-in duration-150">
                        <QRCodeSVG
                          value={activeUpiDeeplink}
                          size={130}
                          level="M"
                          includeMargin={true}
                        />
                        <p className="text-[10.5px] text-slate-500 font-medium">
                          Scan with Google Pay, PhonePe, Paytm or BHIM
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </form>

        {/* Floating Capsule iOS Action Bar */}
        <div className="absolute inset-x-0 bottom-0 pointer-events-none p-4 z-30 flex justify-center pb-[max(env(safe-area-inset-bottom,0.85rem),1.25rem)] bg-gradient-to-t from-[#F2F2F7] via-[#F2F2F7]/90 to-transparent pt-6">
          <button
            type="button"
            onClick={executeOrderPlacement}
            disabled={isSubmitting}
            onPointerDown={() => {
              if (!isSubmitting) triggerHaptic('heavy');
            }}
            className={`pointer-events-auto w-full max-w-[420px] h-[54px] sm:h-[58px] px-5 active:scale-[0.98] rounded-full border transition-all duration-150 cursor-pointer select-none disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-between shadow-[0_12px_28px_rgba(15,23,42,0.22)] ${
              isWhatsAppFallbackActive
                ? 'bg-[#25D366] hover:bg-[#20ba59] text-white border-[#1eb855]'
                : paymentMethod
                ? 'bg-slate-950 hover:bg-slate-900 text-white border-slate-900'
                : 'bg-white hover:bg-slate-50 text-slate-900 border-slate-200/90 shadow-[0_6px_20px_rgba(0,0,0,0.08)]'
            }`}
            id="checkout-confirm-btn"
          >
            {isSubmitting ? (
              <div className="flex items-center justify-center w-full gap-2.5 py-0.5">
                <Loader2Icon className={`w-5 h-5 animate-spin ${paymentMethod || isWhatsAppFallbackActive ? 'text-white' : 'text-slate-800'}`} />
                <span className={`text-[14px] sm:text-[15px] font-bold tracking-tight ${paymentMethod || isWhatsAppFallbackActive ? 'text-white' : 'text-slate-950'}`}>Placing order...</span>
              </div>
            ) : (
              <>
                <div className={`flex items-center gap-2.5 font-heading font-bold text-[14.5px] sm:text-[15.5px] ${paymentMethod || isWhatsAppFallbackActive ? 'text-white' : 'text-slate-950'}`}>
                  <span className={`w-6.5 h-6.5 rounded-full flex items-center justify-center shrink-0 ${
                    isWhatsAppFallbackActive
                      ? 'bg-white/20 text-white border border-white/30'
                      : paymentMethod 
                      ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-400/40' 
                      : 'bg-slate-900/5 border border-slate-900/10 text-slate-800'
                  }`}>
                    {isWhatsAppFallbackActive ? (
                      <MessageSquareIcon className="w-3.5 h-3.5 fill-white stroke-none" />
                    ) : (
                      <CheckIcon className="w-3.5 h-3.5 stroke-[3]" />
                    )}
                  </span>
                  <span className="tracking-tight">
                    {isWhatsAppFallbackActive ? 'Checkout via WhatsApp' : 'Place Order'}
                  </span>
                </div>
                <div className={`flex items-baseline gap-0.5 font-heading font-black text-[18px] sm:text-[20px] tracking-tight ${paymentMethod || isWhatsAppFallbackActive ? 'text-white' : 'text-slate-950'}`}>
                  <span className={`text-xs font-semibold select-none mr-0.5 ${isWhatsAppFallbackActive ? 'text-white/85' : paymentMethod ? 'text-slate-400' : 'text-slate-500'}`}>₹</span>
                  <span>{grandTotal}</span>
                </div>
              </>
            )}
          </button>
        </div>
      </div>
      {/* Quota Exhausted Modal with WhatsApp Checkout Fallback */}
      {quotaModalOpen && pendingWhatsAppData && (
        <QuotaExhaustedModal
          isOpen={quotaModalOpen}
          onClose={() => setQuotaModalOpen(false)}
          orderDetails={pendingWhatsAppData}
          storePhone={sanitizeStorePhone(settings?.contactPhone)}
          storeAddress={settings?.address || 'Main Market Road, Gidhaur'}
        />
      )}
    </div>
  );
};
