import React, { useState } from 'react';
import {
  MapPin,
  Plus,
  Home,
  Briefcase,
  Navigation,
  Check,
  Trash2,
  Pencil,
  Phone,
  User as UserIcon,
  Mail,
  Loader2,
  Star,
  AlertCircle,
} from 'lucide-react';
import { triggerHaptic } from '../utils/haptics';
import {
  CustomerProfileData,
  SavedCustomerAddress,
  saveCustomerAddress,
  deleteCustomerAddress,
  setDefaultCustomerAddress,
} from './customerUserHelper';

interface SavedAddressesViewProps {
  isOpen: boolean;
  onClose: () => void;
  profile: CustomerProfileData | null;
  isLoggedIn: boolean;
  onOpenAuth: () => void;
  onAddressesUpdated?: (updatedList: SavedCustomerAddress[]) => void;
}

const PRESET_LABELS = [
  {
    label: 'Home',
    icon: Home,
    activeChip: 'bg-[#EFF6FF] text-[#2563EB] border-[#93C5FD] shadow-2xs',
    badgeStyle: 'bg-[#EFF6FF] text-[#2563EB] border border-[#BFDBFE]/80',
    iconBoxStyle: 'bg-[#EFF6FF] text-[#2563EB] border border-[#DBEAFE]',
  },
  {
    label: 'Work',
    icon: Briefcase,
    activeChip: 'bg-[#F5F3FF] text-[#6D28D9] border-[#C4B5FD] shadow-2xs',
    badgeStyle: 'bg-[#F5F3FF] text-[#6D28D9] border border-[#DDD6FE]/80',
    iconBoxStyle: 'bg-[#F5F3FF] text-[#6D28D9] border border-[#EDE9FE]',
  },
  {
    label: 'Other',
    icon: Navigation,
    activeChip: 'bg-[#F0FDFA] text-[#0D9488] border-[#99F6E4] shadow-2xs',
    badgeStyle: 'bg-[#F0FDFA] text-[#0D9488] border border-[#99F6E4]/80',
    iconBoxStyle: 'bg-[#F0FDFA] text-[#0D9488] border border-[#CCFBF1]',
  },
];

const getLabelMeta = (lbl?: string) => {
  const normalized = (lbl || 'Home').trim().toLowerCase();
  if (normalized === 'work') return PRESET_LABELS[1];
  if (normalized === 'other') return PRESET_LABELS[2];
  return PRESET_LABELS[0];
};

