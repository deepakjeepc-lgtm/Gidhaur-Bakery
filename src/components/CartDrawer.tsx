import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  ArrowLeft,
  X,
  Plus,
  Minus,
  ShoppingBag,
  Trash2,
  CheckCircle2,
  ArrowRight,
  UtensilsCrossed,
  ShieldCheck,
  Clock
} from 'lucide-react';
import { useCart, useCartOpen } from '../context/CartContext';
import { useLocation } from '../context/LocationContext';
import { auth } from '../firebase/config';
import { CartItem } from '../types';
import { triggerHaptic } from '../utils/haptics';
import { lockBodyScroll, unlockBodyScroll } from '../utils/scrollLock';
import {
  getRewardRules,
  calculateProductCoins,
  calculateUsableCoinsForCart,
  CustomerProfileData,
  getCachedCustomerProfile,
  fetchCustomerProfile
} from './customerUserHelper';
import { GBCoin } from './GBCoin';
import { QuotaExhaustedModal } from './QuotaExhaustedModal';
import { isQuotaExhausted } from '../services/quotaService';
import { refreshRestaurantSettingsLive, sanitizeStorePhone } from '../services/staffService';
import { WhatsAppOrderDetails } from '../utils/whatsappOrder';

interface CartDrawerProps {
  onProceedToCheckout?: () => void;
  onCheckout?: () => void;
}

interface CartItemRowProps {
  item: CartItem;
  onIncrease: (item: CartItem) => void;
  onDecrease: (item: CartItem) => void;
  onRequestRemove: (item: CartItem) => void;
}

