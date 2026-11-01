import React, { useState, useEffect } from 'react';
import {
  Gift,
  Zap,
  Cake,
  Clock,
  CheckCircle2,
  ArrowDownLeft,
  ArrowUpRight,
  Sparkles,
} from 'lucide-react';
import { triggerHaptic } from '../utils/haptics';
import {
  CustomerProfileData,
  getRewardRules,
  getEffectiveSpendableCoins,
  DEFAULT_WALLET_BANNER,
  DEFAULT_WALLET_TITLE,
} from './customerUserHelper';
import { RewardRulesConfig } from '../types';
import { GBCoin } from './GBCoin';

interface BakeryRewardsWalletViewProps {
  isOpen: boolean;
  onClose: () => void;
  profile: CustomerProfileData | null;
  isLoggedIn: boolean;
  onOpenAuth: () => void;
}

export const BakeryRewardsWalletView: React.FC<BakeryRewardsWalletViewProps> = ({
  isOpen,
  onClose,
  profile,
  isLoggedIn,
  onOpenAuth,
}) => {
  const [rules, setRules] = useState<RewardRulesConfig>(() => getRewardRules());

  useEffect(() => {
    const refreshRules = (e?: Event) => {
      const customEvt = e as CustomEvent<RewardRulesConfig | undefined>;
      if (customEvt?.detail) {
        setRules(customEvt.detail);
      } else {
        setRules(getRewardRules());
      }
    };
    window.addEventListener('swadeep_reward_rules_updated', refreshRules);
    window.addEventListener('storage', refreshRules);
    return () => {
      window.removeEventListener('swadeep_reward_rules_updated', refreshRules);
      window.removeEventListener('storage', refreshRules);
    };
  }, []);

  if (!isOpen) return null;

  const spendableCoins = isLoggedIn
    ? getEffectiveSpendableCoins(profile, rules)
    : 0;
  const lifetimeCoins = isLoggedIn
    ? Math.max(spendableCoins, Math.floor(Number(profile?.lifetimePoints || 0)))
    : 0;
  const history = Array.isArray(profile?.pointHistory)
    ? profile!.pointHistory.slice(0, 10)
    : [];

  const activeBanner = rules.walletBannerUrl || DEFAULT_WALLET_BANNER;
  const walletHeading = rules.walletTitle || DEFAULT_WALLET_TITLE;
  const isBannerGradient =
    activeBanner.startsWith('linear-gradient') ||
    activeBanner.startsWith('radial-gradient');

  return (
    <div
      className="fixed inset-0 z-50 bg-[#FFFFFF] overflow-y-auto animate-fadeIn select-none"
      id="customer-rewards-wallet-fullscreen-view"
    >
      <div className="w-full max-w-lg mx-auto bg-[#FFFFFF] pb-12 pt-[max(env(safe-area-inset-top,0.75rem),0.75rem)]">
        {/* Main Hero Card (Consistent Fixed 16:5 Banner Ratio for Phone, Tablet & Laptop) */}
        <div className="bg-[#FFFFFF] rounded-[28px] p-3.5 shadow-[0_8px_30px_rgba(0,0,0,0.04)] border border-[#E5E7EB]/80 mx-4 mt-2 mb-5">
          {/* 1. Fixed Aspect-Ratio (16:5) Banner synced with Admin GB Coin Banner */}
          <div
            className="w-full aspect-[16/5] rounded-[20px] relative overflow-hidden p-3 flex items-start justify-between bg-cover bg-center"
            style={{
              background: isBannerGradient
                ? activeBanner
                : `url(${activeBanner}) center/cover no-repeat`,
            }}
          >
            {isBannerGradient && (
              <>
                <div className="absolute -bottom-6 -left-6 w-28 h-28 rounded-full bg-white/40 pointer-events-none" />
                <div className="absolute -bottom-8 left-14 w-24 h-24 rounded-full bg-white/35 pointer-events-none" />
                <div className="absolute -top-6 left-1/3 w-20 h-20 rounded-full bg-white/25 pointer-events-none" />
                <div className="absolute -bottom-5 right-8 w-24 h-24 rounded-full bg-white/30 pointer-events-none" />
              </>
            )}

            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                onClose();
              }}
              className="relative z-10 bg-white/95 hover:bg-white text-[#111827] font-bold text-[12px] px-3.5 py-1.5 rounded-full shadow-sm flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
              id="rewards-wallet-back-btn"
            >
              <span>← Back</span>
            </button>
          </div>

          {/* 2. Overlapping Icon Ring (No Cashback badge clutter) */}
          <div className="-mt-10 ml-3 flex items-end justify-between pr-2 relative z-10">
            <div className="w-20 h-20 rounded-full p-[3px] bg-gradient-to-tr from-[#DC2626] via-[#F59E0B] to-[#FBBF24] shadow-md shrink-0 overflow-hidden">
              <div className="bg-white rounded-full w-full h-full flex items-center justify-center p-1.5">
                <GBCoin className="w-full h-full object-contain" />
              </div>
            </div>
          </div>

          {/* 3. Section Title (Synced with Admin Wallet Title, No Capsule Badge) */}
          <div className="mt-3 px-2">
            <h2 className="font-bold text-[19px] text-[#111827] tracking-[-0.02em]">
              {walletHeading}
            </h2>
          </div>

          {/* 4. 3-Column Stats Pill Box */}
          <div className="mt-3.5 bg-[#F8F9FA] border border-[#E5E7EB]/80 rounded-[18px] py-2.5 px-2 grid grid-cols-3 divide-x divide-[#E5E7EB] text-center">
            <div className="py-0.5">
              <div className="font-bold text-[16px] text-amber-700 tabular-nums flex items-center justify-center gap-1.5">
                <GBCoin className="w-5 h-5 object-contain shrink-0" />
                <span>{isLoggedIn ? spendableCoins : rules.welcomeBonusCoins}</span>
              </div>
              <div className="text-[11px] font-medium text-[#6B7280] mt-0.5">
                {isLoggedIn ? 'Available' : 'Welcome Gift'}
              </div>
            </div>
            <div className="py-0.5">
              <div className="font-bold text-[16px] text-[#111827] tabular-nums flex items-center justify-center gap-1.5">
                <span>{lifetimeCoins}</span>
                <GBCoin className="w-5 h-5 object-contain shrink-0" />
              </div>
              <div className="text-[11px] font-medium text-[#6B7280] mt-0.5">
                Lifetime
              </div>
            </div>
            <div className="py-0.5">
              <div className="font-bold text-[16px] text-[#10B981] tabular-nums">
                ₹{isLoggedIn ? spendableCoins : rules.welcomeBonusCoins}
              </div>
              <div className="text-[11px] font-medium text-[#6B7280] mt-0.5">
                Discount
              </div>
            </div>
          </div>
        </div>

        {/* Body Content */}
        <div className="px-4 space-y-4">
          {/* Refined Subtitle-Free Gidhaur Bakery Loyalty Dark Card */}
          <div
            className="rounded-[24px] p-5 text-white shadow-[0_14px_34px_rgba(127,29,29,0.28)] relative overflow-hidden border border-[#F59E0B]/30"
            style={{
              background:
                'radial-gradient(125% 120% at 88% 0%, #B91C1C 0%, #7F1D1D 38%, #3B0707 78%, #1C0404 100%)',
            }}
          >
            {/* Subtle Metallic Crimson & Warm Gold Ambient Highlights */}
            <div
              className="absolute -right-8 -top-8 w-44 h-44 rounded-full pointer-events-none"
              style={{
                background:
                  'radial-gradient(circle, rgba(251,191,36,0.22) 0%, rgba(220,38,38,0.08) 55%, transparent 75%)',
              }}
            />
            <div
              className="absolute -left-10 -bottom-10 w-44 h-44 rounded-full pointer-events-none"
              style={{
                background:
                  'radial-gradient(circle, rgba(239,68,68,0.18) 0%, transparent 70%)',
              }}
            />

            <div className="relative z-10 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[#FDE68A] text-[11px] font-extrabold uppercase tracking-[0.14em]">
                <Sparkles className="w-3.5 h-3.5 text-[#FBBF24]" />
                <span>Gidhaur Bakery Loyalty</span>
              </div>
              <div className="px-3 py-1 rounded-full bg-[#FEF3C7]/15 border border-[#FDE68A]/35 text-[#FDE68A] text-[11px] font-extrabold tracking-wide shadow-2xs">
                1 Coin = ₹1
              </div>
            </div>

            <div className="relative z-10 mt-4">
              <div className="flex items-center gap-3">
                <GBCoin className="w-11 h-11 object-contain shrink-0 drop-shadow-[0_4px_10px_rgba(0,0,0,0.35)]" />
                <div className="flex items-baseline gap-2">
                  <span className="text-[36px] font-black tracking-tight text-[#FEF3C7] tabular-nums leading-none">
                    {isLoggedIn ? spendableCoins : rules.welcomeBonusCoins}
                  </span>
                  <span className="text-[15px] font-bold text-[#FDE68A]/95">
                    Coins (= ₹{isLoggedIn ? spendableCoins : rules.welcomeBonusCoins})
                  </span>
                </div>
              </div>
            </div>

            {!isLoggedIn && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('medium');
                  onOpenAuth();
                }}
                className="relative z-10 mt-4 w-full py-3 rounded-[14px] bg-gradient-to-r from-[#FDE68A] via-[#FBBF24] to-[#F59E0B] hover:brightness-105 text-[#450A0A] font-extrabold text-[13px] shadow-md active:scale-98 transition-all cursor-pointer"
              >
                Claim {rules.welcomeBonusCoins} Welcome Coins Now →
              </button>
            )}
          </div>

          {/* 3 Benefit Highlights Row */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[18px] p-3 text-center shadow-2xs">
              <div className="w-9 h-9 rounded-full bg-amber-50 border border-amber-200/70 flex items-center justify-center mx-auto mb-1.5 p-1.5">
                <GBCoin className="w-full h-full object-contain" />
              </div>
              <div className="font-extrabold text-[12px] text-[#111827]">
                1 Coin = ₹1
              </div>
              <div className="text-[10px] font-medium text-[#6B7280] mt-0.5">
                Direct Value
              </div>
            </div>

            <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[18px] p-3 text-center shadow-2xs">
              <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto mb-1.5">
                <Gift className="w-4 h-4" />
              </div>
              <div className="font-extrabold text-[12px] text-[#111827]">
                +{rules.cashbackPercent}% Back
              </div>
              <div className="text-[10px] font-medium text-[#6B7280] mt-0.5">
                Every Order
              </div>
            </div>

            <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[18px] p-3 text-center shadow-2xs">
              <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center mx-auto mb-1.5">
                <Zap className="w-4 h-4" />
              </div>
              <div className="font-extrabold text-[12px] text-[#111827]">
                1st Order {rules.firstOrderBonusMultiplier}x
              </div>
              <div className="text-[10px] font-medium text-[#6B7280] mt-0.5">
                Double Reward
              </div>
            </div>
          </div>

          {/* Recent Coin Activity */}
          <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[22px] p-4 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-extrabold text-[14px] text-[#111827]">
                Recent Coin Activity
              </h4>
            </div>

            {history.length === 0 ? (
              <div className="py-7 text-center space-y-2 bg-[#F8F9FA] rounded-[16px] border border-[#E5E7EB]">
                <div className="w-11 h-11 rounded-full bg-amber-100/80 flex items-center justify-center mx-auto p-2">
                  <GBCoin className="w-full h-full object-contain" />
                </div>
                <p className="text-[13px] font-bold text-[#111827]">
                  No Coin Activity Yet
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#F2F2F7]">
                {history.map((tx) => {
                  const isPositive = tx.points >= 0;
                  return (
                    <div
                      key={tx.id}
                      className="py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 ${
                            isPositive
                              ? 'bg-emerald-50 text-emerald-600 border border-emerald-200/60'
                              : 'bg-red-50 text-red-600 border border-red-200/60'
                          }`}
                        >
                          {isPositive ? (
                            <ArrowDownLeft className="w-4 h-4" />
                          ) : (
                            <ArrowUpRight className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-[13px] font-bold text-[#111827] truncate">
                            {tx.note}
                          </p>
                          <p className="text-[10px] font-medium text-[#8E8E93]">
                            {new Date(tx.date).toLocaleDateString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                            })}
                          </p>
                        </div>
                      </div>

                      <span
                        className={`text-[13px] font-black tabular-nums shrink-0 px-2.5 py-1 rounded-full inline-flex items-center gap-1.5 ${
                          isPositive
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-red-50 text-red-600'
                        }`}
                      >
                        <span>{isPositive ? `+${tx.points}` : tx.points}</span>
                        <GBCoin className="w-4 h-4 object-contain inline-block shrink-0" />
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Transparent Rules & Fair Usage Box (Kept Intact as Requested) */}
          <div className="bg-[#F8F9FA] border border-[#E5E7EB] rounded-[20px] p-4 space-y-2.5">
            <h4 className="font-extrabold text-[12px] uppercase tracking-wider text-[#374151]">
              How Bakery Coins Work
            </h4>
            <ul className="space-y-2 text-[12px] text-[#4B5563] font-medium">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>
                  Earn <strong>{rules.cashbackPercent} Coins per ₹100</strong> spent on food items once your order is delivered.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Zap className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  Get <strong>{rules.firstOrderBonusMultiplier}x Bonus Coins</strong> automatically on your 1st delivered order!
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Cake className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                <span>
                  Redeem up to <strong>{rules.maxRedeemPercent}% of cart subtotal</strong> on orders of ₹{rules.minOrderForRedeem} or more.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Clock className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                <span>
                  Coins remain valid for <strong>{rules.coinExpiryDays} days</strong> from your last coin activity.
                </span>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