export const SavedAddressesView: React.FC<SavedAddressesViewProps> = ({
  isOpen,
  onClose,
  profile,
  isLoggedIn,
  onOpenAuth,
  onAddressesUpdated,
}) => {
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  // Form Fields (Inside-box fade-out placeholders)
  const [label, setLabel] = useState<'Home' | 'Work' | 'Other' | string>('Home');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [email, setEmail] = useState('');
  const [isDefault, setIsDefault] = useState(false);

  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  if (!isOpen) return null;

  const savedAddresses: SavedCustomerAddress[] = Array.isArray(profile?.savedAddresses)
    ? profile!.savedAddresses
    : [];

  const isAtMaxLimit = savedAddresses.length >= 5;
  const defaultAddress = savedAddresses.find((a) => a.isDefault) || savedAddresses[0];

  const handleOpenAddForm = () => {
    triggerHaptic('selection');
    if (isAtMaxLimit) return;

    // Pick next unused label by default so user doesn't feel they are editing the old one
    const usedLabels = new Set(savedAddresses.map((a) => (a.label || 'Home').toLowerCase()));
    const nextDefaultLabel = !usedLabels.has('home')
      ? 'Home'
      : !usedLabels.has('work')
      ? 'Work'
      : 'Other';

    // Strictly reset all fields to empty for a brand-new address entry
    setEditingId(null);
    setLabel(nextDefaultLabel);
    setName('');
    setPhone('');
    setAddress('');
    setEmail('');
    setIsDefault(savedAddresses.length === 0);
    setFormErrors({});
    setIsFormOpen(true);
  };

  const handleOpenEditForm = (addr: SavedCustomerAddress) => {
    triggerHaptic('selection');
    setEditingId(addr.id);
    setLabel(addr.label || 'Home');
    setName((addr.customerName || '').slice(0, 50));
    setPhone((addr.phone || '').replace(/\D/g, '').slice(-10));
    setAddress((addr.address || '').slice(0, 150));
    setEmail(addr.email || '');
    setIsDefault(Boolean(addr.isDefault));
    setFormErrors({});
    setIsFormOpen(true);
  };

  const handleCloseForm = () => {
    triggerHaptic('selection');
    setIsFormOpen(false);
    setEditingId(null);
    setFormErrors({});
  };

  const validateForm = (): boolean => {
    const errors: Record<string, string> = {};
    const cleanPhone = phone.replace(/\D/g, '').slice(-10);

    // Only Indian mobile numbers: starts with 6, 7, 8, or 9 and exactly 10 digits
    if (!cleanPhone || cleanPhone.length !== 10) {
      errors.phone = '10-digit mobile number is required';
    } else if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      errors.phone = 'Indian mobile number must start with 6, 7, 8, or 9';
    }

    if (!name.trim()) {
      errors.name = 'Full name is required';
    } else if (name.trim().length > 50) {
      errors.name = 'Name must be maximum 50 characters';
    }

    if (!address.trim() || address.trim().length < 5) {
      errors.address = 'Complete delivery address is required';
    } else if (address.trim().length > 150) {
      errors.address = 'Address must be maximum 150 characters';
    }

    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSaveAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile?.uid || !validateForm()) {
      triggerHaptic('error');
      return;
    }

    setIsSaving(true);
    triggerHaptic('medium');

    try {
      const cleanPhone = phone.replace(/\D/g, '').slice(-10);
      const updated = await saveCustomerAddress(
        profile.uid,
        {
          id: editingId || undefined,
          label,
          customerName: name.trim().slice(0, 50),
          phone: cleanPhone,
          address: address.trim().slice(0, 150),
          email: email.trim() || undefined,
          isDefault: isDefault || savedAddresses.length === 0,
        },
        savedAddresses
      );

      onAddressesUpdated?.(updated);
      setIsFormOpen(false);
      setEditingId(null);
      triggerHaptic('success');
    } catch (err: any) {
      setFormErrors({ submit: err?.message || 'Failed to save address' });
      triggerHaptic('error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteAddress = async (addressId: string) => {
    if (!profile?.uid) return;
    triggerHaptic('medium');
    setDeletingId(addressId);
    try {
      const updated = await deleteCustomerAddress(profile.uid, addressId);
      onAddressesUpdated?.(updated);
      triggerHaptic('selection');
    } catch {
      triggerHaptic('error');
    } finally {
      setDeletingId(null);
    }
  };

  const handleSetDefault = async (addressId: string) => {
    if (!profile?.uid) return;
    triggerHaptic('selection');
    try {
      const updated = await setDefaultCustomerAddress(profile.uid, addressId);
      onAddressesUpdated?.(updated);
    } catch {
      triggerHaptic('error');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#FFFFFF] overflow-y-auto animate-fadeIn select-none"
      id="saved-addresses-fullscreen-view"
    >
      <div className="w-full max-w-lg mx-auto bg-[#FFFFFF] pb-12 pt-[max(env(safe-area-inset-top,0.75rem),0.75rem)]">
        {/* Main Bento Hero Card (Matching Profile Section look & feel) */}
        <div className="bg-[#FFFFFF] rounded-[28px] p-3.5 shadow-[0_8px_30px_rgba(0,0,0,0.04)] border border-[#E5E7EB]/80 mx-4 mt-2 mb-5">
          {/* Soft Pastel Cloud Banner with Top-Left ← Back Pill Button & Single Top-Right Action */}
          <div
            className="h-28 rounded-[20px] relative overflow-hidden p-3 flex items-start justify-between bg-cover bg-center"
            style={{
              background: 'linear-gradient(135deg, #DBEAFE 0%, #E0E7FF 50%, #F3E8FF 100%)',
            }}
          >
            {/* Soft decorative bubble shapes */}
            <div className="absolute -bottom-6 -left-6 w-28 h-28 rounded-full bg-white/40 pointer-events-none" />
            <div className="absolute -bottom-8 left-14 w-24 h-24 rounded-full bg-white/35 pointer-events-none" />
            <div className="absolute -top-6 left-1/3 w-20 h-20 rounded-full bg-white/25 pointer-events-none" />
            <div className="absolute -bottom-5 right-8 w-24 h-24 rounded-full bg-white/30 pointer-events-none" />

            {/* Top-Left Corner: Sleek White Pill ← Back Button */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                onClose();
              }}
              className="relative z-10 bg-white/95 hover:bg-white text-[#111827] font-bold text-[12px] px-3.5 py-1.5 rounded-full shadow-sm flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
              id="saved-addresses-back-btn"
            >
              <span>← Back</span>
            </button>

            {/* Top-Right Corner: Single + Add Address Pill */}
            <div className="flex items-center gap-1.5 relative z-10">
              {isLoggedIn ? (
                isFormOpen ? (
                  <button
                    type="button"
                    onClick={handleCloseForm}
                    className="bg-white/95 hover:bg-white text-[#111827] font-bold text-[11px] px-3.5 py-1.5 rounded-full shadow-sm flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
                  >
                    <span>Cancel</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isAtMaxLimit}
                    onClick={handleOpenAddForm}
                    className={`font-bold text-[11px] px-3.5 py-1.5 rounded-full shadow-sm flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer ${
                      isAtMaxLimit
                        ? 'bg-white/80 text-slate-400 cursor-not-allowed'
                        : 'bg-white/95 hover:bg-white text-[#111827]'
                    }`}
                    id="saved-addresses-add-pill-btn"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#007AFF] stroke-[2.5]" />
                    <span>{isAtMaxLimit ? '5/5 Limit' : 'Add Address'}</span>
                  </button>
                )
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    onOpenAuth();
                  }}
                  className="bg-white/95 hover:bg-white text-[#111827] font-bold text-[12px] px-3.5 py-1.5 rounded-full shadow-sm active:scale-95 transition-all cursor-pointer"
                >
                  Login / Join +
                </button>
              )}
            </div>
          </div>

          {/* Overlapping Icon with Colorful Gradient Ring */}
          <div className="-mt-10 ml-3 flex items-end justify-between pr-2 relative z-10">
            {/* Left Side Location Icon Badge */}
            <div className="w-20 h-20 rounded-full p-[3px] bg-gradient-to-tr from-[#3B82F6] via-[#10B981] to-[#F59E0B] shadow-md shrink-0 overflow-hidden">
              <div className="bg-white rounded-full w-full h-full flex items-center justify-center overflow-hidden">
                <MapPin className="w-8 h-8 text-[#007AFF] stroke-[2]" />
              </div>
            </div>

            {/* Right Side Segmented Indicator (Max 5 Slots) */}
            <div className="flex items-center gap-2 pb-1.5">
              <span className="text-[12px] font-semibold text-[#6B7280]">
                {savedAddresses.length}/5
              </span>
              <div className="flex items-center gap-[3px]" aria-label="Address slots">
                {[0, 1, 2, 3, 4].map((idx) => {
                  const isFilled = idx < savedAddresses.length;
                  return (
                    <span
                      key={idx}
                      className={`w-[4px] h-3.5 rounded-full transition-colors ${
                        isFilled
                          ? idx === 0
                            ? 'bg-[#10B981]'
                            : idx === 1
                            ? 'bg-[#3B82F6]'
                            : idx === 2
                            ? 'bg-[#F59E0B]'
                            : idx === 3
                            ? 'bg-[#8B5CF6]'
                            : 'bg-[#EC4899]'
                          : 'bg-[#E5E7EB]'
                      }`}
                    />
                  );
                })}
              </div>
            </div>
          </div>

          {/* Title & Soft Pastel Status Badge (No dark background, No duplicate Add New button) */}
          <div className="mt-3 px-2 flex items-center gap-2">
            <h2 className="font-bold text-[19px] text-[#111827] tracking-[-0.02em]">
              Addresses
            </h2>
            <span className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-wider font-extrabold bg-[#ECFDF5] text-[#059669] border border-[#A7F3D0]/80 px-2.5 py-0.5 rounded-full">
              <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
              {isLoggedIn ? 'Active' : 'Members'}
            </span>
          </div>

          {/* 3-Column Stats Pill Box */}
          <div className="mt-3.5 bg-[#F8F9FA] border border-[#E5E7EB]/80 rounded-[18px] py-2.5 px-2 grid grid-cols-3 divide-x divide-[#E5E7EB] text-center">
            <div className="py-0.5 flex flex-col items-center justify-center">
              <div className="font-bold text-[16px] text-[#111827] tabular-nums">
                {savedAddresses.length}
              </div>
              <div className="text-[11px] font-medium text-[#6B7280] mt-0.5">Addresses</div>
            </div>

            <div className="py-0.5 flex flex-col items-center justify-center">
              <div className="font-bold text-[15px] text-emerald-700 truncate max-w-[100px] px-1">
                {defaultAddress ? defaultAddress.label || 'Home' : 'None'}
              </div>
              <div className="text-[11px] font-medium text-[#6B7280] mt-0.5">Default</div>
            </div>

            <div className="py-0.5 flex flex-col items-center justify-center">
              <div className="font-bold text-[16px] text-[#007AFF] tabular-nums">
                {Math.max(0, 5 - savedAddresses.length)}
              </div>
              <div className="text-[11px] font-medium text-[#6B7280] mt-0.5">Slots Left</div>
            </div>
          </div>
        </div>

        {/* Guest Lock Screen */}
        {!isLoggedIn ? (
          <div className="mx-4 bg-white rounded-[24px] p-8 border border-[#E5E5EA] shadow-sm text-center space-y-4">
            <div className="w-16 h-16 rounded-full bg-[#F2F2F7] text-slate-700 flex items-center justify-center mx-auto shadow-inner">
              <MapPin className="w-8 h-8 text-[#007AFF] stroke-[1.8]" />
            </div>
            <div>
              <h3 className="text-base font-black text-[#111827]">
                Add Addresses for 1-Tap Checkout
              </h3>
              <p className="text-xs text-[#6B7280] mt-1 max-w-xs mx-auto leading-relaxed">
                Sign in to your Gidhaur Bakery account to store up to 5 delivery locations.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                onOpenAuth();
              }}
              className="px-6 py-3 rounded-full bg-[#007AFF] hover:bg-[#0066D6] text-white text-xs font-bold active:scale-95 transition-all cursor-pointer shadow-sm inline-flex items-center gap-1.5"
            >
              <span>Log In / Create Account</span>
            </button>
          </div>
        ) : isFormOpen ? (
          /* PURE MINIMAL iOS INSET GROUPED FORM (Inside-box fade-out placeholders) */
          <form
            onSubmit={handleSaveAddress}
            className="mx-4 space-y-4 animate-fadeIn"
            id="saved-address-form"
          >
            {/* Section Header */}
            <div className="px-2 flex items-center justify-between">
              <span className="text-[13px] font-bold text-[#111827] tracking-tight">
                {editingId ? 'Edit Address' : 'New Address Details'}
              </span>
              <span className="text-[11px] font-semibold text-[#8E8E93]">
                {savedAddresses.length}/5
              </span>
            </div>

            {/* iOS Inset Grouped Table (Inside-Box Fade Out Labels) */}
            <div className="bg-white rounded-[22px] border border-[#E5E5EA] shadow-[0_2px_10px_rgba(0,0,0,0.02)] overflow-hidden divide-y divide-[#F2F2F7]">
              {/* Row 1: Label Selector Chips (Soft Pastel iOS Look - No Dark Background) */}
              <div className="px-3.5 py-3 flex items-center justify-between gap-2">
                <span className="text-[12px] font-bold text-[#6B7280] shrink-0">Label</span>
                <div className="flex items-center gap-1.5">
                  {PRESET_LABELS.map((item) => {
                    const Icon = item.icon;
                    const isSelected = label === item.label;
                    return (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => {
                          triggerHaptic('selection');
                          setLabel(item.label);
                        }}
                        className={`px-3 py-1.5 rounded-full text-[11px] font-bold flex items-center gap-1.5 border transition-all cursor-pointer ${
                          isSelected
                            ? item.activeChip
                            : 'bg-[#F8F9FA] hover:bg-[#F2F2F7] text-[#6B7280] border-[#E5E7EB]/80'
                        }`}
                      >
                        <Icon className="w-3 h-3 stroke-[2.2]" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Row 2: Indian Mobile Number (Max 10 Digits, only Indian 6-9) */}
              <div className="px-3.5 py-3 flex items-center gap-3 transition-colors focus-within:bg-[#F9FAFB]">
                <div className="w-8 h-8 rounded-[10px] bg-[#F2F2F7] text-slate-600 flex items-center justify-center shrink-0">
                  <Phone className="w-4 h-4 text-slate-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[13px] font-bold text-slate-500 shrink-0">+91</span>
                    <input
                      type="tel"
                      inputMode="numeric"
                      maxLength={10}
                      value={phone}
                      onFocus={() => triggerHaptic('selection')}
                      onChange={(e) => {
                        const val = e.target.value.replace(/\D/g, '').slice(0, 10);
                        setPhone(val);
                        if (formErrors.phone) setFormErrors((prev) => ({ ...prev, phone: '' }));
                      }}
                      placeholder="10-digit Indian Mobile Number *"
                      className="w-full bg-transparent text-[13.5px] font-semibold text-slate-900 placeholder:text-slate-400 placeholder:font-normal focus:outline-none"
                      id="addr-input-phone"
                    />
                  </div>
                  {formErrors.phone && (
                    <p className="text-[10px] text-red-500 font-semibold mt-1">
                      {formErrors.phone}
                    </p>
                  )}
                </div>
              </div>

              {/* Row 3: Full Name (Max 50 Characters) */}
              <div className="px-3.5 py-3 flex items-center gap-3 transition-colors focus-within:bg-[#F9FAFB]">
                <div className="w-8 h-8 rounded-[10px] bg-[#F2F2F7] text-slate-600 flex items-center justify-center shrink-0">
                  <UserIcon className="w-4 h-4 text-slate-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <input
                    type="text"
                    maxLength={50}
                    value={name}
                    onFocus={() => triggerHaptic('selection')}
                    onChange={(e) => {
                      setName(e.target.value.slice(0, 50));
                      if (formErrors.name) setFormErrors((prev) => ({ ...prev, name: '' }));
                    }}
                    placeholder="Recipient Full Name (Max 50) *"
                    className="w-full bg-transparent text-[13.5px] font-semibold text-slate-900 placeholder:text-slate-400 placeholder:font-normal focus:outline-none"
                    id="addr-input-name"
                  />
                  {formErrors.name && (
                    <p className="text-[10px] text-red-500 font-semibold mt-1">
                      {formErrors.name}
                    </p>
                  )}
                </div>
              </div>

              {/* Row 4: Complete Delivery Address (Max 150 Characters) */}
              <div className="px-3.5 py-3 flex items-start gap-3 transition-colors focus-within:bg-[#F9FAFB]">
                <div className="w-8 h-8 rounded-[10px] bg-[#F2F2F7] text-slate-600 flex items-center justify-center shrink-0 mt-0.5">
                  <MapPin className="w-4 h-4 text-slate-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <textarea
                    rows={2}
                    maxLength={150}
                    value={address}
                    onFocus={() => triggerHaptic('selection')}
                    onChange={(e) => {
                      setAddress(e.target.value.slice(0, 150));
                      if (formErrors.address) setFormErrors((prev) => ({ ...prev, address: '' }));
                    }}
                    placeholder="Complete Delivery Address (House No, Flat, Street, Landmark) *"
                    className="w-full bg-transparent text-[13.5px] font-medium text-slate-900 placeholder:text-slate-400 placeholder:font-normal focus:outline-none resize-none leading-snug"
                    id="addr-input-address"
                  />
                  <div className="flex items-center justify-between mt-1">
                    {formErrors.address ? (
                      <p className="text-[10px] text-red-500 font-semibold">
                        {formErrors.address}
                      </p>
                    ) : (
                      <span />
                    )}
                    <span className="text-[10px] text-slate-400 font-medium">
                      {address.length}/150
                    </span>
                  </div>
                </div>
              </div>

              {/* Row 5: Email for Receipt (Optional, Max 80 Characters) */}
              <div className="px-3.5 py-3 flex items-center gap-3 transition-colors focus-within:bg-[#F9FAFB]">
                <div className="w-8 h-8 rounded-[10px] bg-[#F2F2F7] text-slate-600 flex items-center justify-center shrink-0">
                  <Mail className="w-4 h-4 text-slate-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <input
                    type="email"
                    maxLength={80}
                    value={email}
                    onFocus={() => triggerHaptic('selection')}
                    onChange={(e) => setEmail(e.target.value.slice(0, 80))}
                    placeholder="Email for order receipt (optional)"
                    className="w-full bg-transparent text-[13.5px] font-medium text-slate-900 placeholder:text-slate-400 placeholder:font-normal focus:outline-none"
                    id="addr-input-email"
                  />
                </div>
              </div>

              {/* Row 6: Default Address Toggle */}
              <label className="px-3.5 py-3 flex items-center justify-between cursor-pointer hover:bg-[#F9FAFB] transition-colors select-none">
                <div className="flex items-center gap-2.5">
                  <Star
                    className={`w-4 h-4 ${
                      isDefault ? 'fill-amber-400 text-amber-500' : 'text-slate-400'
                    }`}
                  />
                  <span className="text-[13px] font-bold text-[#111827]">
                    Set as default delivery address
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => {
                    triggerHaptic('selection');
                    setIsDefault(e.target.checked);
                  }}
                  className="w-4 h-4 rounded text-[#007AFF] focus:ring-0 cursor-pointer accent-[#007AFF]"
                />
              </label>
            </div>

            {formErrors.submit && (
              <div className="p-3 bg-red-50 border border-red-200/80 rounded-[14px] text-xs text-red-700 font-medium flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
                <span>{formErrors.submit}</span>
              </div>
            )}

            {/* Action Buttons (Capsule Floating Style) */}
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={handleCloseForm}
                className="flex-1 py-3 rounded-full bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#4B5563] text-xs font-bold active:scale-95 transition-all cursor-pointer text-center"
              >
                Cancel
              </button>

              <button
                type="submit"
                disabled={isSaving}
                className="flex-1 py-3 rounded-full bg-[#007AFF] hover:bg-[#0066D6] text-white text-xs font-bold active:scale-95 transition-all cursor-pointer flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-50"
                id="addr-save-submit-btn"
              >
                {isSaving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <Check className="w-4 h-4 stroke-[2.5]" />
                    <span>{editingId ? 'Update Address' : 'Save Address'}</span>
                  </>
                )}
              </button>
            </div>
          </form>
        ) : (
          /* ADDRESSES LIST (Enhanced iOS Bento Cards - No duplicate Add New button) */
          <div className="space-y-3 mx-4">
            {savedAddresses.length === 0 ? (
              <div className="bg-white rounded-[24px] p-8 border border-[#E5E5EA] shadow-sm text-center space-y-3">
                <div className="w-14 h-14 rounded-full bg-[#EFF6FF] text-[#007AFF] flex items-center justify-center mx-auto">
                  <MapPin className="w-7 h-7 text-[#007AFF] stroke-[1.8]" />
                </div>
                <h3 className="text-sm font-black text-[#111827]">
                  No Addresses Added Yet
                </h3>
                <p className="text-xs text-[#6B7280] max-w-xs mx-auto leading-relaxed">
                  Add your home or work address for fast 1-tap checkout.
                </p>
                <button
                  type="button"
                  onClick={handleOpenAddForm}
                  className="px-5 py-2.5 rounded-full bg-[#007AFF] hover:bg-[#0066D6] text-white text-xs font-bold active:scale-95 transition-all cursor-pointer inline-flex items-center gap-1.5 shadow-2xs"
                  id="saved-addr-add-first-btn"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add First Address</span>
                </button>
              </div>
            ) : (
              savedAddresses.map((addr) => {
                const isItemDefault = Boolean(addr.isDefault);
                const isDeleting = deletingId === addr.id;
                const meta = getLabelMeta(addr.label);
                const LabelIcon = meta.icon;

                return (
                  <div
                    key={addr.id}
                    className={`bg-white rounded-[24px] p-4 border transition-all ${
                      isItemDefault
                        ? 'border-[#BFDBFE] shadow-[0_6px_24px_rgba(37,99,235,0.06)]'
                        : 'border-[#E5E7EB]/90 shadow-[0_4px_20px_rgba(0,0,0,0.025)]'
                    }`}
                  >
                    {/* Card Header: Icon Badge + Name/Tags + Edit/Delete Actions */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {/* Soft Pastel Icon Box */}
                        <div
                          className={`w-11 h-11 rounded-[15px] flex items-center justify-center shrink-0 ${meta.iconBoxStyle}`}
                        >
                          <LabelIcon className="w-5 h-5 stroke-[2]" />
                        </div>

                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {/* Soft Pastel Label Pill (Never Dark) */}
                            <span
                              className={`text-[10.5px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full ${meta.badgeStyle}`}
                            >
                              {addr.label || 'Home'}
                            </span>

                            {isItemDefault && (
                              <span className="text-[10.5px] font-bold px-2.5 py-0.5 rounded-full bg-[#ECFDF5] text-[#059669] border border-[#A7F3D0]/80 inline-flex items-center gap-1">
                                <Star className="w-3 h-3 fill-[#10B981] text-[#10B981]" />
                                Default
                              </span>
                            )}
                          </div>

                          {/* Recipient Name & Phone */}
                          <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                            <span className="text-[14px] font-bold text-[#111827] truncate">
                              {addr.customerName}
                            </span>
                            <span className="text-[#D1D5DB]">•</span>
                            <span className="text-[12px] font-semibold text-[#6B7280] tabular-nums">
                              +91 {addr.phone}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Subtle iOS Action Buttons */}
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleOpenEditForm(addr)}
                          className="w-8 h-8 rounded-[11px] bg-[#F8F9FA] hover:bg-[#EFF6FF] text-[#4B5563] hover:text-[#007AFF] border border-[#E5E7EB]/80 flex items-center justify-center transition-all active:scale-95 cursor-pointer"
                          title="Edit Address"
                        >
                          <Pencil className="w-3.5 h-3.5 stroke-[2]" />
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => handleDeleteAddress(addr.id)}
                          className="w-8 h-8 rounded-[11px] bg-[#F8F9FA] hover:bg-[#FEF2F2] text-[#6B7280] hover:text-[#DC2626] border border-[#E5E7EB]/80 flex items-center justify-center transition-all active:scale-95 cursor-pointer"
                          title="Delete Address"
                        >
                          {isDeleting ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5 stroke-[2]" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Inset Address Detail Box */}
                    <div className="mt-3 bg-[#F8F9FA] border border-[#F2F2F7] rounded-[16px] px-3.5 py-2.5 space-y-1.5">
                      <div className="flex items-start gap-2">
                        <MapPin className="w-3.5 h-3.5 text-[#6B7280] shrink-0 mt-0.5 stroke-[2]" />
                        <p className="text-[12.5px] text-[#374151] leading-relaxed font-medium break-words">
                          {addr.address}
                        </p>
                      </div>

                      {addr.email && (
                        <div className="flex items-center gap-2 pt-1 border-t border-[#E5E7EB]/60">
                          <Mail className="w-3.5 h-3.5 text-[#9CA3AF] shrink-0 stroke-[2]" />
                          <span className="text-[11.5px] text-[#6B7280] font-medium truncate">
                            {addr.email}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Set Default Action */}
                    {!isItemDefault && (
                      <div className="mt-2.5 flex justify-end">
                        <button
                          type="button"
                          onClick={() => handleSetDefault(addr.id)}
                          className="text-[11px] font-bold text-[#007AFF] bg-[#EFF6FF]/70 hover:bg-[#EFF6FF] px-3 py-1 rounded-full border border-[#BFDBFE]/60 transition-all active:scale-95 cursor-pointer inline-flex items-center gap-1"
                        >
                          <Star className="w-3 h-3 text-[#007AFF]" />
                          <span>Set as Default</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </div>
  );
};