const CartItemRow: React.FC<CartItemRowProps> = React.memo(({
  item,
  onIncrease,
  onDecrease,
  onRequestRemove,
}) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const leftRevealRef = useRef<HTMLDivElement>(null);
  const rightRevealRef = useRef<HTMLDivElement>(null);

  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const currentXRef = useRef(0);
  const isHorizontalRef = useRef<boolean | null>(null);

  const baseUnitPrice = item.selectedVariant ? item.selectedVariant.price : item.product.price;
  const extrasUnitPrice = item.selectedExtras && item.selectedExtras.length > 0
    ? item.selectedExtras.reduce((sum, ex) => sum + (Number(ex.price) || 0), 0)
    : 0;
  const unitPrice = baseUnitPrice + extrasUnitPrice;
  const itemTotal = unitPrice * item.quantity;
  const isContain = item.selectedVariant?.imageFit === 'contain' || item.product.imageFit === 'contain';

  const handleTouchStart = (e: React.TouchEvent) => {
    startXRef.current = e.touches[0].clientX;
    startYRef.current = e.touches[0].clientY;
    currentXRef.current = 0;
    isHorizontalRef.current = null;

    if (cardRef.current) {
      cardRef.current.style.transition = 'none';
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (isHorizontalRef.current === false) return;

    const deltaX = e.touches[0].clientX - startXRef.current;
    const deltaY = e.touches[0].clientY - startYRef.current;

    if (isHorizontalRef.current === null) {
      if (Math.abs(deltaX) > 6 || Math.abs(deltaY) > 6) {
        isHorizontalRef.current = Math.abs(deltaX) > Math.abs(deltaY);
        if (isHorizontalRef.current && cardRef.current) {
          cardRef.current.style.willChange = 'transform';
        }
      }
      if (!isHorizontalRef.current) return;
    }

    if (isHorizontalRef.current && cardRef.current) {
      // Smooth resistance clamping up to -125px (left) and +115px (right) for full visibility
      const clamped = Math.max(-125, Math.min(115, deltaX * 0.95));
      currentXRef.current = clamped;
      cardRef.current.style.transform = `translate3d(${clamped}px, 0, 0)`;

      // Direct opacity toggle on reveal badges with zero React re-render lag
      if (leftRevealRef.current) {
        leftRevealRef.current.style.opacity = clamped > 15 ? '1' : '0';
        leftRevealRef.current.style.transform = `scale(${clamped > 15 ? 1 : 0.85})`;
      }
      if (rightRevealRef.current) {
        rightRevealRef.current.style.opacity = clamped < -15 ? '1' : '0';
        rightRevealRef.current.style.transform = `scale(${clamped < -15 ? 1 : 0.85})`;
      }
    }
  };

  const handleTouchEnd = () => {
    if (cardRef.current) {
      cardRef.current.style.transition = 'transform 260ms cubic-bezier(0.16, 1, 0.3, 1)';
      cardRef.current.style.transform = 'translate3d(0, 0, 0)';
      cardRef.current.style.willChange = 'auto';
    }

    if (leftRevealRef.current) {
      leftRevealRef.current.style.opacity = '0';
    }
    if (rightRevealRef.current) {
      rightRevealRef.current.style.opacity = '0';
    }

    if (isHorizontalRef.current) {
      const finalX = currentXRef.current;
      if (finalX < -38) {
        // Swiped Left: Decrease by 1 or request removal
        if (item.quantity > 1) {
          triggerHaptic('medium');
          onDecrease(item);
        } else {
          triggerHaptic('warning');
          onRequestRemove(item);
        }
      } else if (finalX > 38) {
        // Swiped Right: Increase by 1
        triggerHaptic('medium');
        onIncrease(item);
      }
    }

    currentXRef.current = 0;
    isHorizontalRef.current = null;
  };

  return (
    <div className="relative overflow-hidden bg-slate-50 select-none">
      {/* Background slide indicators - Inset by px-4/px-5 to prevent clipping at rounded corners */}
      <div className="absolute inset-0 flex items-center justify-between px-4 sm:px-5 pointer-events-none z-0">
        {/* Right slide reveal (Increase) */}
        <div
          ref={leftRevealRef}
          style={{ opacity: 0, transition: 'opacity 150ms ease, transform 150ms ease' }}
          className="flex items-center gap-1 bg-emerald-600 text-white px-2.5 py-1 rounded-full text-[11px] font-heading font-black shadow-sm"
        >
          <Plus className="w-3.5 h-3.5 stroke-[3]" />
          <span>Add 1</span>
        </div>

        {/* Left slide reveal (Decrease / Remove) */}
        <div
          ref={rightRevealRef}
          style={{ opacity: 0, transition: 'opacity 150ms ease, transform 150ms ease' }}
          className={`flex items-center gap-1 ${
            item.quantity === 1 ? 'bg-rose-600' : 'bg-amber-600'
          } text-white px-2.5 py-1 rounded-full text-[11px] font-heading font-black shadow-sm`}
        >
          {item.quantity === 1 ? (
            <>
              <Trash2 className="w-3.5 h-3.5" />
              <span>Remove</span>
            </>
          ) : (
            <>
              <Minus className="w-3.5 h-3.5 stroke-[3]" />
              <span>Minus 1</span>
            </>
          )}
        </div>
      </div>

      {/* Foreground Swipeable Card */}
      <div
        ref={cardRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        className="relative z-10 bg-white p-3 sm:p-3.5 flex items-center gap-3 sm:gap-3.5"
      >
        {/* Dish Thumbnail: Blends 100% with white background (NO border, NO shadow) */}
        <div className="w-20 sm:w-22 aspect-[4/3] rounded-xl bg-transparent overflow-hidden shrink-0 relative">
          <img
            src={item.selectedVariant?.imageUrl || item.product.imageUrl}
            alt={item.product.name}
            className={`w-full h-full ${isContain ? 'object-contain p-0.5' : 'object-cover'}`}
            loading="lazy"
            onError={(e) => {
              (e.target as HTMLElement).style.display = 'none';
            }}
          />
        </div>

        {/* Content Area: Strictly Single Line Title + Variant Tag on Top-Right */}
        <div className="flex-1 min-w-0 flex flex-col justify-center space-y-1">
          {/* Top Row: Title (Strictly Single Line Truncate) + Variant Badge (Top-Right) */}
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-heading font-extrabold text-sm sm:text-base text-slate-950 tracking-tight leading-snug truncate min-w-0 flex-1 pr-1">
              {item.product.name}
            </h3>

            {/* Variant Label: Fixed at Top-Right */}
            {item.selectedVariant ? (
              <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md border border-slate-200/80 shrink-0 leading-none">
                {item.selectedVariant.name}
              </span>
            ) : null}
          </div>

          {/* Extras tags if any */}
          {item.selectedExtras && item.selectedExtras.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              {item.selectedExtras.map((extra) => (
                <span
                  key={extra.id}
                  className="text-[9.5px] font-bold text-amber-900 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200/80 leading-none flex items-center gap-0.5"
                >
                  <span>+{extra.name}</span>
                  <span className="text-amber-700 font-extrabold">(₹{extra.price})</span>
                </span>
              ))}
            </div>
          )}

          {/* Bottom Row: Total Item Price on Left, Stepper Quantity on Right */}
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex items-baseline gap-1">
              <span className="text-xs font-semibold text-slate-400 select-none">₹</span>
              <span className="font-heading font-black text-base sm:text-lg text-slate-950">
                {itemTotal}
              </span>
              {item.quantity > 1 && (
                <span className="text-[10px] text-slate-400 font-medium ml-1">
                  (₹{unitPrice} ea)
                </span>
              )}
            </div>

            {/* Stepper Quantity Capsule: Equal margin all around (p-1) */}
            <div className="flex items-center gap-1.5 bg-slate-100/90 p-1 rounded-full border border-slate-200/70 shadow-2xs">
              <button
                type="button"
                onClick={() => {
                  if (item.quantity > 1) {
                    triggerHaptic('light');
                    onDecrease(item);
                  } else {
                    triggerHaptic('warning');
                    onRequestRemove(item);
                  }
                }}
                className="w-5.5 h-5.5 rounded-full bg-white text-slate-800 hover:bg-slate-200 active:scale-90 flex items-center justify-center transition-all shadow-2xs cursor-pointer"
                aria-label="Decrease quantity"
              >
                <Minus className="w-2.5 h-2.5 stroke-[2.5]" />
              </button>
              <span className="font-heading font-black text-xs min-w-[14px] text-center text-slate-950 select-none px-0.5">
                {item.quantity}
              </span>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  onIncrease(item);
                }}
                className="w-5.5 h-5.5 rounded-full bg-slate-950 text-white hover:bg-slate-800 active:scale-90 flex items-center justify-center transition-all shadow-2xs cursor-pointer"
                aria-label="Increase quantity"
              >
                <Plus className="w-2.5 h-2.5 stroke-[2.5]" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});

export const CartDrawer: React.FC<CartDrawerProps> = ({ onProceedToCheckout, onCheckout }) => {
  const { isCartOpen, setIsCartOpen } = useCartOpen();
  const {
    items,
    removeFromCart,
    updateQuantity,
    totalAmount,
    totalItems,
    clearCart,
  } = useCart();
  const { settings } = useLocation();
  const freeDeliveryKm = settings?.freeDeliveryRadiusKm ?? 5;

  const [itemPendingRemoval, setItemPendingRemoval] = useState<CartItem | null>(null);
  const [quotaModalOpen, setQuotaModalOpen] = useState(false);
  const [pendingWhatsAppData, setPendingWhatsAppData] = useState<WhatsAppOrderDetails | null>(null);

  // Loyalty & Reward Coins State (Apple Wallet Experience matching Order Confirmation)
  const [loggedInProfile, setLoggedInProfile] = useState<CustomerProfileData | null>(() =>
    auth.currentUser ? getCachedCustomerProfile() : null
  );

  useEffect(() => {
    if (!isCartOpen) {
      setQuotaModalOpen(false);
      return;
    }
    refreshRestaurantSettingsLive().catch(() => {});
    const currentUser = auth.currentUser;
    if (currentUser) {
      const cachedProf = getCachedCustomerProfile();
      if (cachedProf && cachedProf.uid === currentUser.uid) {
        setLoggedInProfile((prev) =>
          prev?.uid === cachedProf.uid && prev?.rewardPoints === cachedProf.rewardPoints ? prev : cachedProf
        );
      } else {
        fetchCustomerProfile(currentUser.uid)
          .then((prof) => {
            if (prof) setLoggedInProfile(prof);
          })
          .catch(() => {});
      }
    } else {
      setLoggedInProfile((prev) => (prev === null ? null : null));
    }
  }, [isCartOpen]);

  const rewardRules = useMemo(
    () => (settings?.rewardRules ? { ...getRewardRules(), ...settings.rewardRules } : getRewardRules()),
    [settings?.rewardRules]
  );
  const earnedCoinsEstimate = useMemo(
    () => (isCartOpen ? calculateProductCoins(totalAmount, rewardRules) : 0),
    [isCartOpen, totalAmount, rewardRules]
  );
  const coinCalc = useMemo(
    () => calculateUsableCoinsForCart(totalAmount, loggedInProfile, rewardRules),
    [totalAmount, loggedInProfile, rewardRules]
  );

  // Prevent background home screen from scrolling while cart is open
  useEffect(() => {
    if (!isCartOpen) return;
    lockBodyScroll();

    return () => {
      unlockBodyScroll();
    };
  }, [isCartOpen]);

  // Handle escape key on desktop
  useEffect(() => {
    if (!isCartOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (quotaModalOpen) {
          setQuotaModalOpen(false);
        } else if (itemPendingRemoval) {
          setItemPendingRemoval(null);
        } else {
          handleClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isCartOpen, itemPendingRemoval, quotaModalOpen]);

  const handleClose = useCallback(() => {
    triggerHaptic('light');
    // Pure instant React state close - 0ms lag, zero window.history manipulation, completely immune to iOS Safari PWA URL bar reveal
    setIsCartOpen(false);
  }, [setIsCartOpen]);

  // Swipe-to-close handlers:
  // - Edge swipe from left screen boundary (classic iOS swipe back)
  // - Header swipe right or swipe down
  const edgeSwipeRef = useRef<{ startX: number; startY: number; isEdge: boolean } | null>(null);

  const handleViewTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1) {
      const touch = e.touches[0];
      edgeSwipeRef.current = {
        startX: touch.clientX,
        startY: touch.clientY,
        isEdge: touch.clientX <= 44,
      };
    }
  };

  const handleViewTouchEnd = (e: React.TouchEvent) => {
    if (!edgeSwipeRef.current) return;
    const touch = e.changedTouches[0];
    if (touch && edgeSwipeRef.current.isEdge) {
      const deltaX = touch.clientX - edgeSwipeRef.current.startX;
      const deltaY = touch.clientY - edgeSwipeRef.current.startY;
      if (deltaX > 48 && Math.abs(deltaX) > Math.abs(deltaY) * 1.2) {
        handleClose();
      }
    }
    edgeSwipeRef.current = null;
  };

  const headerSwipeRef = useRef<{ startX: number; startY: number } | null>(null);

  const handleHeaderTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1) {
      headerSwipeRef.current = {
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
      };
    }
  };

  const handleHeaderTouchEnd = (e: React.TouchEvent) => {
    if (!headerSwipeRef.current) return;
    const touch = e.changedTouches[0];
    if (touch) {
      const deltaX = touch.clientX - headerSwipeRef.current.startX;
      const deltaY = touch.clientY - headerSwipeRef.current.startY;
      if (
        (deltaX > 45 && Math.abs(deltaX) > Math.abs(deltaY) * 1.2) ||
        (deltaY > 50 && Math.abs(deltaY) > Math.abs(deltaX) * 1.2)
      ) {
        handleClose();
      }
    }
    headerSwipeRef.current = null;
  };

  const buildCartWhatsAppOrderDetails = useCallback((): WhatsAppOrderDetails => {
    let customerName = '';
    let phone = '';
    let address = '';

    if (loggedInProfile) {
      const defAddr = Array.isArray(loggedInProfile.savedAddresses)
        ? loggedInProfile.savedAddresses.find((a: any) => a.isDefault) || loggedInProfile.savedAddresses[0]
        : null;
      if (defAddr) {
        customerName = defAddr.customerName || '';
        phone = (defAddr.phone || '').replace(/\D/g, '').slice(-10);
        address = defAddr.address || '';
      } else {
        customerName = loggedInProfile.NAME || '';
        phone = (loggedInProfile.PHONE || '').replace(/\D/g, '').slice(-10);
        address = loggedInProfile['NEWEST ADDRESS'] || '';
      }
    }

    if (!customerName || !phone || !address) {
      try {
        const savedProfileStr = localStorage.getItem('swadeep_customer_profile');
        if (savedProfileStr) {
          const profile = JSON.parse(savedProfileStr);
          if (!customerName && profile.customerName) customerName = String(profile.customerName);
          if (!phone && profile.phone) phone = String(profile.phone).replace(/\D/g, '').slice(-10);
          if (!address && profile.address) address = String(profile.address);
        }
      } catch {}
    }

    const mappedItems = items.map((cartItem) => {
      const basePrice = cartItem.selectedVariant ? cartItem.selectedVariant.price : cartItem.product.price;
      const extrasTotal =
        cartItem.selectedExtras && cartItem.selectedExtras.length > 0
          ? cartItem.selectedExtras.reduce((sum, e) => sum + (Number(e.price) || 0), 0)
          : 0;
      const unitPrice = basePrice + extrasTotal;

      return {
        name: cartItem.product.name,
        selectedSize: cartItem.selectedVariant?.name,
        selectedExtras:
          cartItem.selectedExtras && cartItem.selectedExtras.length > 0
            ? cartItem.selectedExtras
            : undefined,
        quantity: cartItem.quantity,
        price: unitPrice,
      };
    });

    return {
      restaurantName: settings?.restaurantName || 'Gidhaur Bakery',
      customerName: customerName.trim(),
      phone: phone.trim(),
      address: address.trim(),
      items: mappedItems,
      subtotal: totalAmount,
      totalAmount,
      paymentMethod: 'cod',
    };
  }, [items, loggedInProfile, settings?.restaurantName, totalAmount]);

  const proceedToStandardCheckout = useCallback(() => {
    if (onProceedToCheckout) {
      onProceedToCheckout();
    } else if (onCheckout) {
      onCheckout();
    }
  }, [onProceedToCheckout, onCheckout]);

  const handleCheckoutClick = useCallback(() => {
    triggerHaptic('medium');
    const fallbackActive = Boolean(settings?.whatsappFallbackEnabled) || isQuotaExhausted();
    if (fallbackActive && items.length > 0) {
      setPendingWhatsAppData(buildCartWhatsAppOrderDetails());
      setQuotaModalOpen(true);
      return;
    }
    proceedToStandardCheckout();
  }, [
    settings?.whatsappFallbackEnabled,
    items.length,
    buildCartWhatsAppOrderDetails,
    proceedToStandardCheckout,
  ]);

  const handleIncrease = useCallback(
    (item: CartItem) => {
      updateQuantity(item.id, item.quantity + 1);
    },
    [updateQuantity]
  );

  const handleDecrease = useCallback(
    (item: CartItem) => {
      updateQuantity(item.id, item.quantity - 1);
    },
    [updateQuantity]
  );

  const handleRequestRemove = useCallback((item: CartItem) => {
    setItemPendingRemoval(item);
  }, []);

  if (!isCartOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#FFFFFF] flex flex-col overflow-hidden select-none touch-manipulation"
      id="cart-fullscreen-view"
      onTouchStart={handleViewTouchStart}
      onTouchEnd={handleViewTouchEnd}
    >
      {/* Full Screen Dedicated View on Mobile & Desktop - Zero popup lag, Zero backdrop stutter */}
      <div
        className="relative bg-[#FFFFFF] w-full h-full max-w-2xl mx-auto flex flex-col overflow-hidden sm:border-x sm:border-slate-200/80 sm:shadow-sm"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Scrollable Content with Profile-Style Unified Top Card */}
        <div className="modal-scroll-container flex-1 overflow-y-auto px-3.5 pt-[max(env(safe-area-inset-top,0.75rem),0.75rem)] sm:px-6 space-y-4 select-text pb-32 sm:pb-36">
          {/* Unified Top Card (Matching Profile View Outer Card Design Language — No Banner, No Avatar) */}
          <div
            onTouchStart={handleHeaderTouchStart}
            onTouchEnd={handleHeaderTouchEnd}
            className="bg-[#FFFFFF] rounded-[28px] p-3.5 sm:p-4 shadow-[0_8px_30px_rgba(0,0,0,0.04)] border border-[#E5E7EB]/80 space-y-3"
          >
            {/* Top Bar Inside Card: Left = Back Button, Center = My Order, Right = Delete SVG Icon */}
            <div className="grid grid-cols-3 items-center pt-0.5 pb-1">
              <div className="flex items-center justify-start">
                <button
                  type="button"
                  onClick={handleClose}
                  className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#111827] font-bold text-[12px] px-3.5 py-1.5 rounded-full flex items-center gap-1 active:scale-95 transition-all cursor-pointer shrink-0"
                  aria-label="Back to Menu"
                  id="cart-back-btn"
                >
                  <span>← Back</span>
                </button>
              </div>

              <div className="flex items-center justify-center">
                <h2 className="font-bold text-[17px] sm:text-[18px] text-[#111827] tracking-[-0.02em] truncate text-center">
                  My Order
                </h2>
              </div>

              <div className="flex items-center justify-end gap-1.5">
                {items.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      clearCart();
                    }}
                    className="w-8 h-8 rounded-full bg-[#F2F2F7] hover:bg-red-50 text-[#6B7280] hover:text-red-500 flex items-center justify-center transition-all cursor-pointer active:scale-90 shrink-0"
                    title="Clear all items"
                    aria-label="Clear cart"
                    id="cart-clear-btn"
                  >
                    <Trash2 className="w-4 h-4 stroke-[1.9]" />
                  </button>
                )}
              </div>
            </div>

            {items.length === 0 ? (
              /* Empty State Inside Unified Card */
              <div className="py-14 flex flex-col items-center justify-center text-center space-y-4 text-slate-400">
                <div className="w-20 h-20 rounded-3xl bg-[#F8F9FA] border border-slate-200/80 shadow-2xs flex items-center justify-center text-slate-400">
                  <ShoppingBag className="w-10 h-10 stroke-[1.8]" />
                </div>
                <div>
                  <h3 className="font-heading font-extrabold text-xl text-slate-900 tracking-tight">
                    Your order is empty
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={handleClose}
                  className="mt-1 px-6 py-3 bg-slate-950 hover:bg-slate-800 text-white text-xs font-heading font-extrabold rounded-full shadow-md transition-all active:scale-95 cursor-pointer flex items-center gap-2"
                >
                  <UtensilsCrossed className="w-4 h-4" />
                  <span>Browse Menu</span>
                </button>
              </div>
            ) : (
              <>
                {/* 0–10 km Free Delivery Unlocked Strip Inside Same Card */}
                <div className="px-3.5 py-2.5 rounded-[16px] bg-gradient-to-r from-emerald-50/95 to-teal-50/70 border border-emerald-100/90 flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 text-emerald-800 font-bold">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>0–{freeDeliveryKm} km Free Delivery Unlocked!</span>
                  </span>
                  <span className="text-[10px] font-black text-emerald-800 bg-white px-2.5 py-0.5 rounded-full border border-emerald-200/80 shadow-2xs uppercase tracking-wider shrink-0">
                    FREE
                  </span>
                </div>

                {/* Estimated Delivery Row Inside Same Card */}
                <div className="flex items-center justify-between bg-[#F8F9FA] px-3.5 py-2.5 rounded-[16px] border border-[#E5E7EB]/80">
                  <span className="flex items-center gap-2 text-slate-700 font-semibold text-[12.5px]">
                    <Clock className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Estimated Delivery</span>
                  </span>
                  <span className="font-bold text-slate-900 text-[12.5px] bg-white px-2.5 py-0.5 rounded-full border border-slate-200/80 shadow-2xs">
                    20–30 mins
                  </span>
                </div>

                {/* Products List Inside Same Card */}
                <div className="bg-white rounded-[20px] border border-[#E5E7EB]/90 overflow-hidden divide-y divide-slate-100">
                  {items.map((item) => (
                    <CartItemRow
                      key={item.id}
                      item={item}
                      onIncrease={handleIncrease}
                      onDecrease={handleDecrease}
                      onRequestRemove={handleRequestRemove}
                    />
                  ))}
                </div>
              </>
            )}
          </div>

          {items.length > 0 && (
            <>
              {/* Add More Items Button (Outside Below Top Card as Confirmed) */}
              <button
                type="button"
                onClick={handleClose}
                className="w-full p-3.5 bg-white hover:bg-slate-50/80 active:scale-[0.99] border border-dashed border-slate-300 rounded-[18px] flex items-center justify-between text-xs font-heading font-bold text-slate-800 transition-all shadow-2xs cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <div className="w-6 h-6 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center">
                    <Plus className="w-3.5 h-3.5 stroke-[3]" />
                  </div>
                  <span>Add more delicious items from menu</span>
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400" />
              </button>

              {/* LOYALTY & REWARD COINS (Apple Wallet Card Experience matching Order Confirmation) */}
              {rewardRules.enabled && (
                <div className="rounded-[20px] bg-gradient-to-br from-amber-500/[0.08] via-amber-500/[0.03] to-white border border-amber-500/20 p-4 shadow-[0_1px_3px_rgba(0,0,0,0.02)] space-y-2.5">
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

                  {loggedInProfile ? (
                    coinCalc.spendableCoins > 0 ? (
                      coinCalc.canRedeem && coinCalc.usableCoins > 0 ? (
                        <div className="text-[11.5px] text-emerald-700 font-semibold flex items-center gap-1.5 pt-0.5">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Eligible for ₹{coinCalc.usableCoins} discount at checkout</span>
                        </div>
                      ) : coinCalc.amountNeededForMinOrder > 0 ? (
                        <div className="text-[11.5px] font-medium text-amber-900 pt-0.5 flex items-center gap-1 flex-wrap">
                          <span>Add <strong>₹{coinCalc.amountNeededForMinOrder}</strong> more to unlock your</span>
                          <span className="inline-flex items-center gap-1 font-bold">
                            <GBCoin className="w-4 h-4 object-contain" />
                            <span>{coinCalc.spendableCoins} GB Coins!</span>
                          </span>
                        </div>
                      ) : null
                    ) : null
                  ) : (
                    <div className="text-[11.5px] text-slate-600 leading-snug">
                      Earn coins automatically on delivery with Gidhaur Bakery. Sign in anytime to redeem on your next orders.
                    </div>
                  )}
                </div>
              )}

              {/* SECTION: Bill Summary (iOS Receipt Card) */}
              <div className="space-y-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 px-2">
                  Bill Summary
                </span>

                <div className="bg-white rounded-[20px] p-4 border border-black/[0.05] shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-2.5">
                  <div className="space-y-2 text-[13px] text-slate-600">
                    <div className="flex justify-between items-center">
                      <span className="font-normal text-slate-600">
                        Items Subtotal ({totalItems} {totalItems === 1 ? 'item' : 'items'})
                      </span>
                      <span className="font-medium text-slate-900">₹{totalAmount}</span>
                    </div>

                    <div className="flex justify-between items-center">
                      <span className="font-normal text-slate-600 flex items-center gap-1">
                        Delivery Fee <span className="text-[11px] text-slate-400">(0–{freeDeliveryKm} km)</span>
                      </span>
                      <span className="text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded-full text-[10.5px] border border-emerald-200/70">
                        FREE
                      </span>
                    </div>

                    <div className="flex justify-between items-center">
                      <span className="font-normal text-slate-600">Taxes & Restaurant Packaging</span>
                      <span className="font-medium text-slate-500">Included</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-slate-100 pt-3">
                    <div>
                      <span className="text-[13px] font-bold text-slate-900 block leading-tight">
                        To Pay
                      </span>
                      <span className="text-[10px] text-slate-400 font-medium">
                        Inclusive of all taxes
                      </span>
                    </div>
                    <span className="font-heading font-black text-2xl text-slate-950">
                      ₹{totalAmount}
                    </span>
                  </div>
                </div>
              </div>

              {/* Safety & Guarantee Badge */}
              <div className="flex items-center justify-center gap-2 text-[11px] text-slate-500 font-medium pb-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>100% Safe & Contactless Delivery Guaranteed</span>
              </div>
            </>
          )}
        </div>

        {/* Floating Action Footer: Unified Crisp Capsule Checkout Button */}
        {items.length > 0 && (
          <div className="absolute bottom-0 left-0 right-0 z-30 pointer-events-none p-2.5 sm:p-3.5 pb-[max(env(safe-area-inset-bottom,0.75rem),1.15rem)] flex items-center justify-center">
            <button
              type="button"
              onClick={handleCheckoutClick}
              className="pointer-events-auto max-w-xl w-full h-16 px-6 sm:px-8 bg-white hover:bg-slate-50 active:scale-[0.98] rounded-full border border-slate-200/90 shadow-[0_10px_28px_rgba(15,23,42,0.1)] flex items-center justify-between transition-transform cursor-pointer group select-none"
              id="checkout-proceed-btn"
            >
              {/* Left: Just the amount */}
              <div className="flex items-baseline gap-1 font-heading font-black text-xl text-slate-950 tracking-tight">
                <span className="text-sm font-bold text-slate-600 select-none">₹</span>
                <span>{totalAmount}</span>
              </div>

              {/* Right: SVG + Checkout Now + Arrow */}
              <div className="flex items-center gap-2.5 font-heading font-black text-sm sm:text-base text-slate-950">
                <ShoppingBag className="w-5 h-5 stroke-[2.4] text-slate-950 group-hover:scale-105 transition-transform" />
                <span>Checkout Now</span>
                <ArrowRight className="w-4.5 h-4.5 stroke-[2.5] text-slate-950 group-hover:translate-x-0.5 transition-transform" />
              </div>
            </button>
          </div>
        )}
      </div>

      {/* Remove Item Confirmation Modal */}
      {itemPendingRemoval && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div
            className="bg-white rounded-3xl p-5 max-w-xs w-full shadow-2xl border border-slate-200/90 text-center space-y-4 animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto border border-rose-100 shadow-2xs">
              <Trash2 className="w-6 h-6 stroke-[2.2]" />
            </div>
            <div>
              <h4 className="font-heading font-black text-base text-slate-950">
                Remove dish?
              </h4>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Remove <span className="font-bold text-slate-800">"{itemPendingRemoval.product.name}"</span> from your order?
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setItemPendingRemoval(null);
                }}
                className="w-full py-2.5 px-4 rounded-full border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-100 active:scale-95 transition-all cursor-pointer shadow-2xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('medium');
                  removeFromCart(itemPendingRemoval.id);
                  setItemPendingRemoval(null);
                }}
                className="w-full py-2.5 px-4 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-md active:scale-95 transition-all cursor-pointer"
              >
                Yes, Remove
              </button>
            </div>
          </div>
        </div>
      )}

      {/* WhatsApp Fallback Modal when Daily Limit / WhatsApp Fallback toggle is active */}
      {quotaModalOpen && pendingWhatsAppData && (
        <QuotaExhaustedModal
          isOpen={quotaModalOpen}
          onClose={() => setQuotaModalOpen(false)}
          orderDetails={pendingWhatsAppData}
          storePhone={sanitizeStorePhone(settings?.contactPhone)}
          storeAddress={settings?.address || 'Main Market Road, Gidhaur'}
          onEditDetails={() => {
            setQuotaModalOpen(false);
            proceedToStandardCheckout();
          }}
        />
      )}
    </div>
  );
};
