import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Upload,
  Trash2,
  Plus,
  RefreshCw,
  Check,
  AlertCircle,
  Image as ImageIcon,
  Sparkles,
  Eye,
  EyeOff,
  X,
  Camera,
  Users,
  Search,
  Mail,
  Phone,
  ShieldCheck,
  Calendar,
  MapPin,
  BadgeCheck,
  UserPlus,
  Bike,
  ChefHat,
  PackageCheck,
  User,
  Lock,
  Copy,
  Monitor,
  Loader2,
  ArrowLeft,
  ChevronDown,
  Download,
  Pencil,
} from 'lucide-react';
import { triggerHaptic } from '../../utils/haptics';
import { GuestUserRecord, RewardRulesConfig } from '../../types';
import {
  fetchGuestUsers,
  subscribeToCustomerEmails,
  removeGuestByPhone,
  clearAllCustomerEmails,
  normalizeTenDigitPhone,
} from '../../services/customerEmailService';
import {
  UserPresetsData,
  getCachedUserPresets,
  fetchUserPresets,
  saveUserPresets,
  compressImageFile,
  DEFAULT_AVATARS,
  DEFAULT_BANNERS,
} from './userPresetsHelper';
import {
  fetchAllRegisteredUsers,
  getCachedRegisteredUsers,
  CustomerProfileData,
  UserAccountRole,
  adminCreateRoleAccount,
  adminResetStaffPassword,
  adminSendStaffPasswordResetEmail,
  adminDeleteRegisteredUser,
  getRewardRules,
  saveRewardRules,
  adminAdjustUserCoins,
  DEFAULT_COIN_IMAGE_SRC,
  DEFAULT_WALLET_BANNER,
  DEFAULT_WALLET_TITLE,
} from '../customerUserHelper';
import { GBCoin } from '../GBCoin';

interface UserPresetsTabProps {
  onPreviewUserScreen?: (user: CustomerProfileData) => void;
}

const ROLE_OPTIONS: {
  value: UserAccountRole;
  label: string;
  badgeClass: string;
}[] = [
  {
    value: 'user',
    label: 'USER',
    badgeClass: 'bg-[#007AFF]/10 text-[#007AFF] border-[#007AFF]/25',
  },
  {
    value: 'admin',
    label: 'ADMIN',
    badgeClass: 'bg-[#5856D6]/10 text-[#5856D6] border-[#5856D6]/25',
  },
  {
    value: 'rider',
    label: 'RIDER',
    badgeClass: 'bg-[#FF9500]/15 text-[#C93400] border-[#FF9500]/30',
  },
  {
    value: 'kitchen',
    label: 'KITCHEN',
    badgeClass: 'bg-[#FF3B30]/10 text-[#D70015] border-[#FF3B30]/25',
  },
  {
    value: 'prep',
    label: 'PREP',
    badgeClass: 'bg-[#34C759]/15 text-[#248A3D] border-[#34C759]/30',
  },
];

const VEHICLE_TYPE_PRESETS = [
  'Electric Scooter',
  'Bike / Motorcycle',
  'Scooter',
  'Bicycle / Cycle',
  'Car / Van',
  'Auto / 3-Wheeler',
  'On Foot / Walker',
];

export const UserPresetsTab: React.FC<UserPresetsTabProps> = ({ onPreviewUserScreen }) => {
  // Sub-tabs: 'directory' (all registered users), 'guest' (guest users keyed by 10-digit phone), 'presets' (avatar & banner media)
  const [userSubTab, setUserSubTab] = useState<'directory' | 'guest' | 'presets'>('directory');

  // Registered Users Directory State (Initialized synchronously from 0ms cache)
  const [registeredUsers, setRegisteredUsers] = useState<CustomerProfileData[]>(() =>
    getCachedRegisteredUsers()
  );
  const [isLoadingUsers, setIsLoadingUsers] = useState(false);
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | UserAccountRole>('all');

  // Guest Users Directory State
  const [guestUsers, setGuestUsers] = useState<GuestUserRecord[]>([]);
  const [isLoadingGuests, setIsLoadingGuests] = useState(false);
  const [guestSearchQuery, setGuestSearchQuery] = useState('');
  const [copiedAllGuests, setCopiedAllGuests] = useState(false);
  const [copiedGuestPhone, setCopiedGuestPhone] = useState<string | null>(null);
  const [deletingGuestPhone, setDeletingGuestPhone] = useState<string | null>(null);
  const [isClearAllGuestsConfirmOpen, setIsClearAllGuestsConfirmOpen] = useState(false);

  // Presets Media State
  const [presets, setPresets] = useState<UserPresetsData>(() => getCachedUserPresets());
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<string | null>(null);

  // Reward Rules Modal State
  const [isRewardRulesModalOpen, setIsRewardRulesModalOpen] = useState(false);
  const [rewardRulesForm, setRewardRulesForm] = useState<RewardRulesConfig>(() => getRewardRules());
  const [isSavingRewardRules, setIsSavingRewardRules] = useState(false);
  const [isEditingWalletTitle, setIsEditingWalletTitle] = useState(false);
  const [walletTitleDraft, setWalletTitleDraft] = useState('');

  // Manage User Coins Modal State
  const [coinTargetUser, setCoinTargetUser] = useState<CustomerProfileData | null>(null);
  const [coinAdjustMode, setCoinAdjustMode] = useState<'add' | 'deduct'>('add');
  const [coinAdjustAmount, setCoinAdjustAmount] = useState<string>('50');
  const [coinAdjustReason, setCoinAdjustReason] = useState<string>('');
  const [isAdjustingCoins, setIsAdjustingCoins] = useState(false);
  const [coinAdjustError, setCoinAdjustError] = useState<string | null>(null);

  // Full-Screen iOS Add User View State (Default: NO role selected initially)
  const [isAddUserOpen, setIsAddUserOpen] = useState(false);
  const [newRole, setNewRole] = useState<UserAccountRole | null>(null);
  const [selectedProfilePhoto, setSelectedProfilePhoto] = useState<string>('');
  const [newFullName, setNewFullName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newConfPassword, setNewConfPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showNewConfPassword, setShowNewConfPassword] = useState(false);
  const [newVehicleType, setNewVehicleType] = useState('');
  const [newVehicleNumber, setNewVehicleNumber] = useState('');
  const [isAvatarGridExpanded, setIsAvatarGridExpanded] = useState(false);
  const [avatarsPerRow, setAvatarsPerRow] = useState<number>(() => {
    if (typeof window === 'undefined') return 6;
    if (window.innerWidth >= 1024) return 12;
    if (window.innerWidth >= 768) return 10;
    if (window.innerWidth >= 640) return 8;
    return 6;
  });
  const [isCreatingUser, setIsCreatingUser] = useState(false);
  const [addUserError, setAddUserError] = useState<string | null>(null);

  // Staff Password Reset Modal State (Rider, Kitchen, Prep only; zero plaintext storage)
  const [resetTargetStaff, setResetTargetStaff] = useState<CustomerProfileData | null>(null);
  const [newStaffPasswordInput, setNewStaffPasswordInput] = useState('');
  const [showNewStaffPassword, setShowNewStaffPassword] = useState(false);
  const [isResettingStaffPassword, setIsResettingStaffPassword] = useState(false);
  const [resetStaffError, setResetStaffError] = useState<string | null>(null);
  const [resetStaffSuccess, setResetStaffSuccess] = useState<string | null>(null);

  // Delete User Confirmation State
  const [deletingUid, setDeletingUid] = useState<string | null>(null);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);

  const loadRegisteredUsers = async () => {
    const cached = getCachedRegisteredUsers();
    if (cached.length > 0) {
      setRegisteredUsers(cached);
    } else {
      setIsLoadingUsers(true);
    }
    try {
      const list = await fetchAllRegisteredUsers();
      setRegisteredUsers(list);
    } catch (err) {
      console.debug('Failed to load registered users:', err);
    } finally {
      setIsLoadingUsers(false);
    }
  };

  const loadGuestUsers = async (force = false) => {
    setIsLoadingGuests(true);
    try {
      const list = await fetchGuestUsers(force);
      setGuestUsers(list);
    } catch (err) {
      console.debug('Failed to load guest users:', err);
    } finally {
      setIsLoadingGuests(false);
    }
  };

  useEffect(() => {
    loadRegisteredUsers();

    const unsubscribeGuests = subscribeToCustomerEmails((records) => {
      setGuestUsers(records);
    });

    fetchUserPresets().then((data) => {
      setPresets(data);
    });

    const handleUpdate = (e: Event) => {
      const detail = (e as CustomEvent<UserPresetsData>).detail;
      if (detail) setPresets(detail);
    };
    const handleUsersUpdated = (e: Event) => {
      const detail = (e as CustomEvent<CustomerProfileData[]>).detail;
      if (Array.isArray(detail)) {
        setRegisteredUsers(detail);
      }
    };
    const handleRewardRulesUpdated = (e: Event) => {
      const detail = (e as CustomEvent<RewardRulesConfig>).detail;
      if (detail) {
        setRewardRulesForm(detail);
      }
    };
    const handleResize = () => {
      if (window.innerWidth >= 1024) setAvatarsPerRow(12);
      else if (window.innerWidth >= 768) setAvatarsPerRow(10);
      else if (window.innerWidth >= 640) setAvatarsPerRow(8);
      else setAvatarsPerRow(6);
    };
    window.addEventListener('resize', handleResize);
    window.addEventListener('swadeep_user_presets_updated', handleUpdate);
    window.addEventListener('swadeep_registered_users_updated', handleUsersUpdated);
    window.addEventListener('swadeep_reward_rules_updated', handleRewardRulesUpdated);
    return () => {
      unsubscribeGuests();
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('swadeep_user_presets_updated', handleUpdate);
      window.removeEventListener('swadeep_registered_users_updated', handleUsersUpdated);
      window.removeEventListener('swadeep_reward_rules_updated', handleRewardRulesUpdated);
    };
  }, []);

  // Automatically exclude any Guest whose 10-digit phone number belongs to a Registered User
  const registeredPhoneSet = useMemo(() => {
    const set = new Set<string>();
    for (const u of registeredUsers) {
      const p = normalizeTenDigitPhone(u.PHONE);
      if (p.length === 10) {
        set.add(p);
      }
    }
    return set;
  }, [registeredUsers]);

  const activeGuestUsers = useMemo(() => {
    return guestUsers.filter((g) => {
      const p = normalizeTenDigitPhone(g.phone || g.id);
      return p.length === 10 && !registeredPhoneSet.has(p);
    });
  }, [guestUsers, registeredPhoneSet]);

  const filteredGuestUsers = useMemo(() => {
    const q = guestSearchQuery.trim().toLowerCase();
    if (!q) return activeGuestUsers;
    return activeGuestUsers.filter((g) => {
      return (
        (g.name && g.name.toLowerCase().includes(q)) ||
        (g.phone && g.phone.includes(q)) ||
        (g.email && g.email.toLowerCase().includes(q)) ||
        (g.address && g.address.toLowerCase().includes(q))
      );
    });
  }, [activeGuestUsers, guestSearchQuery]);

  const handleCopyAllGuests = () => {
    if (activeGuestUsers.length === 0) return;
    triggerHaptic('selection');
    const items = activeGuestUsers
      .map((g) => (g.email ? `${g.name} (${g.phone} / ${g.email})` : `${g.name} (${g.phone})`))
      .join(', ');
    navigator.clipboard?.writeText(items);
    setCopiedAllGuests(true);
    setTimeout(() => setCopiedAllGuests(false), 2500);
  };

  const handleExportGuestsCsv = () => {
    if (activeGuestUsers.length === 0) return;
    triggerHaptic('selection');
    const headers = 'Phone,Latest Name,Latest Email,Latest Delivery Address,Total Orders,Last Order Date\n';
    const rows = activeGuestUsers
      .map(
        (g) =>
          `"${g.phone || ''}","${(g.name || '').replace(/"/g, '""')}","${(g.email || '').replace(/"/g, '""')}","${(g.address || '').replace(/"/g, '""')}","${g.totalOrders || 1}","${g.lastOrderDate || ''}"`
      )
      .join('\n');
    const blob = new Blob([headers + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `guest_users_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleDeleteGuestRecord = async (guest: GuestUserRecord) => {
    const phoneKey = guest.phone || guest.id;
    if (deletingGuestPhone !== phoneKey) {
      triggerHaptic('selection');
      setDeletingGuestPhone(phoneKey);
      return;
    }
    triggerHaptic('medium');
    try {
      await removeGuestByPhone(phoneKey);
      setGuestUsers((prev) => prev.filter((item) => item.phone !== phoneKey && item.id !== phoneKey));
      setDeletingGuestPhone(null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to delete guest record.');
    }
  };

  const handleClearAllGuests = async () => {
    triggerHaptic('medium');
    try {
      await clearAllCustomerEmails();
      setGuestUsers([]);
      setIsClearAllGuestsConfirmOpen(false);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to clear guest users.');
    }
  };

  const filteredUsers = useMemo(() => {
    return registeredUsers.filter((u) => {
      const effectiveRole: UserAccountRole = u.role || 'user';
      if (roleFilter !== 'all' && effectiveRole !== roleFilter) return false;
      if (!userSearchQuery.trim()) return true;
      const q = userSearchQuery.trim().toLowerCase();
      return (
        (u.NAME && u.NAME.toLowerCase().includes(q)) ||
        (u.EMAIL && u.EMAIL.toLowerCase().includes(q)) ||
        (u.PHONE && u.PHONE.includes(q)) ||
        (u.uid && u.uid.toLowerCase().includes(q)) ||
        (u.vehicleNumber && u.vehicleNumber.toLowerCase().includes(q)) ||
        (u['NEWEST ADDRESS'] && u['NEWEST ADDRESS'].toLowerCase().includes(q))
      );
    });
  }, [registeredUsers, userSearchQuery, roleFilter]);

  // Role counts
  const roleCounts = useMemo(() => {
    const counts: Record<'all' | UserAccountRole, number> = {
      all: registeredUsers.length,
      admin: 0,
      rider: 0,
      kitchen: 0,
      prep: 0,
      user: 0,
    };
    for (const u of registeredUsers) {
      const r: UserAccountRole = u.role || 'user';
      counts[r] = (counts[r] || 0) + 1;
    }
    return counts;
  }, [registeredUsers]);

  // Open Full-Screen iOS Add User Page (Default: nothing selected initially)
  const handleOpenAddUserScreen = () => {
    triggerHaptic('selection');
    setNewRole(null);
    setSelectedProfilePhoto('');
    setNewFullName('');
    setNewPhone('');
    setNewEmail('');
    setNewPassword('');
    setNewConfPassword('');
    setShowNewPassword(false);
    setShowNewConfPassword(false);
    setNewVehicleType('');
    setNewVehicleNumber('');
    setIsAvatarGridExpanded(false);
    setAddUserError(null);
    setIsAddUserOpen(true);
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  // Submit Full-Screen Add User
  const handleCreateUserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddUserError(null);

    if (!newRole) {
      setAddUserError('Please select a Role first.');
      return;
    }

    const cleanName = newFullName.trim();
    const cleanPhone = newPhone.trim();
    const cleanEmail = newEmail.trim();
    const cleanPass = newPassword.trim();
    const cleanConf = newConfPassword.trim();

    if (!cleanName) {
      setAddUserError('Please enter Full Name.');
      return;
    }
    if (!cleanPhone && !cleanEmail) {
      setAddUserError('Please enter Phone Number or Email ID.');
      return;
    }
    if (cleanPass.length < 6) {
      setAddUserError('Set Password must be at least 6 characters.');
      return;
    }
    if (cleanPass !== cleanConf) {
      setAddUserError('Set Password and Confirm Password do not match.');
      return;
    }
    if (newRole === 'rider' && !newVehicleType.trim()) {
      setAddUserError('Please specify Vehicle Type.');
      return;
    }

    setIsCreatingUser(true);
    triggerHaptic('medium');

    try {
      const created = await adminCreateRoleAccount({
        role: newRole,
        name: cleanName,
        phone: cleanPhone,
        email: cleanEmail,
        password: cleanPass,
        profilePhoto: selectedProfilePhoto || presets.profilePhotos[0] || '',
        vehicleType: newRole === 'rider' ? newVehicleType : undefined,
        vehicleNumber: newRole === 'rider' ? newVehicleNumber : undefined,
      });

      setRegisteredUsers((prev) => [created, ...prev.filter((u) => u.uid !== created.uid)]);
      setIsAddUserOpen(false);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 2500);
      triggerHaptic('success');
    } catch (err: any) {
      setAddUserError(err?.message || 'Failed to create user account.');
      triggerHaptic('warning');
    } finally {
      setIsCreatingUser(false);
    }
  };

  // Open Staff Reset Password Modal (Strictly for Rider, Kitchen, Prep)
  const handleOpenResetStaffPassword = (u: CustomerProfileData) => {
    triggerHaptic('selection');
    setResetTargetStaff(u);
    setNewStaffPasswordInput('');
    setShowNewStaffPassword(false);
    setResetStaffError(null);
    setResetStaffSuccess(null);
  };

  const handleSetNewStaffPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTargetStaff) return;
    const clean = newStaffPasswordInput.trim();
    if (clean.length < 6) {
      setResetStaffError('New password must be at least 6 characters.');
      return;
    }

    setIsResettingStaffPassword(true);
    setResetStaffError(null);
    setResetStaffSuccess(null);
    try {
      await adminResetStaffPassword(resetTargetStaff, clean);
      setNewStaffPasswordInput('');
      setResetStaffSuccess('Temporary password updated in Firebase Auth.');
      triggerHaptic('success');
    } catch (err: any) {
      setResetStaffError(err?.message || 'Failed to reset staff password.');
      triggerHaptic('warning');
    } finally {
      setIsResettingStaffPassword(false);
    }
  };

  const handleTriggerStaffResetEmail = async () => {
    if (!resetTargetStaff) return;
    setIsResettingStaffPassword(true);
    setResetStaffError(null);
    setResetStaffSuccess(null);
    try {
      await adminSendStaffPasswordResetEmail(resetTargetStaff);
      setResetStaffSuccess(`Password reset email sent to ${resetTargetStaff.EMAIL}.`);
      triggerHaptic('success');
    } catch (err: any) {
      setResetStaffError(err?.message || 'Failed to send password reset email.');
      triggerHaptic('warning');
    } finally {
      setIsResettingStaffPassword(false);
    }
  };

  const handleDeleteUserAccount = async (u: CustomerProfileData) => {
    if (deletingUid !== u.uid) {
      triggerHaptic('selection');
      setDeletingUid(u.uid);
      return;
    }
    triggerHaptic('medium');
    try {
      await adminDeleteRegisteredUser(u.uid);
      setRegisteredUsers((prev) => prev.filter((item) => item.uid !== u.uid));
      setDeletingUid(null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to delete user.');
    }
  };

  const handleUploadPhotos = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setErrorMsg(null);
    const availableSlots = 50 - presets.profilePhotos.length;
    if (availableSlots <= 0) {
      setErrorMsg('Maximum limit of 50 preset profile photos reached.');
      return;
    }

    const filesToProcess = Array.from(files).slice(0, availableSlots);
    setIsSaving(true);
    triggerHaptic('medium');

    try {
      const newAvatars: string[] = [];
      for (const file of filesToProcess) {
        if (!file.type.startsWith('image/')) continue;
        const compressed = await compressImageFile(file, 256, 0.7);
        newAvatars.push(compressed);
      }

      if (newAvatars.length > 0) {
        const updatedList = [...presets.profilePhotos, ...newAvatars].slice(0, 50);
        const nextPresets: UserPresetsData = {
          ...presets,
          profilePhotos: updatedList,
        };
        setPresets(nextPresets);
        await saveUserPresets(nextPresets);
        setSaveSuccess(true);
        setTimeout(() => setSaveSuccess(false), 2500);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to process images.');
    } finally {
      setIsSaving(false);
      if (photoInputRef.current) photoInputRef.current.value = '';
    }
  };

  const handleUploadBanners = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setErrorMsg(null);
    const availableSlots = 50 - presets.profileBanners.length;
    if (availableSlots <= 0) {
      setErrorMsg('Maximum limit of 50 preset profile banners reached.');
      return;
    }

    const filesToProcess = Array.from(files).slice(0, availableSlots);
    setIsSaving(true);
    triggerHaptic('medium');

    try {
      const newBanners: string[] = [];
      for (const file of filesToProcess) {
        if (!file.type.startsWith('image/')) continue;
        const compressed = await compressImageFile(file, 1200, 0.7);
        newBanners.push(compressed);
      }

      if (newBanners.length > 0) {
        const updatedList = [...presets.profileBanners, ...newBanners].slice(0, 50);
        const nextPresets: UserPresetsData = {
          ...presets,
          profileBanners: updatedList,
        };
        setPresets(nextPresets);
        await saveUserPresets(nextPresets);
        setSaveSuccess(true);
        setTimeout(() => setSaveSuccess(false), 2500);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to process banners.');
    } finally {
      setIsSaving(false);
      if (bannerInputRef.current) bannerInputRef.current.value = '';
    }
  };

  const handleDeletePhoto = async (index: number) => {
    triggerHaptic('light');
    const updated = presets.profilePhotos.filter((_, idx) => idx !== index);
    const nextPresets: UserPresetsData = {
      ...presets,
      profilePhotos: updated,
    };
    setPresets(nextPresets);
    await saveUserPresets(nextPresets);
  };

  const handleDeleteBanner = async (index: number) => {
    triggerHaptic('light');
    const updated = presets.profileBanners.filter((_, idx) => idx !== index);
    const nextPresets: UserPresetsData = {
      ...presets,
      profileBanners: updated,
    };
    setPresets(nextPresets);
    await saveUserPresets(nextPresets);
  };

  const handleRestoreDefaultAvatars = async () => {
    triggerHaptic('selection');
    const nextPresets: UserPresetsData = {
      ...presets,
      profilePhotos: DEFAULT_AVATARS,
    };
    setPresets(nextPresets);
    await saveUserPresets(nextPresets);
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2500);
  };

  const handleRestoreDefaultBanners = async () => {
    triggerHaptic('selection');
    const nextPresets: UserPresetsData = {
      ...presets,
      profileBanners: DEFAULT_BANNERS,
    };
    setPresets(nextPresets);
    await saveUserPresets(nextPresets);
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2500);
  };

  const getRoleBadgeMeta = (role?: UserAccountRole) => {
    const found = ROLE_OPTIONS.find((r) => r.value === (role || 'user'));
    return found || ROLE_OPTIONS[0];
  };

  // Open Global Reward Rules Configuration Modal
  const handleOpenRewardRulesModal = () => {
    triggerHaptic('selection');
    setRewardRulesForm(getRewardRules());
    setIsRewardRulesModalOpen(true);
  };

  // Save Global Reward Rules Configuration
  const handleSaveRewardRulesSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingRewardRules(true);
    triggerHaptic('medium');
    try {
      const saved = await saveRewardRules(rewardRulesForm);
      setRewardRulesForm(saved);
      setIsRewardRulesModalOpen(false);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 2500);
      triggerHaptic('success');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save reward rules.');
      triggerHaptic('warning');
    } finally {
      setIsSavingRewardRules(false);
    }
  };

  // Open Manage User Coins Modal
  const handleOpenManageCoinsModal = (u: CustomerProfileData) => {
    triggerHaptic('selection');
    setCoinTargetUser(u);
    setCoinAdjustMode('add');
    setCoinAdjustAmount('50');
    setCoinAdjustReason('');
    setCoinAdjustError(null);
  };

  // Submit Admin Coin Adjustment (+Add / -Deduct)
  const handleAdjustUserCoinsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!coinTargetUser) return;
    setCoinAdjustError(null);

    const parsedAmt = Math.floor(Number(coinAdjustAmount) || 0);
    if (parsedAmt <= 0) {
      setCoinAdjustError('Please enter a valid coin amount greater than 0.');
      return;
    }

    const delta = coinAdjustMode === 'add' ? parsedAmt : -parsedAmt;
    const cleanReason =
      coinAdjustReason.trim() ||
      (coinAdjustMode === 'add' ? 'Admin Bonus Coins' : 'Admin Coin Deduction');

    setIsAdjustingCoins(true);
    triggerHaptic('medium');
    try {
      const updatedUser = await adminAdjustUserCoins({
        user: coinTargetUser,
        deltaPoints: delta,
        note: cleanReason,
        type: 'ADMIN_ADJUST',
      });
      setCoinTargetUser(updatedUser);
      setRegisteredUsers((prev) =>
        prev.map((item) => (item.uid === updatedUser.uid ? updatedUser : item))
      );
      setCoinAdjustReason('');
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 2500);
      triggerHaptic('success');
    } catch (err: any) {
      setCoinAdjustError(err?.message || 'Failed to update user coins.');
      triggerHaptic('warning');
    } finally {
      setIsAdjustingCoins(false);
    }
  };

  // ============================================================================
  // FULL-SCREEN iOS STANDARD ADD USER PAGE (NO POPUP, NO BLACK SVG BG, NO TOP LABELS, NO SUBTITLES)
  // ============================================================================
  if (isAddUserOpen) {
    return (
      <div
        className="fixed inset-0 z-[120] w-full min-h-screen bg-[#FFFFFF] overflow-y-auto animate-fadeIn select-none"
        id="ios-fullscreen-add-user-section"
      >
        <style>{`
          #ios-fullscreen-add-user-section .ios-soft-box {
            border-radius: 16px !important;
          }
          #ios-fullscreen-add-user-section .ios-soft-icon {
            border-radius: 10px !important;
          }
          #ios-fullscreen-add-user-section select.apple-unified-select {
            background-color: transparent !important;
            border: none !important;
            box-shadow: none !important;
            outline: none !important;
            padding: 0 !important;
            margin: 0 !important;
            border-radius: 0 !important;
            font-size: 15px !important;
            font-weight: 500 !important;
            color: #1D1D1F !important;
            appearance: none !important;
            -webkit-appearance: none !important;
          }
          #ios-fullscreen-add-user-section select.apple-unified-select.is-placeholder {
            color: #8E8E93 !important;
          }
          #ios-fullscreen-add-user-section select.apple-unified-select option {
            color: #1D1D1F !important;
            background-color: #FFFFFF !important;
          }
        `}</style>

        {/* Full-Screen Sticky Top iOS Navigation Bar (Never clips at top) */}
        <div className="sticky top-0 z-20 bg-[#FFFFFF] border-b border-[#E5E5EA] px-4 sm:px-8 py-3.5 flex items-center justify-between">
          <button
            type="button"
            disabled={isCreatingUser}
            onClick={() => {
              triggerHaptic('selection');
              setIsAddUserOpen(false);
            }}
            className="inline-flex items-center gap-1.5 text-[#007AFF] hover:opacity-80 font-semibold text-[15px] active:scale-95 transition-all cursor-pointer"
            id="add-user-back-btn"
          >
            <ArrowLeft className="w-4 h-4 stroke-[2.2]" />
            <span>Back</span>
          </button>

          <h2 className="text-[16px] font-bold text-[#1D1D1F] tracking-[-0.01em]">
            Add User
          </h2>

          <div className="ios-soft-icon w-8 h-8 rounded-[10px] bg-[#007AFF]/10 text-[#007AFF] flex items-center justify-center">
            <UserPlus className="w-4 h-4 stroke-[2]" />
          </div>
        </div>

        {/* Full-Screen Body Content — No Floating Cards */}
        <div className="w-full max-w-4xl mx-auto px-4 sm:px-8 py-5 space-y-6 pb-16">
          {/* Step 1: Role Selection (Full-width, never squished, soft corners) */}
          <div className="grid grid-cols-5 gap-2 sm:gap-3 w-full">
            {ROLE_OPTIONS.map((opt) => {
              const active = newRole === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    setNewRole(opt.value);
                    setAddUserError(null);
                  }}
                  className={`ios-soft-box py-2.5 sm:py-3.5 px-1 sm:px-3 rounded-[16px] border transition-all cursor-pointer flex flex-col items-center justify-center gap-1.5 min-w-0 ${
                    active
                      ? 'bg-[#007AFF]/10 text-[#007AFF] border-[#007AFF]'
                      : 'bg-[#F8F9FA] text-[#48484A] border-[#E5E5EA] hover:bg-[#F2F2F7]'
                  }`}
                >
                  <div
                    className={`ios-soft-icon w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 transition-colors ${
                      active
                        ? 'bg-[#007AFF]/15 text-[#007AFF]'
                        : 'bg-[#FFFFFF] text-[#48484A] border border-[#E5E5EA]'
                    }`}
                  >
                    {opt.value === 'user' && <User className="w-4 h-4 stroke-[2]" />}
                    {opt.value === 'admin' && <ShieldCheck className="w-4 h-4 stroke-[2]" />}
                    {opt.value === 'rider' && <Bike className="w-4 h-4 stroke-[2]" />}
                    {opt.value === 'kitchen' && <ChefHat className="w-4 h-4 stroke-[2]" />}
                    {opt.value === 'prep' && <PackageCheck className="w-4 h-4 stroke-[2]" />}
                  </div>
                  <span
                    className="font-bold tracking-tight leading-none truncate w-full text-center"
                    style={{ fontSize: '11px' }}
                  >
                    {opt.label}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Step 2: Only visible AFTER a role is selected */}
          {newRole !== null && (
            <form onSubmit={handleCreateUserSubmit} className="space-y-5 animate-fadeIn">
              {/* Pre-Uploaded Profile Photo (DP) Picker — 1 Row by default (6 on mobile / screen-based on larger screens) + Down Arrow to Expand */}
              <div className="py-3 border-y border-[#E5E5EA] space-y-2.5">
                <div className="grid grid-cols-6 sm:grid-cols-8 md:grid-cols-10 lg:grid-cols-12 gap-2.5 sm:gap-3 w-full items-center justify-items-center">
                  {(() => {
                    const allPhotos = presets.profilePhotos;
                    let visiblePhotos = isAvatarGridExpanded
                      ? allPhotos
                      : allPhotos.slice(0, avatarsPerRow);

                    if (
                      !isAvatarGridExpanded &&
                      selectedProfilePhoto &&
                      allPhotos.includes(selectedProfilePhoto) &&
                      !visiblePhotos.includes(selectedProfilePhoto)
                    ) {
                      visiblePhotos = [
                        ...visiblePhotos.slice(0, Math.max(0, avatarsPerRow - 1)),
                        selectedProfilePhoto,
                      ];
                    }

                    return visiblePhotos.map((photoUrl, idx) => {
                      const isSelected = selectedProfilePhoto === photoUrl;
                      return (
                        <button
                          key={photoUrl + idx}
                          type="button"
                          onClick={() => {
                            triggerHaptic('selection');
                            setSelectedProfilePhoto(
                              selectedProfilePhoto === photoUrl ? '' : photoUrl
                            );
                          }}
                          className={`relative w-11 h-11 sm:w-12 sm:h-12 rounded-full shrink-0 p-0.5 transition-all cursor-pointer ${
                            isSelected
                              ? 'ring-2 ring-[#007AFF] ring-offset-1 bg-[#007AFF]/10 scale-105'
                              : 'opacity-90 hover:opacity-100 border border-[#E5E5EA]'
                          }`}
                        >
                          <img
                            src={photoUrl}
                            alt={`DP ${idx + 1}`}
                            className="w-full h-full object-contain rounded-full bg-white"
                          />
                          {isSelected && (
                            <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-[#007AFF] text-white flex items-center justify-center">
                              <Check className="w-2 h-2 stroke-[3]" />
                            </span>
                          )}
                        </button>
                      );
                    });
                  })()}
                </div>

                {presets.profilePhotos.length > avatarsPerRow && (
                  <div className="flex justify-center pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('selection');
                        setIsAvatarGridExpanded((prev) => !prev);
                      }}
                      className="w-9 h-6 rounded-full bg-[#F2F2F7] hover:bg-[#E5E5EA] border border-[#E5E5EA] text-[#48484A] flex items-center justify-center transition-all cursor-pointer active:scale-95"
                      aria-label={isAvatarGridExpanded ? 'Collapse profile photos' : 'Expand profile photos'}
                    >
                      <ChevronDown
                        className={`w-4 h-4 stroke-[2.2] transition-transform duration-200 ${
                          isAvatarGridExpanded ? 'rotate-180 text-[#007AFF]' : ''
                        }`}
                      />
                    </button>
                  </div>
                )}
              </div>

              {/* UNIFIED SOFT-CORNER iOS INPUT BOXES — Single clean box, NO inner input outline, SVG on left, input immediately on right */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {/* Unified Box 1: Full Name */}
                <div className="ios-soft-box sm:col-span-2 bg-[#FFFFFF] border border-[#D1D1D6] rounded-[16px] px-3.5 h-[54px] flex items-center gap-3 focus-within:border-[#007AFF] transition-all">
                  <div className="ios-soft-icon w-8 h-8 rounded-[10px] bg-[#007AFF]/10 text-[#007AFF] flex items-center justify-center shrink-0">
                    <User className="w-4 h-4 stroke-[2.2]" />
                  </div>
                  <input
                    type="text"
                    required
                    value={newFullName}
                    onChange={(e) => setNewFullName(e.target.value)}
                    placeholder="Full Name"
                    style={{ border: 'none', outline: 'none', boxShadow: 'none', background: 'transparent' }}
                    className="apple-stepper-input flex-1 h-full bg-transparent text-[15px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                  />
                </div>

                {/* Unified Box 2: Phone Number */}
                <div className="ios-soft-box bg-[#FFFFFF] border border-[#D1D1D6] rounded-[16px] px-3.5 h-[54px] flex items-center gap-3 focus-within:border-[#007AFF] transition-all">
                  <div className="ios-soft-icon w-8 h-8 rounded-[10px] bg-[#34C759]/10 text-[#248A3D] flex items-center justify-center shrink-0">
                    <Phone className="w-4 h-4 stroke-[2.2]" />
                  </div>
                  <input
                    type="tel"
                    inputMode="numeric"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="Phone Number"
                    style={{ border: 'none', outline: 'none', boxShadow: 'none', background: 'transparent' }}
                    className="apple-stepper-input flex-1 h-full bg-transparent text-[15px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                  />
                </div>

                {/* Unified Box 3: Email ID */}
                <div className="ios-soft-box bg-[#FFFFFF] border border-[#D1D1D6] rounded-[16px] px-3.5 h-[54px] flex items-center gap-3 focus-within:border-[#007AFF] transition-all">
                  <div className="ios-soft-icon w-8 h-8 rounded-[10px] bg-[#5856D6]/10 text-[#5856D6] flex items-center justify-center shrink-0">
                    <Mail className="w-4 h-4 stroke-[2.2]" />
                  </div>
                  <input
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="Email ID"
                    style={{ border: 'none', outline: 'none', boxShadow: 'none', background: 'transparent' }}
                    className="apple-stepper-input flex-1 h-full bg-transparent text-[15px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                  />
                </div>

                {/* Conditional Rider Fields: Default Dropdown for Vehicle Type (Default Empty) & Vehicle Number */}
                {newRole === 'rider' && (
                  <>
                    <div className="ios-soft-box bg-[#FFFFFF] border border-[#D1D1D6] rounded-[16px] px-3.5 h-[54px] flex items-center gap-3 focus-within:border-[#007AFF] transition-all">
                      <div className="ios-soft-icon w-8 h-8 rounded-[10px] bg-[#FF9500]/15 text-[#C93400] flex items-center justify-center shrink-0">
                        <Bike className="w-4 h-4 stroke-[2.2]" />
                      </div>
                      <select
                        value={newVehicleType}
                        onChange={(e) => {
                          triggerHaptic('selection');
                          setNewVehicleType(e.target.value);
                        }}
                        className={`apple-unified-select flex-1 h-full w-full bg-transparent cursor-pointer focus:outline-none ${
                          !newVehicleType ? 'is-placeholder' : ''
                        }`}
                      >
                        <option value="" disabled>
                          Vehicle Type
                        </option>
                        {VEHICLE_TYPE_PRESETS.map((vType) => (
                          <option key={vType} value={vType}>
                            {vType}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="w-4 h-4 text-[#8E8E93] pointer-events-none shrink-0" />
                    </div>

                    <div className="ios-soft-box bg-[#FFFFFF] border border-[#D1D1D6] rounded-[16px] px-3.5 h-[54px] flex items-center gap-3 focus-within:border-[#007AFF] transition-all">
                      <div className="ios-soft-icon w-8 h-8 rounded-[10px] bg-[#FF9500]/15 text-[#C93400] flex items-center justify-center shrink-0">
                        <Bike className="w-4 h-4 stroke-[2.2]" />
                      </div>
                      <input
                        type="text"
                        value={newVehicleNumber}
                        onChange={(e) => setNewVehicleNumber(e.target.value.toUpperCase())}
                        placeholder="Vehicle Number (e.g. BR 01 AB 1234)"
                        style={{ border: 'none', outline: 'none', boxShadow: 'none', background: 'transparent' }}
                        className="apple-stepper-input flex-1 h-full bg-transparent text-[15px] font-mono font-bold uppercase tracking-wider text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                      />
                    </div>
                  </>
                )}

                {/* Unified Box 4: Set Password */}
                <div className="ios-soft-box bg-[#FFFFFF] border border-[#D1D1D6] rounded-[16px] px-3.5 h-[54px] flex items-center gap-3 focus-within:border-[#007AFF] transition-all">
                  <div className="ios-soft-icon w-8 h-8 rounded-[10px] bg-[#007AFF]/10 text-[#007AFF] flex items-center justify-center shrink-0">
                    <Lock className="w-4 h-4 stroke-[2.2]" />
                  </div>
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Set Password"
                    style={{ border: 'none', outline: 'none', boxShadow: 'none', background: 'transparent' }}
                    className="apple-stepper-input flex-1 h-full bg-transparent text-[15px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((p) => !p)}
                    className="p-1.5 text-[#8E8E93] hover:text-[#007AFF] cursor-pointer shrink-0 rounded-[8px] hover:bg-[#F2F2F7] transition-colors"
                  >
                    {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {/* Unified Box 5: Confirm Password */}
                <div className="ios-soft-box bg-[#FFFFFF] border border-[#D1D1D6] rounded-[16px] px-3.5 h-[54px] flex items-center gap-3 focus-within:border-[#007AFF] transition-all">
                  <div className="ios-soft-icon w-8 h-8 rounded-[10px] bg-[#007AFF]/10 text-[#007AFF] flex items-center justify-center shrink-0">
                    <Lock className="w-4 h-4 stroke-[2.2]" />
                  </div>
                  <input
                    type={showNewConfPassword ? 'text' : 'password'}
                    required
                    value={newConfPassword}
                    onChange={(e) => setNewConfPassword(e.target.value)}
                    placeholder="Confirm Password"
                    style={{ border: 'none', outline: 'none', boxShadow: 'none', background: 'transparent' }}
                    className="apple-stepper-input flex-1 h-full bg-transparent text-[15px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewConfPassword((p) => !p)}
                    className="p-1.5 text-[#8E8E93] hover:text-[#007AFF] cursor-pointer shrink-0 rounded-[8px] hover:bg-[#F2F2F7] transition-colors"
                  >
                    {showNewConfPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {addUserError && (
                <div className="ios-soft-box bg-[#FF3B30]/10 border border-[#FF3B30]/25 rounded-[16px] p-3.5 text-xs font-semibold text-[#D70015] flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{addUserError}</span>
                </div>
              )}

              {/* iOS Standard Primary Action Bar */}
              <div className="flex items-center gap-3 pt-2">
                <button
                  type="button"
                  disabled={isCreatingUser}
                  onClick={() => setIsAddUserOpen(false)}
                  className="ios-soft-box flex-1 py-3.5 rounded-[16px] bg-[#F2F2F7] hover:bg-[#E5E5EA] border border-[#E5E5EA] text-[14px] font-semibold text-[#1D1D1F] transition-all cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isCreatingUser}
                  className="ios-soft-box flex-2 py-3.5 px-6 rounded-[16px] bg-[#007AFF] hover:bg-[#0066D6] active:scale-[0.99] text-white text-[14px] font-bold flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50"
                >
                  {isCreatingUser ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Creating...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4 stroke-[2.5]" />
                      <span>Create {newRole.toUpperCase()} Account</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Navigation & Sub-Tabs (No Subtitles, No Black SVG Backgrounds) */}
      <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[16px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#F2F2F7]">
          <div className="flex items-center gap-2">
            <h2 className="text-[20px] font-bold text-[#1D1D1F] tracking-[-0.015em]">
              Users &amp; Media
            </h2>
          </div>

          <div className="flex items-center gap-2">
            {saveSuccess && (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#248A3D] bg-[#34C759]/10 border border-[#34C759]/25 px-2.5 py-1 rounded-[8px]">
                <Check className="w-3.5 h-3.5" />
                Synced
              </span>
            )}
            {isSaving && (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#007AFF] bg-[#007AFF]/10 border border-[#007AFF]/25 px-2.5 py-1 rounded-[8px]">
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                Saving...
              </span>
            )}
            <button
              type="button"
              onClick={handleOpenRewardRulesModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] bg-amber-50 hover:bg-amber-100 active:scale-95 text-amber-800 border border-amber-200/80 font-bold text-xs shadow-2xs transition-all cursor-pointer"
              id="admin-reward-rules-btn"
            >
              <GBCoin className="w-[18px] h-[18px] object-contain inline-block shrink-0" />
              <span>GB Coin</span>
            </button>
            <button
              type="button"
              onClick={handleOpenAddUserScreen}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] bg-[#007AFF] hover:bg-[#0066D6] active:scale-95 text-white font-bold text-xs shadow-xs transition-all cursor-pointer"
              id="admin-add-user-btn"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>+ Add User</span>
            </button>
          </div>
        </div>

        {/* Sub-Tabs Switcher (iOS Segmented Style, Zero Black Backgrounds) */}
        <div className="flex items-center gap-2 pt-4 flex-wrap">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              setUserSubTab('directory');
            }}
            className={`flex items-center gap-2 px-4 py-2 rounded-[10px] text-xs font-bold transition-all cursor-pointer ${
              userSubTab === 'directory'
                ? 'bg-[#007AFF]/10 text-[#007AFF] border border-[#007AFF]/30 shadow-2xs'
                : 'bg-[#F2F2F7] text-[#48484A] hover:bg-[#E5E5EA] hover:text-[#1D1D1F]'
            }`}
            id="user-subtab-registered-btn"
          >
            <Users className="w-4 h-4" />
            <span>Registered Users</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] tabular-nums ${
                userSubTab === 'directory'
                  ? 'bg-[#007AFF]/15 text-[#007AFF]'
                  : 'bg-black/5 text-[#1D1D1F]'
              }`}
            >
              {registeredUsers.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              setUserSubTab('guest');
            }}
            className={`flex items-center gap-2 px-4 py-2 rounded-[10px] text-xs font-bold transition-all cursor-pointer ${
              userSubTab === 'guest'
                ? 'bg-[#007AFF]/10 text-[#007AFF] border border-[#007AFF]/30 shadow-2xs'
                : 'bg-[#F2F2F7] text-[#48484A] hover:bg-[#E5E5EA] hover:text-[#1D1D1F]'
            }`}
            id="user-subtab-guest-btn"
          >
            <User className="w-4 h-4" />
            <span>Guest</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] tabular-nums ${
                userSubTab === 'guest'
                  ? 'bg-[#007AFF]/15 text-[#007AFF]'
                  : 'bg-black/5 text-[#1D1D1F]'
              }`}
            >
              {activeGuestUsers.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              setUserSubTab('presets');
            }}
            className={`flex items-center gap-2 px-4 py-2 rounded-[10px] text-xs font-bold transition-all cursor-pointer ${
              userSubTab === 'presets'
                ? 'bg-[#007AFF]/10 text-[#007AFF] border border-[#007AFF]/30 shadow-2xs'
                : 'bg-[#F2F2F7] text-[#48484A] hover:bg-[#E5E5EA] hover:text-[#1D1D1F]'
            }`}
            id="user-subtab-presets-btn"
          >
            <Sparkles className="w-4 h-4" />
            <span>Preset Media</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] tabular-nums ${
                userSubTab === 'presets'
                  ? 'bg-[#007AFF]/15 text-[#007AFF]'
                  : 'bg-black/5 text-[#1D1D1F]'
              }`}
            >
              {presets.profilePhotos.length + presets.profileBanners.length}
            </span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="bg-[#FF3B30]/10 border border-[#FF3B30]/25 rounded-[12px] p-3 text-xs font-semibold text-[#D70015] flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* SUB-TAB 1: REGISTERED USERS DIRECTORY */}
      {userSubTab === 'directory' && (
        <div className="space-y-4">
          {/* Role Breakdown Stat Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[14px] p-3 shadow-2xs">
              <span className="text-[10px] font-bold text-[#86868B] uppercase tracking-wider block">
                Total Users
              </span>
              <span className="text-[20px] font-black text-[#1D1D1F] tabular-nums mt-0.5 block">
                {roleCounts.all}
              </span>
            </div>
            <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[14px] p-3 shadow-2xs">
              <span className="text-[10px] font-bold text-[#5856D6] uppercase tracking-wider block">
                Admins
              </span>
              <span className="text-[20px] font-black text-[#5856D6] tabular-nums mt-0.5 block">
                {roleCounts.admin}
              </span>
            </div>
            <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[14px] p-3 shadow-2xs">
              <span className="text-[10px] font-bold text-[#C93400] uppercase tracking-wider block">
                Riders
              </span>
              <span className="text-[20px] font-black text-[#C93400] tabular-nums mt-0.5 block">
                {roleCounts.rider}
              </span>
            </div>
            <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[14px] p-3 shadow-2xs">
              <span className="text-[10px] font-bold text-[#D70015] uppercase tracking-wider block">
                Kitchen &amp; Prep
              </span>
              <span className="text-[20px] font-black text-[#D70015] tabular-nums mt-0.5 block">
                {roleCounts.kitchen + roleCounts.prep}
              </span>
            </div>
            <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[14px] p-3 shadow-2xs col-span-2 sm:col-span-1">
              <span className="text-[10px] font-bold text-[#007AFF] uppercase tracking-wider block">
                Customers
              </span>
              <span className="text-[20px] font-black text-[#007AFF] tabular-nums mt-0.5 block">
                {roleCounts.user}
              </span>
            </div>
          </div>

          {/* Search & Filter Toolbar */}
          <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[16px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#86868B] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={userSearchQuery}
                onChange={(e) => setUserSearchQuery(e.target.value)}
                placeholder="Search by name, phone, email, vehicle number, UID..."
                className="w-full pl-9 pr-8 py-2 rounded-[10px] bg-[#F2F2F7] border border-[#E5E5EA] text-xs text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:ring-2 focus:ring-[#007AFF]/25 focus:border-[#007AFF] transition-all"
              />
              {userSearchQuery && (
                <button
                  type="button"
                  onClick={() => setUserSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#86868B] hover:text-[#1D1D1F]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 overflow-x-auto pb-1 lg:pb-0">
              {/* Role filter pills */}
              <div className="flex items-center bg-[#F2F2F7] p-0.5 rounded-[10px] border border-[#E5E5EA] shrink-0">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'admin', label: 'Admins' },
                    { id: 'rider', label: 'Riders' },
                    { id: 'kitchen', label: 'Kitchen' },
                    { id: 'prep', label: 'Prep' },
                    { id: 'user', label: 'Customers' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setRoleFilter(tab.id);
                    }}
                    className={`px-2.5 py-1.5 rounded-[8px] text-[11px] font-bold transition-all cursor-pointer ${
                      roleFilter === tab.id
                        ? 'bg-white text-[#1D1D1F] shadow-xs'
                        : 'text-[#86868B] hover:text-[#1D1D1F]'
                    }`}
                  >
                    {tab.label} ({roleCounts[tab.id] ?? 0})
                  </button>
                ))}
              </div>

              {/* Refresh button */}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('medium');
                  loadRegisteredUsers();
                }}
                disabled={isLoadingUsers}
                className="flex items-center gap-1.5 px-3 py-2 rounded-[10px] bg-[#F2F2F7] hover:bg-[#E5E5EA] text-xs font-bold text-[#1D1D1F] border border-[#E5E5EA] transition-all shrink-0 cursor-pointer disabled:opacity-50"
                title="Refresh user list from Firestore"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingUsers ? 'animate-spin text-[#007AFF]' : ''}`} />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            </div>
          </div>

          {/* User Cards Grid */}
          {isLoadingUsers ? (
            <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[16px] p-12 text-center shadow-xs">
              <RefreshCw className="w-6 h-6 animate-spin text-[#007AFF] mx-auto mb-3" />
              <p className="text-xs font-bold text-[#1D1D1F]">Loading registered users...</p>
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[16px] p-12 text-center shadow-xs">
              <div className="w-12 h-12 rounded-full bg-[#F2F2F7] flex items-center justify-center mx-auto mb-3 text-[#86868B]">
                <Users className="w-6 h-6" />
              </div>
              <p className="text-sm font-bold text-[#1D1D1F]">No users found</p>
              {(userSearchQuery || roleFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setUserSearchQuery('');
                    setRoleFilter('all');
                  }}
                  className="mt-3 text-xs font-bold text-[#007AFF] hover:underline cursor-pointer"
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filteredUsers.map((u) => {
                const effectiveRole: UserAccountRole = u.role || 'user';
                const roleMeta = getRoleBadgeMeta(effectiveRole);
                const isAdmin = effectiveRole === 'admin';
                const avatar = u.profilePhoto || null;
                const displayName = u.NAME || 'Unnamed User';
                const initial = displayName.charAt(0).toUpperCase() || 'U';

                return (
                  <div
                    key={u.uid}
                    className={`bg-[#FFFFFF] border rounded-[16px] p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-all hover:shadow-md flex flex-col justify-between ${
                      isAdmin
                        ? 'border-[#5856D6]/30 bg-gradient-to-br from-white via-white to-[#5856D6]/5'
                        : 'border-[#E5E5EA]'
                    }`}
                  >
                    <div className="flex items-start gap-3.5">
                      {/* Avatar */}
                      <div className="relative shrink-0">
                        {avatar ? (
                          <img
                            src={avatar}
                            alt={displayName}
                            className="w-13 h-13 rounded-[14px] object-cover border border-[#E5E5EA] shadow-xs"
                          />
                        ) : (
                          <div className="w-13 h-13 rounded-[14px] bg-[#007AFF]/10 text-[#007AFF] flex items-center justify-center font-bold text-lg shadow-xs">
                            {initial}
                          </div>
                        )}
                        {isAdmin && (
                          <div
                            className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-[#F2F2F7] text-[#5856D6] border-2 border-white flex items-center justify-center shadow-xs"
                            title="Admin Role"
                          >
                            <ShieldCheck className="w-3 h-3" />
                          </div>
                        )}
                      </div>

                      {/* Info */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <h4 className="text-[14px] font-bold text-[#1D1D1F] truncate">
                              {displayName}
                            </h4>
                            {u.phoneVerified && (
                              <span title="Verified Phone" className="inline-flex shrink-0">
                                <BadgeCheck className="w-4 h-4 text-[#34C759]" />
                              </span>
                            )}
                          </div>

                          <span
                            className={`px-2 py-0.5 rounded-[6px] text-[10px] font-extrabold tracking-wider uppercase border shrink-0 ${roleMeta.badgeClass}`}
                          >
                            {roleMeta.label}
                          </span>
                        </div>

                        {/* Phone */}
                        <div className="flex items-center gap-1.5 mt-1 text-[12px] text-[#48484A]">
                          <Phone className="w-3.5 h-3.5 text-[#86868B] shrink-0" />
                          {u.PHONE ? (
                            <span className="font-mono font-medium">{u.PHONE}</span>
                          ) : (
                            <span className="text-[#86868B] italic">No phone added</span>
                          )}
                          {u.phoneVerified && (
                            <span className="text-[10px] font-semibold text-[#248A3D] bg-[#34C759]/10 px-1.5 py-0.2 rounded-[4px]">
                              Verified
                            </span>
                          )}
                        </div>

                        {/* Email */}
                        <div className="flex items-center gap-1.5 mt-1 text-[12px] text-[#48484A] truncate">
                          <Mail className="w-3.5 h-3.5 text-[#86868B] shrink-0" />
                          <span className="truncate">{u.EMAIL || 'No email attached'}</span>
                        </div>

                        {/* Rider Vehicle Info */}
                        {effectiveRole === 'rider' && (u.vehicleType || u.vehicleNumber) && (
                          <div className="flex items-center gap-1.5 mt-1.5">
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#C93400] bg-[#FF9500]/10 border border-[#FF9500]/25 px-2 py-0.5 rounded-[6px]">
                              <Bike className="w-3 h-3" />
                              <span>{u.vehicleType || 'Bike'}</span>
                              {u.vehicleNumber && (
                                <span className="font-mono uppercase ml-1 px-1 bg-white/80 rounded text-[#1D1D1F]">
                                  {u.vehicleNumber}
                                </span>
                              )}
                            </span>
                          </div>
                        )}

                        {/* Address if present */}
                        {u['NEWEST ADDRESS'] && (
                          <div className="flex items-center gap-1.5 mt-1 text-[11px] text-[#86868B] truncate">
                            <MapPin className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{u['NEWEST ADDRESS']}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Bottom Card Actions Bar: View Screen + Key SVG Icon (Zero Black Background) + Delete */}
                    <div className="flex items-center justify-between gap-2 mt-3.5 pt-3 border-t border-[#F2F2F7]">
                      <div className="flex items-center gap-1.5 text-[10px] text-[#86868B] min-w-0">
                        <span className="font-mono truncate" title={`Firebase UID: ${u.uid}`}>
                          ID: {u.uid.slice(0, 8)}
                        </span>
                        {u.createdAt && (
                          <span className="hidden sm:inline-flex items-center gap-1 shrink-0">
                            • <Calendar className="w-2.5 h-2.5" />
                            {new Date(u.createdAt).toLocaleDateString()}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {/* Reset Password Button strictly for internal staff (Rider, Kitchen, Prep) */}
                        {(u.role === 'rider' || u.role === 'kitchen' || u.role === 'prep') && (
                          <button
                            type="button"
                            onClick={() => handleOpenResetStaffPassword(u)}
                            className="h-8 px-2.5 rounded-[9px] bg-[#F2F2F7] hover:bg-[#007AFF]/15 text-[#007AFF] border border-[#E5E5EA] flex items-center justify-center gap-1 text-[11px] font-bold transition-all active:scale-95 cursor-pointer"
                            title="Reset Staff Password"
                            aria-label="Reset Staff Password"
                          >
                            <Lock className="w-3 h-3 shrink-0" />
                            <span>Reset Password</span>
                          </button>
                        )}

                        {/* Manage User Coins Pill Button */}
                        <button
                          type="button"
                          onClick={() => handleOpenManageCoinsModal(u)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[9px] bg-amber-50 hover:bg-amber-100 active:scale-95 text-amber-800 border border-amber-200/80 font-bold text-[11px] shadow-2xs transition-all cursor-pointer tabular-nums"
                          title={`Manage ${displayName}'s Reward Coins`}
                        >
                          <GBCoin className="w-[18px] h-[18px] object-contain inline-block shrink-0" />
                          <span>{u.rewardPoints || 0} Coins</span>
                        </button>

                        {/* View Screen Button */}
                        {onPreviewUserScreen && (
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('selection');
                              onPreviewUserScreen(u);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] bg-[#007AFF] hover:bg-[#0066D6] active:scale-95 text-white font-bold text-[11px] shadow-2xs transition-all cursor-pointer"
                            title={`Preview ${displayName}'s live ${roleMeta.label} screen`}
                          >
                            <Monitor className="w-3.5 h-3.5" />
                            <span>View Screen</span>
                          </button>
                        )}

                        {/* Delete User Button */}
                        <button
                          type="button"
                          onClick={() => handleDeleteUserAccount(u)}
                          onBlur={() => {
                            if (deletingUid === u.uid) setDeletingUid(null);
                          }}
                          className={`px-2 py-1.5 rounded-[9px] text-[11px] font-bold border transition-all cursor-pointer flex items-center gap-1 ${
                            deletingUid === u.uid
                              ? 'bg-[#FF3B30] text-white border-[#FF3B30]'
                              : 'bg-[#F2F2F7] hover:bg-[#FF3B30]/10 text-[#86868B] hover:text-[#D70015] border-[#E5E5EA]'
                          }`}
                          title="Remove Account"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {deletingUid === u.uid && <span>Confirm</span>}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: GUEST USERS DIRECTORY (KEYED BY 10-DIGIT PHONE, LATEST NAME & ADDRESS ONLY) */}
      {userSubTab === 'guest' && (
        <div className="space-y-4">
          {/* Search & Actions Toolbar */}
          <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[16px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#86868B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={guestSearchQuery}
                onChange={(e) => setGuestSearchQuery(e.target.value)}
                placeholder="Search guest by latest name, 10-digit phone, email, or delivery address..."
                className="w-full pl-9 pr-8 py-2 rounded-[10px] bg-[#F2F2F7] border border-[#E5E5EA] text-xs text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:ring-2 focus:ring-[#007AFF]/25 focus:border-[#007AFF] transition-all"
                id="search-guest-users-input"
              />
              {guestSearchQuery && (
                <button
                  type="button"
                  onClick={() => setGuestSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#86868B] hover:text-[#1D1D1F] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={handleCopyAllGuests}
                disabled={activeGuestUsers.length === 0}
                className="flex items-center gap-1.5 px-3 py-2 rounded-[10px] bg-[#F2F2F7] hover:bg-[#E5E5EA] text-xs font-bold text-[#1D1D1F] border border-[#E5E5EA] transition-all cursor-pointer disabled:opacity-40"
                id="copy-all-guests-btn"
              >
                {copiedAllGuests ? (
                  <Check className="w-3.5 h-3.5 text-[#248A3D]" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-[#48484A]" />
                )}
                <span>{copiedAllGuests ? 'Copied' : 'Copy All'}</span>
              </button>

              <button
                type="button"
                onClick={handleExportGuestsCsv}
                disabled={activeGuestUsers.length === 0}
                className="flex items-center gap-1.5 px-3 py-2 rounded-[10px] bg-[#F2F2F7] hover:bg-[#E5E5EA] text-xs font-bold text-[#1D1D1F] border border-[#E5E5EA] transition-all cursor-pointer disabled:opacity-40"
                id="export-guests-csv-btn"
              >
                <Download className="w-3.5 h-3.5 text-[#48484A]" />
                <span>Export CSV</span>
              </button>

              {activeGuestUsers.length > 0 && (
                <button
                  type="button"
                  onClick={() => setIsClearAllGuestsConfirmOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-[10px] bg-[#F2F2F7] hover:bg-[#FF3B30]/10 text-xs font-bold text-[#D70015] border border-[#E5E5EA] transition-all cursor-pointer"
                  id="clear-all-guests-btn"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear All</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('medium');
                  loadGuestUsers(true);
                }}
                disabled={isLoadingGuests}
                className="flex items-center gap-1.5 px-3 py-2 rounded-[10px] bg-[#F2F2F7] hover:bg-[#E5E5EA] text-xs font-bold text-[#1D1D1F] border border-[#E5E5EA] transition-all cursor-pointer disabled:opacity-50"
                title="Refresh guest list from Firestore"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingGuests ? 'animate-spin text-[#007AFF]' : ''}`} />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            </div>
          </div>

          {/* Guest Cards Grid */}
          {isLoadingGuests ? (
            <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[16px] p-12 text-center shadow-xs">
              <RefreshCw className="w-6 h-6 animate-spin text-[#007AFF] mx-auto mb-3" />
              <p className="text-xs font-bold text-[#1D1D1F]">Loading guest users...</p>
            </div>
          ) : filteredGuestUsers.length === 0 ? (
            <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[16px] p-12 text-center shadow-xs">
              <div className="w-12 h-12 rounded-full bg-[#F2F2F7] flex items-center justify-center mx-auto mb-3 text-[#86868B]">
                <User className="w-6 h-6" />
              </div>
              <p className="text-sm font-bold text-[#1D1D1F]">No Guest Users Found</p>
              <p className="text-xs text-[#86868B] mt-1">
                Customers who order without an account appear here keyed by their 10-digit phone number.
              </p>
              {guestSearchQuery && (
                <button
                  type="button"
                  onClick={() => setGuestSearchQuery('')}
                  className="mt-3 text-xs font-bold text-[#007AFF] hover:underline cursor-pointer"
                >
                  Clear search
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filteredGuestUsers.map((guest) => {
                const phoneKey = guest.phone || guest.id;
                const displayName = guest.name || 'Guest Customer';
                const initial = displayName.charAt(0).toUpperCase() || 'G';

                return (
                  <div
                    key={phoneKey}
                    className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[16px] p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-all hover:shadow-md flex flex-col justify-between"
                  >
                    <div className="flex items-start gap-3.5">
                      {/* Initial Avatar */}
                      <div className="w-12 h-12 rounded-[14px] bg-[#007AFF]/10 text-[#007AFF] border border-[#007AFF]/20 flex items-center justify-center font-bold text-base shrink-0 shadow-2xs">
                        {initial}
                      </div>

                      {/* Main Info */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-[14px] font-bold text-[#1D1D1F] truncate">
                            {displayName}
                          </h4>

                          <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                            <span
                              className="px-2 py-0.5 rounded-[6px] text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200/80 tabular-nums"
                              title="Locked Coins — Automatically unlocked when this Guest registers or logs in with this 10-digit phone number"
                            >
                              🔒 {guest.pendingRewardPoints || 0} Locked Coins
                            </span>
                            <span className="px-2 py-0.5 rounded-[6px] text-[10px] font-bold text-[#48484A] bg-[#F2F2F7] border border-[#E5E5EA] tabular-nums">
                              {guest.totalOrders || 1} {Number(guest.totalOrders || 1) === 1 ? 'Order' : 'Orders'}
                            </span>
                            <span className="px-2 py-0.5 rounded-[6px] text-[10px] font-extrabold tracking-wider uppercase bg-[#FF9500]/12 text-[#C93400] border border-[#FF9500]/25">
                              GUEST
                            </span>
                          </div>
                        </div>

                        {/* 10-Digit Phone (Primary Key) */}
                        <div className="flex items-center gap-1.5 mt-1 text-[12px] text-[#48484A]">
                          <Phone className="w-3.5 h-3.5 text-[#86868B] shrink-0" />
                          <a
                            href={`tel:${phoneKey}`}
                            className="font-mono font-bold text-[#1D1D1F] hover:text-[#007AFF]"
                          >
                            {phoneKey}
                          </a>
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light');
                              navigator.clipboard?.writeText(phoneKey);
                              setCopiedGuestPhone(phoneKey);
                              setTimeout(() => setCopiedGuestPhone(null), 1800);
                            }}
                            className="p-0.5 rounded text-[#86868B] hover:text-[#007AFF] cursor-pointer"
                            title="Copy 10-digit phone number"
                          >
                            {copiedGuestPhone === phoneKey ? (
                              <Check className="w-3 h-3 text-[#248A3D]" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>

                        {/* Latest Email */}
                        {guest.email && (
                          <div className="flex items-center gap-1.5 mt-1 text-[12px] text-[#48484A] truncate">
                            <Mail className="w-3.5 h-3.5 text-[#86868B] shrink-0" />
                            <a
                              href={`mailto:${guest.email}`}
                              className="text-[#007AFF] hover:underline font-medium truncate"
                            >
                              {guest.email}
                            </a>
                          </div>
                        )}

                        {/* Latest Delivery Address */}
                        {guest.address && (
                          <div className="flex items-start gap-1.5 mt-2 p-2 rounded-[10px] bg-[#F9F9FB] border border-[#E5E5EA] text-[11px] text-[#48484A]">
                            <MapPin className="w-3.5 h-3.5 text-[#007AFF] shrink-0 mt-0.5" />
                            <span className="line-clamp-2 leading-snug font-medium">
                              {guest.address}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Footer Bar */}
                    <div className="flex items-center justify-between gap-2 mt-3.5 pt-2.5 border-t border-[#F2F2F7]">
                      <div className="flex items-center gap-1.5 text-[10px] text-[#86868B] min-w-0">
                        <span className="font-mono truncate">ID: {phoneKey}</span>
                        {guest.lastOrderDate && (
                          <span className="inline-flex items-center gap-1 shrink-0">
                            • <Calendar className="w-2.5 h-2.5" />
                            {new Date(guest.lastOrderDate).toLocaleDateString()}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {guest.email && (
                          <a
                            href={`mailto:${guest.email}`}
                            className="px-2.5 py-1 rounded-[8px] bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] text-[11px] font-bold border border-[#E5E5EA] transition-all"
                          >
                            Email
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDeleteGuestRecord(guest)}
                          onBlur={() => {
                            if (deletingGuestPhone === phoneKey) setDeletingGuestPhone(null);
                          }}
                          className={`px-2 py-1.5 rounded-[9px] text-[11px] font-bold border transition-all cursor-pointer flex items-center gap-1 ${
                            deletingGuestPhone === phoneKey
                              ? 'bg-[#FF3B30] text-white border-[#FF3B30]'
                              : 'bg-[#F2F2F7] hover:bg-[#FF3B30]/10 text-[#86868B] hover:text-[#D70015] border-[#E5E5EA]'
                          }`}
                          title="Delete Guest Record"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {deletingGuestPhone === phoneKey && <span>Confirm</span>}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Clear All Guests Confirmation Modal */}
          {isClearAllGuestsConfirmOpen && (
            <div className="fixed inset-0 z-50 bg-black/30 backdrop-blur-xs flex items-center justify-center p-4">
              <div className="bg-[#FFFFFF] rounded-[20px] border border-[#E5E5EA] shadow-2xl max-w-sm w-full p-5 space-y-4">
                <div className="space-y-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#D70015] block">
                    Confirm Clear All
                  </span>
                  <h3 className="font-bold text-[16px] text-[#1D1D1F]">
                    Clear All {activeGuestUsers.length} Guest Records?
                  </h3>
                  <p className="text-xs text-[#636366]">
                    This will permanently delete all guest customer records from Firestore.
                  </p>
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsClearAllGuestsConfirmOpen(false)}
                    className="flex-1 py-2 rounded-[10px] bg-[#F2F2F7] border border-[#E5E5EA] hover:bg-[#E5E5EA] text-[#1D1D1F] font-bold text-xs cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleClearAllGuests}
                    className="flex-1 py-2 rounded-[10px] bg-[#FF3B30] hover:bg-[#D70015] text-white font-bold text-xs cursor-pointer"
                  >
                    Clear All ({activeGuestUsers.length})
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 3: PRESET MEDIA (AVATARS & BANNERS) */}
      {userSubTab === 'presets' && (
        <div className="space-y-6">
          {/* SECTION 1: Preset Profile Photos Uploader (Max 50) */}
          <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[16px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#F2F2F7]">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-[10px] bg-[#007AFF]/10 text-[#007AFF] flex items-center justify-center shrink-0">
                  <Camera className="w-4 h-4" />
                </div>
                <h3 className="font-bold text-[15px] text-[#1D1D1F]">
                  Preset Profile Photos
                </h3>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs font-bold px-2.5 py-1 rounded-[8px] bg-[#F2F2F7] text-[#1D1D1F] border border-[#E5E5EA] tabular-nums">
                  {presets.profilePhotos.length} / 50 Photos
                </span>

                <button
                  type="button"
                  onClick={handleRestoreDefaultAvatars}
                  className="text-xs font-semibold text-[#48484A] hover:text-[#1D1D1F] bg-[#F2F2F7] hover:bg-[#E5E5EA] px-2.5 py-1 rounded-[8px] border border-[#E5E5EA] transition-all cursor-pointer flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Reset Defaults</span>
                </button>

                <label
                  className={`cursor-pointer inline-flex items-center gap-1.5 text-xs font-bold text-white bg-[#007AFF] hover:bg-[#0066D6] active:scale-95 px-3 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] transition-all ${
                    presets.profilePhotos.length >= 50 ? 'opacity-50 pointer-events-none' : ''
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload Photos</span>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleUploadPhotos}
                    className="hidden"
                    disabled={presets.profilePhotos.length >= 50 || isSaving}
                  />
                </label>
              </div>
            </div>

            {/* Avatars Grid */}
            <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-3">
              {presets.profilePhotos.map((photoUrl, idx) => (
                <div
                  key={idx}
                  className="group relative flex flex-col items-center bg-[#F8F9FA] hover:bg-white border border-[#E5E5EA] rounded-[16px] p-2 transition-all hover:shadow-sm"
                >
                  <div
                    onClick={() => setPreviewImage(photoUrl)}
                    className="w-14 h-14 rounded-full p-[2px] bg-gradient-to-tr from-[#F43F5E] via-[#F59E0B] to-[#10B981] shadow-xs cursor-pointer overflow-hidden flex items-center justify-center shrink-0"
                  >
                    <img
                      src={photoUrl}
                      alt={`Preset avatar #${idx + 1}`}
                      className="w-full h-full object-cover rounded-full bg-white"
                      loading="lazy"
                    />
                  </div>

                  <span className="text-[10px] font-semibold text-[#86868B] mt-1.5 tabular-nums">
                    #{idx + 1}
                  </span>

                  <button
                    type="button"
                    onClick={() => handleDeletePhoto(idx)}
                    className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-white text-[#DC2626] border border-[#FCA5A5] shadow-xs flex items-center justify-center hover:bg-[#FEE2E2] active:scale-90 transition-all cursor-pointer"
                    title="Remove photo"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}

              {presets.profilePhotos.length < 50 && (
                <label className="flex flex-col items-center justify-center w-full min-h-[92px] border-2 border-dashed border-[#D1D1D6] hover:border-[#007AFF] bg-[#FAFAFC] hover:bg-[#F0F7FF] rounded-[16px] cursor-pointer transition-all active:scale-95">
                  <Plus className="w-5 h-5 text-[#86868B]" />
                  <span className="text-[10px] font-bold text-[#86868B] mt-1">Add Photo</span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleUploadPhotos}
                    className="hidden"
                    disabled={isSaving}
                  />
                </label>
              )}
            </div>
          </div>

          {/* SECTION 2: Preset Profile Banners Uploader (Max 50, Fixed 16:5 Ratio) */}
          <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[16px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#F2F2F7]">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-[10px] bg-[#AF52DE]/10 text-[#AF52DE] flex items-center justify-center shrink-0">
                  <ImageIcon className="w-4 h-4" />
                </div>
                <h3 className="font-bold text-[15px] text-[#1D1D1F]">
                  Preset Profile Banners
                </h3>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleRestoreDefaultBanners}
                  className="text-xs font-semibold text-[#48484A] hover:text-[#1D1D1F] bg-[#F2F2F7] hover:bg-[#E5E5EA] px-2.5 py-1 rounded-[8px] border border-[#E5E5EA] transition-all cursor-pointer flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Reset</span>
                </button>

                <label
                  className={`cursor-pointer inline-flex items-center gap-1.5 text-xs font-bold text-white bg-[#007AFF] hover:bg-[#0066D6] active:scale-95 px-3 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] transition-all ${
                    presets.profileBanners.length >= 50 ? 'opacity-50 pointer-events-none' : ''
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload Banner</span>
                  <input
                    ref={bannerInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleUploadBanners}
                    className="hidden"
                    disabled={presets.profileBanners.length >= 50 || isSaving}
                  />
                </label>
              </div>
            </div>

            {/* Banners Grid (2 per row on mobile) */}
            <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5">
              {presets.profileBanners.map((bannerValue, idx) => {
                const isGradient =
                  bannerValue.startsWith('linear-gradient') ||
                  bannerValue.startsWith('radial-gradient');
                return (
                  <div
                    key={idx}
                    className="group relative bg-[#F8F9FA] border border-[#E5E5EA] rounded-[14px] overflow-hidden p-1.5 hover:shadow-sm transition-all"
                  >
                    <div
                      onClick={() => !isGradient && setPreviewImage(bannerValue)}
                      className={`w-full aspect-[16/5] rounded-[10px] overflow-hidden relative ${
                        !isGradient ? 'cursor-pointer' : ''
                      }`}
                      style={{
                        background: isGradient ? bannerValue : undefined,
                      }}
                    >
                      {!isGradient && (
                        <img
                          src={bannerValue}
                          alt={`Banner ${idx + 1}`}
                          className="w-full h-full object-cover"
                          loading="lazy"
                        />
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleDeleteBanner(idx)}
                      className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full bg-white/95 hover:bg-red-50 text-[#DC2626] border border-red-200/80 shadow-xs flex items-center justify-center cursor-pointer active:scale-90 transition-transform"
                      title="Delete banner"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}

              {presets.profileBanners.length < 50 && (
                <label className="flex flex-col items-center justify-center w-full aspect-[16/5] border-2 border-dashed border-[#D1D1D6] hover:border-[#007AFF] bg-[#FAFAFC] hover:bg-[#F0F7FF] rounded-[14px] cursor-pointer transition-all active:scale-95 p-2">
                  <Plus className="w-5 h-5 text-[#86868B]" />
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleUploadBanners}
                    className="hidden"
                    disabled={isSaving}
                  />
                </label>
              )}
            </div>
          </div>
        </div>
      )}

      {/* STAFF PASSWORD RESET MODAL (Strictly for Rider, Kitchen, Prep; Zero Plaintext Storage) */}
      {resetTargetStaff && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn"
          onClick={() => setResetTargetStaff(null)}
        >
          <div
            className="bg-white border border-[#E5E5EA] rounded-[24px] max-w-sm w-full p-5 sm:p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#F2F2F7]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-[12px] bg-[#007AFF]/10 text-[#007AFF] flex items-center justify-center">
                  <Lock className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-[15px] font-bold text-[#1D1D1F]">
                    Reset Password
                  </h3>
                  <p className="text-[11px] font-semibold text-[#86868B]">
                    {resetTargetStaff.NAME} ({String(resetTargetStaff.role || '').toUpperCase()})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setResetTargetStaff(null)}
                className="w-8 h-8 rounded-full bg-[#F2F2F7] hover:bg-[#E5E5EA] flex items-center justify-center text-[#86868B] hover:text-[#1D1D1F] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSetNewStaffPasswordSubmit} className="space-y-3.5">
              <div className="px-3.5 py-2.5 rounded-[14px] bg-[#F8F9FA] border border-[#E5E5EA] flex items-center gap-2.5">
                <Lock className="w-4 h-4 text-[#007AFF] shrink-0" />
                <input
                  type={showNewStaffPassword ? 'text' : 'password'}
                  autoFocus
                  value={newStaffPasswordInput}
                  onChange={(e) => {
                    setNewStaffPasswordInput(e.target.value);
                    if (resetStaffError) setResetStaffError(null);
                    if (resetStaffSuccess) setResetStaffSuccess(null);
                  }}
                  placeholder="New temporary password (min 6 chars)"
                  className="w-full text-xs font-mono font-bold text-[#1D1D1F] bg-transparent focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowNewStaffPassword((s) => !s)}
                  className="text-[#86868B] hover:text-[#007AFF] cursor-pointer shrink-0"
                >
                  {showNewStaffPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>

              {resetStaffError && (
                <div className="bg-[#FF3B30]/10 border border-[#FF3B30]/25 rounded-[10px] p-2.5 text-xs font-semibold text-[#D70015] flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{resetStaffError}</span>
                </div>
              )}

              {resetStaffSuccess && (
                <div className="bg-[#34C759]/10 border border-[#34C759]/25 rounded-[10px] p-2.5 text-xs font-semibold text-[#248A3D] flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>{resetStaffSuccess}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isResettingStaffPassword || !newStaffPasswordInput.trim()}
                className="w-full py-2.5 rounded-[12px] bg-[#007AFF] hover:bg-[#0066D6] text-white text-xs font-bold shadow-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isResettingStaffPassword ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Updating...</span>
                  </>
                ) : (
                  <span>Set New Password</span>
                )}
              </button>

              {resetTargetStaff.EMAIL && resetTargetStaff.EMAIL.includes('@') && (
                <button
                  type="button"
                  disabled={isResettingStaffPassword}
                  onClick={handleTriggerStaffResetEmail}
                  className="w-full py-2.5 rounded-[12px] bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] text-xs font-bold border border-[#E5E5EA] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Mail className="w-3.5 h-3.5 text-[#007AFF]" />
                  <span>Send Password Reset Email</span>
                </button>
              )}
            </form>
          </div>
        </div>
      )}

      {/* Image Full-Size Preview Modal */}
      {previewImage && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => setPreviewImage(null)}
        >
          <div
            className="bg-white rounded-2xl p-4 max-w-md w-full shadow-2xl relative space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b border-[#F2F2F7]">
              <span className="font-bold text-sm text-[#1D1D1F]">Image Preview</span>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="p-1 rounded-full text-[#86868B] hover:text-[#1D1D1F] hover:bg-[#F2F2F7] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl overflow-hidden bg-[#F2F2F7] flex items-center justify-center max-h-[70vh]">
              <img
                src={previewImage}
                alt="Preview"
                className="max-h-[65vh] w-auto object-contain"
              />
            </div>
          </div>
        </div>
      )}

      {/* ============================================================================
          FULL-SCREEN VIEW: GB COIN & REWARDS WALLET STUDIO (NO POPUP, PROFILE-STYLE HERO)
          ============================================================================ */}
      {isRewardRulesModalOpen && (() => {
        const walletBannersList = Array.isArray(rewardRulesForm.walletBanners) && rewardRulesForm.walletBanners.length > 0
          ? rewardRulesForm.walletBanners
          : [
              DEFAULT_WALLET_BANNER,
              'linear-gradient(135deg, #FFE4E6 0%, #FECDD3 50%, #FED7AA 100%)',
              'linear-gradient(135deg, #DBEAFE 0%, #E0E7FF 50%, #F3E8FF 100%)',
              'linear-gradient(135deg, #D1FAE5 0%, #A7F3D0 50%, #E0E7FF 100%)',
            ];
        const activeWalletBanner = rewardRulesForm.walletBannerUrl || walletBannersList[0] || DEFAULT_WALLET_BANNER;
        const isWalletBannerGradient =
          activeWalletBanner.startsWith('linear-gradient') ||
          activeWalletBanner.startsWith('radial-gradient');

        const handleInstantSaveRules = async (nextConfig: RewardRulesConfig) => {
          setRewardRulesForm(nextConfig);
          try {
            const saved = await saveRewardRules(nextConfig);
            setRewardRulesForm(saved);
            setSaveSuccess(true);
            setTimeout(() => setSaveSuccess(false), 2000);
          } catch {}
        };

        const handleUploadWalletBanners = async (e: React.ChangeEvent<HTMLInputElement>) => {
          const files = e.target.files;
          if (!files || files.length === 0) return;
          const remaining = 50 - walletBannersList.length;
          if (remaining <= 0) {
            alert('Maximum 50 banners allowed. Please delete an existing banner first.');
            return;
          }
          triggerHaptic('medium');
          setIsSavingRewardRules(true);
          try {
            const uploaded: string[] = [];
            for (const file of Array.from(files).slice(0, remaining)) {
              if (!file.type.startsWith('image/')) continue;
              // 30% compressed (quality = 0.7) for fast zero-lag loading & storage savings
              const compressed = await compressImageFile(file, 1200, 0.7);
              uploaded.push(compressed);
            }
            if (uploaded.length > 0) {
              const nextBanners = [...uploaded, ...walletBannersList].slice(0, 50);
              const nextConfig: RewardRulesConfig = {
                ...rewardRulesForm,
                walletBannerUrl: uploaded[0],
                walletBanners: nextBanners,
              };
              await handleInstantSaveRules(nextConfig);
              triggerHaptic('success');
            }
          } catch {
            alert('Failed to process banner image.');
          } finally {
            setIsSavingRewardRules(false);
            e.target.value = '';
          }
        };

        return (
          <div
            className="fixed inset-0 z-[120] bg-[#FFFFFF] overflow-y-auto animate-fadeIn select-none"
            id="admin-gb-coin-fullscreen-view"
          >
            <div className="w-full max-w-2xl mx-auto bg-[#FFFFFF] pb-16 pt-[max(env(safe-area-inset-top,0.75rem),0.75rem)]">
              {/* 1. User-Profile-Style Hero Card with Fixed 16:5 Banner & Overlapping GB Coin */}
              <div className="bg-[#FFFFFF] rounded-[28px] p-3.5 shadow-[0_8px_30px_rgba(0,0,0,0.04)] border border-[#E5E7EB]/80 mx-4 mt-2 mb-5">
                {/* Fixed 16:5 Aspect Ratio Banner (Same across Phone, Tablet & Laptop for Canva 1600×500 designs) */}
                <div
                  className="w-full aspect-[16/5] rounded-[20px] relative overflow-hidden p-3 flex items-start justify-between bg-cover bg-center"
                  style={{
                    background: isWalletBannerGradient
                      ? activeWalletBanner
                      : `url(${activeWalletBanner}) center/cover no-repeat`,
                  }}
                >
                  {isWalletBannerGradient && (
                    <>
                      <div className="absolute -bottom-6 -left-6 w-28 h-28 rounded-full bg-white/40 pointer-events-none" />
                      <div className="absolute -bottom-8 left-14 w-24 h-24 rounded-full bg-white/35 pointer-events-none" />
                      <div className="absolute -top-6 left-1/3 w-20 h-20 rounded-full bg-white/25 pointer-events-none" />
                      <div className="absolute -bottom-5 right-8 w-24 h-24 rounded-full bg-white/30 pointer-events-none" />
                    </>
                  )}

                  {/* Top-Left Labeled ← Back Button */}
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setIsRewardRulesModalOpen(false);
                    }}
                    className="relative z-10 bg-white/95 hover:bg-white text-[#111827] font-bold text-[12px] px-3.5 py-1.5 rounded-full shadow-sm flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
                    id="gb-coin-fullscreen-back-btn"
                  >
                    <span>← Back</span>
                  </button>

                  {/* Top-Right Quick Banner Upload Button */}
                  <div className="relative z-10 flex items-center gap-1.5">
                    <label
                      className="bg-white/95 hover:bg-white text-[#111827] font-bold text-[11px] px-3 py-1.5 rounded-full shadow-sm flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer"
                      title="Upload Banner"
                    >
                      <Upload className="w-3.5 h-3.5 text-[#007AFF]" />
                      <span>Upload Banner</span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={handleUploadWalletBanners}
                      />
                    </label>
                  </div>
                </div>

                {/* Overlapping GB Coin Icon Ring */}
                <div className="-mt-10 ml-3 flex items-end justify-between pr-2 relative z-10">
                  <div className="relative group">
                    <div className="w-20 h-20 rounded-full p-[3px] bg-gradient-to-tr from-[#DC2626] via-[#F59E0B] to-[#FBBF24] shadow-md shrink-0 overflow-hidden">
                      <div className="bg-white rounded-full w-full h-full flex items-center justify-center p-1.5">
                        <GBCoin
                          src={rewardRulesForm.coinImageUrl || DEFAULT_COIN_IMAGE_SRC}
                          className="w-full h-full object-contain"
                          alt="Active GB Coin"
                        />
                      </div>
                    </div>
                    <label
                      className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-white text-[#007AFF] border border-[#E5E5EA] shadow-sm flex items-center justify-center hover:bg-[#F2F2F7] cursor-pointer active:scale-95 transition-transform"
                      title="Upload Icon Image"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          try {
                            triggerHaptic('selection');
                            const compressed = await compressImageFile(file, 256, 0.7);
                            await handleInstantSaveRules({
                              ...rewardRulesForm,
                              coinImageUrl: compressed,
                            });
                          } catch {
                            alert('Failed to process coin image.');
                          } finally {
                            e.target.value = '';
                          }
                        }}
                      />
                    </label>
                  </div>
                </div>

                {/* Editable Wallet Title Row (Default: "GB Coin Wallet", No Capsule Badge, No Subtitle) */}
                <div className="mt-3 px-2 flex items-center justify-between gap-2">
                  {isEditingWalletTitle ? (
                    <div className="flex items-center gap-2 w-full">
                      <input
                        type="text"
                        value={walletTitleDraft}
                        onChange={(e) => setWalletTitleDraft(e.target.value)}
                        placeholder="GB Coin Wallet"
                        className="flex-1 px-3 py-1.5 rounded-[10px] bg-[#F8F9FA] border border-[#007AFF] text-[16px] font-bold text-[#111827] focus:outline-none"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          triggerHaptic('selection');
                          const nextTitle = walletTitleDraft.trim() || DEFAULT_WALLET_TITLE;
                          setIsEditingWalletTitle(false);
                          await handleInstantSaveRules({
                            ...rewardRulesForm,
                            walletTitle: nextTitle,
                          });
                        }}
                        className="px-3 py-1.5 rounded-[10px] bg-[#007AFF] text-white font-bold text-xs cursor-pointer shrink-0"
                        style={{ color: '#FFFFFF' }}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsEditingWalletTitle(false)}
                        className="p-1.5 rounded-[10px] bg-[#F2F2F7] text-[#48484A] cursor-pointer shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <h2 className="font-bold text-[19px] text-[#111827] tracking-[-0.02em]">
                        {rewardRulesForm.walletTitle || DEFAULT_WALLET_TITLE}
                      </h2>
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('selection');
                          setWalletTitleDraft(rewardRulesForm.walletTitle || DEFAULT_WALLET_TITLE);
                          setIsEditingWalletTitle(true);
                        }}
                        className="w-7 h-7 rounded-full bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#48484A] hover:text-[#111827] flex items-center justify-center transition-colors cursor-pointer"
                        title="Edit Wallet Name"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* 3-Column Summary Pill Box */}
                <div className="mt-3.5 bg-[#F8F9FA] border border-[#E5E7EB]/80 rounded-[18px] py-2.5 px-2 grid grid-cols-3 divide-x divide-[#E5E7EB] text-center">
                  <div className="py-0.5">
                    <div className="font-bold text-[16px] text-amber-700 tabular-nums flex items-center justify-center gap-1.5">
                      <GBCoin
                        src={rewardRulesForm.coinImageUrl || DEFAULT_COIN_IMAGE_SRC}
                        className="w-5 h-5 object-contain shrink-0"
                      />
                      <span>{rewardRulesForm.welcomeBonusCoins}</span>
                    </div>
                    <div className="text-[11px] font-medium text-[#6B7280] mt-0.5">
                      Welcome Gift
                    </div>
                  </div>
                  <div className="py-0.5">
                    <div className="font-bold text-[16px] text-[#111827] tabular-nums">
                      {rewardRulesForm.firstOrderBonusMultiplier}x Bonus
                    </div>
                    <div className="text-[11px] font-medium text-[#6B7280] mt-0.5">
                      1st Order
                    </div>
                  </div>
                  <div className="py-0.5">
                    <div className="font-bold text-[16px] text-[#10B981] tabular-nums">
                      {rewardRulesForm.maxRedeemPercent}% Max
                    </div>
                    <div className="text-[11px] font-medium text-[#6B7280] mt-0.5">
                      Min ₹{rewardRulesForm.minOrderForRedeem}
                    </div>
                  </div>
                </div>
              </div>

              {/* 2. Main Configuration Body */}
              <form onSubmit={handleSaveRewardRulesSubmit} className="px-4 space-y-4">
                {/* Master Enable / Disable Toggle (No Subtitle) */}
                <div className="flex items-center justify-between p-4 rounded-[20px] bg-[#FFFFFF] border border-[#E5E5EA] shadow-2xs">
                  <span className="text-[15px] font-bold text-[#111827]">
                    {rewardRulesForm.enabled ? 'Enable' : 'Disable'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      const next = { ...rewardRulesForm, enabled: !rewardRulesForm.enabled };
                      handleInstantSaveRules(next);
                    }}
                    className={`w-12 h-7 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                      rewardRulesForm.enabled ? 'bg-[#34C759]' : 'bg-[#D1D1D6]'
                    }`}
                  >
                    <div
                      className={`w-6 h-6 rounded-full bg-white shadow-xs transition-transform ${
                        rewardRulesForm.enabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* GB Coin Icon Card (Logo Preview + Upload Icon Image Button Only, Zero Subtitles/Labels) */}
                <div className="p-4 rounded-[20px] bg-[#FFFFFF] border border-[#E5E5EA] shadow-2xs space-y-3">
                  <h3 className="text-[15px] font-bold text-[#111827]">
                    GB Coin Icon
                  </h3>

                  <div className="flex items-center gap-3.5">
                    <div className="w-14 h-14 rounded-[16px] bg-[#F8F9FA] border border-[#E5E5EA] flex items-center justify-center p-2 shrink-0">
                      <GBCoin
                        src={rewardRulesForm.coinImageUrl || DEFAULT_COIN_IMAGE_SRC}
                        className="w-full h-full object-contain"
                        alt="Active Coin Preview"
                      />
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <label
                        className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-[12px] bg-[#007AFF] hover:bg-[#0066D6] active:scale-95 text-white text-xs font-bold cursor-pointer transition-all shadow-xs"
                        style={{ color: '#FFFFFF' }}
                      >
                        <Upload className="w-3.5 h-3.5 text-white" />
                        <span style={{ color: '#FFFFFF' }}>Upload Icon Image</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            try {
                              triggerHaptic('selection');
                              const compressed = await compressImageFile(file, 256, 0.7);
                              await handleInstantSaveRules({
                                ...rewardRulesForm,
                                coinImageUrl: compressed,
                              });
                            } catch {
                              alert('Failed to process coin image.');
                            } finally {
                              e.target.value = '';
                            }
                          }}
                        />
                      </label>

                      {rewardRulesForm.coinImageUrl &&
                        rewardRulesForm.coinImageUrl !== DEFAULT_COIN_IMAGE_SRC && (
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('selection');
                              handleInstantSaveRules({
                                ...rewardRulesForm,
                                coinImageUrl: DEFAULT_COIN_IMAGE_SRC,
                              });
                            }}
                            className="inline-flex items-center gap-1 px-3 py-2.5 rounded-[12px] bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-bold cursor-pointer transition-all active:scale-95"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        )}
                    </div>
                  </div>
                </div>

                {/* GB Coin Banners (2 Banners per Row Left-Right on Phone & Desktop, Zero Subtitles/Labels) */}
                <div className="p-4 rounded-[20px] bg-[#FFFFFF] border border-[#E5E5EA] shadow-2xs space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-[15px] font-bold text-[#111827]">
                      GB Coin Banners
                    </h3>

                    <label
                      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-[10px] bg-[#007AFF] hover:bg-[#0066D6] active:scale-95 text-white text-xs font-bold cursor-pointer transition-all shadow-xs ${
                        walletBannersList.length >= 50 ? 'opacity-50 pointer-events-none' : ''
                      }`}
                      style={{ color: '#FFFFFF' }}
                    >
                      <Upload className="w-3.5 h-3.5 text-white" />
                      <span style={{ color: '#FFFFFF' }}>Upload Banner</span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={handleUploadWalletBanners}
                        disabled={walletBannersList.length >= 50 || isSavingRewardRules}
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 max-h-[340px] overflow-y-auto pr-0.5 pt-1">
                    {walletBannersList.map((bannerItem, idx) => {
                      const isActive = activeWalletBanner === bannerItem;
                      const isGrad =
                        bannerItem.startsWith('linear-gradient') ||
                        bannerItem.startsWith('radial-gradient');
                      return (
                        <div
                          key={idx}
                          className={`group relative rounded-[14px] p-1.5 border-2 transition-all ${
                            isActive
                              ? 'border-[#007AFF] bg-[#007AFF]/[0.04]'
                              : 'border-[#E5E5EA] bg-[#F8F9FA] hover:border-[#D1D1D6]'
                          }`}
                        >
                          <div
                            onClick={() => {
                              triggerHaptic('selection');
                              handleInstantSaveRules({
                                ...rewardRulesForm,
                                walletBannerUrl: bannerItem,
                                walletBanners: walletBannersList,
                              });
                            }}
                            className="w-full aspect-[16/5] rounded-[10px] overflow-hidden relative cursor-pointer bg-cover bg-center"
                            style={{
                              background: isGrad
                                ? bannerItem
                                : `url(${bannerItem}) center/cover no-repeat`,
                            }}
                          >
                            {isActive && (
                              <span className="absolute top-1.5 left-1.5 w-5 h-5 rounded-full bg-[#007AFF] text-white flex items-center justify-center shadow-xs">
                                <Check className="w-3 h-3 stroke-[3]" />
                              </span>
                            )}
                          </div>

                          {walletBannersList.length > 1 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                triggerHaptic('light');
                                const nextList = walletBannersList.filter((_, i) => i !== idx);
                                const nextActive =
                                  activeWalletBanner === bannerItem
                                    ? nextList[0] || DEFAULT_WALLET_BANNER
                                    : activeWalletBanner;
                                handleInstantSaveRules({
                                  ...rewardRulesForm,
                                  walletBannerUrl: nextActive,
                                  walletBanners: nextList,
                                });
                              }}
                              className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full bg-white/95 hover:bg-red-50 text-[#DC2626] border border-red-200/80 shadow-xs flex items-center justify-center cursor-pointer active:scale-90 transition-transform"
                              title="Delete banner"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* 7 Reward Parameters Grid (Referral Removed) */}
                <div className="p-4 rounded-[20px] bg-[#FFFFFF] border border-[#E5E5EA] shadow-2xs space-y-3">
                  <h3 className="text-[14px] font-bold text-[#111827]">
                    GB Coin Earning &amp; Redemption Rules
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 rounded-[14px] bg-[#F8F9FA] border border-[#E5E5EA] space-y-1">
                      <label className="text-[11px] font-bold text-[#48484A] block">
                        Cashback % (Coins per ₹100)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={rewardRulesForm.cashbackPercent}
                        onChange={(e) =>
                          setRewardRulesForm((p) => ({
                            ...p,
                            cashbackPercent: Number(e.target.value) || 0,
                          }))
                        }
                        className="w-full px-3 py-1.5 rounded-[10px] bg-white border border-[#E5E5EA] text-sm font-bold text-[#1D1D1F] focus:outline-none focus:border-[#007AFF]"
                      />
                    </div>

                    <div className="p-3 rounded-[14px] bg-[#F8F9FA] border border-[#E5E5EA] space-y-1">
                      <label className="text-[11px] font-bold text-[#48484A] block">
                        Welcome Bonus Coins (Signup)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={rewardRulesForm.welcomeBonusCoins}
                        onChange={(e) =>
                          setRewardRulesForm((p) => ({
                            ...p,
                            welcomeBonusCoins: Math.min(100, Number(e.target.value) || 0),
                          }))
                        }
                        className="w-full px-3 py-1.5 rounded-[10px] bg-white border border-[#E5E5EA] text-sm font-bold text-[#1D1D1F] focus:outline-none focus:border-[#007AFF]"
                      />
                    </div>

                    <div className="p-3 rounded-[14px] bg-[#F8F9FA] border border-[#E5E5EA] space-y-1">
                      <label className="text-[11px] font-bold text-[#48484A] block">
                        1st Order Bonus Multiplier (e.g. 2x)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={rewardRulesForm.firstOrderBonusMultiplier}
                        onChange={(e) =>
                          setRewardRulesForm((p) => ({
                            ...p,
                            firstOrderBonusMultiplier: Math.max(1, Number(e.target.value) || 1),
                          }))
                        }
                        className="w-full px-3 py-1.5 rounded-[10px] bg-white border border-[#E5E5EA] text-sm font-bold text-[#1D1D1F] focus:outline-none focus:border-[#007AFF]"
                      />
                    </div>

                    <div className="p-3 rounded-[14px] bg-[#F8F9FA] border border-[#E5E5EA] space-y-1">
                      <label className="text-[11px] font-bold text-[#48484A] block">
                        Birthday Bonus Coins
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={5000}
                        value={rewardRulesForm.birthdayBonusCoins}
                        onChange={(e) =>
                          setRewardRulesForm((p) => ({
                            ...p,
                            birthdayBonusCoins: Number(e.target.value) || 0,
                          }))
                        }
                        className="w-full px-3 py-1.5 rounded-[10px] bg-white border border-[#E5E5EA] text-sm font-bold text-[#1D1D1F] focus:outline-none focus:border-[#007AFF]"
                      />
                    </div>

                    <div className="p-3 rounded-[14px] bg-[#F8F9FA] border border-[#E5E5EA] space-y-1">
                      <label className="text-[11px] font-bold text-[#48484A] block">
                        Min Order Subtotal to Redeem (₹)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={10000}
                        value={rewardRulesForm.minOrderForRedeem}
                        onChange={(e) =>
                          setRewardRulesForm((p) => ({
                            ...p,
                            minOrderForRedeem: Number(e.target.value) || 0,
                          }))
                        }
                        className="w-full px-3 py-1.5 rounded-[10px] bg-white border border-[#E5E5EA] text-sm font-bold text-[#1D1D1F] focus:outline-none focus:border-[#007AFF]"
                      />
                    </div>

                    <div className="p-3 rounded-[14px] bg-[#F8F9FA] border border-[#E5E5EA] space-y-1">
                      <label className="text-[11px] font-bold text-[#48484A] block">
                        Max Redeem % per Order
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={rewardRulesForm.maxRedeemPercent}
                        onChange={(e) =>
                          setRewardRulesForm((p) => ({
                            ...p,
                            maxRedeemPercent: Number(e.target.value) || 1,
                          }))
                        }
                        className="w-full px-3 py-1.5 rounded-[10px] bg-white border border-[#E5E5EA] text-sm font-bold text-[#1D1D1F] focus:outline-none focus:border-[#007AFF]"
                      />
                    </div>

                    <div className="p-3 rounded-[14px] bg-[#F8F9FA] border border-[#E5E5EA] space-y-1 sm:col-span-2">
                      <label className="text-[11px] font-bold text-[#48484A] block">
                        Coin Expiry Days
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={3650}
                        value={rewardRulesForm.coinExpiryDays}
                        onChange={(e) =>
                          setRewardRulesForm((p) => ({
                            ...p,
                            coinExpiryDays: Number(e.target.value) || 90,
                          }))
                        }
                        className="w-full px-3 py-1.5 rounded-[10px] bg-white border border-[#E5E5EA] text-sm font-bold text-[#1D1D1F] focus:outline-none focus:border-[#007AFF]"
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => setIsRewardRulesModalOpen(false)}
                      className="flex-1 py-3 rounded-[14px] bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-bold text-xs cursor-pointer"
                    >
                      ← Back
                    </button>
                    <button
                      type="submit"
                      disabled={isSavingRewardRules}
                      className="flex-2 py-3 px-6 rounded-[14px] bg-[#007AFF] hover:bg-[#0066D6] text-white font-bold text-xs shadow-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      style={{ color: '#FFFFFF' }}
                    >
                      {isSavingRewardRules ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin text-white" />
                          <span style={{ color: '#FFFFFF' }}>Saving GB Coin Settings...</span>
                        </>
                      ) : (
                        <>
                          <Check className="w-4 h-4 stroke-[2.5] text-white" />
                          <span style={{ color: '#FFFFFF' }}>Save GB Coin Settings</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* ============================================================================
          MODAL 2: MANAGE USER COINS ({coinTargetUser.NAME})
          ============================================================================ */}
      {coinTargetUser && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn overflow-y-auto"
          onClick={() => setCoinTargetUser(null)}
        >
          <div
            className="bg-white border border-[#E5E5EA] rounded-[20px] max-w-md w-full p-5 sm:p-6 shadow-2xl space-y-4 my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-[#F2F2F7]">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-[12px] bg-amber-100 text-amber-700 flex items-center justify-center p-1.5 shrink-0">
                  <GBCoin className="w-7 h-7 object-contain" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-[15px] font-bold text-[#1D1D1F] truncate">
                    Manage Coins • {coinTargetUser.NAME}
                  </h3>
                  <p className="text-[11px] text-[#86868B] font-mono truncate">
                    {coinTargetUser.PHONE || coinTargetUser.EMAIL}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCoinTargetUser(null)}
                className="w-8 h-8 rounded-full bg-[#F2F2F7] hover:bg-[#E5E5EA] flex items-center justify-center text-[#86868B] hover:text-[#1D1D1F] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Balance & Lifetime Summary */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="p-3 rounded-[14px] bg-amber-50/80 border border-amber-200/80">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 block">
                  Active Spendable
                </span>
                <span className="text-[20px] font-black text-amber-900 tabular-nums mt-0.5 flex items-center gap-1.5">
                  <GBCoin className="w-6 h-6 object-contain inline-block shrink-0" />
                  <span>{coinTargetUser.rewardPoints || 0}</span>
                </span>
              </div>
              <div className="p-3 rounded-[14px] bg-[#F8F9FA] border border-[#E5E5EA]">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#86868B] block">
                  Lifetime Earned
                </span>
                <span className="text-[20px] font-black text-[#1D1D1F] tabular-nums mt-0.5 block">
                  {coinTargetUser.lifetimePoints || 0} Coins
                </span>
              </div>
            </div>

            {/* Admin Adjust Coins Form */}
            <form
              onSubmit={handleAdjustUserCoinsSubmit}
              className="p-3.5 rounded-[16px] bg-[#F8F9FA] border border-[#E5E5EA] space-y-3"
            >
              <div className="flex items-center gap-1.5 bg-white p-1 rounded-[10px] border border-[#E5E5EA]">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    setCoinAdjustMode('add');
                  }}
                  className={`flex-1 py-1.5 rounded-[8px] text-xs font-bold transition-all cursor-pointer ${
                    coinAdjustMode === 'add'
                      ? 'bg-[#34C759] text-white shadow-2xs'
                      : 'text-[#48484A] hover:text-[#1D1D1F]'
                  }`}
                >
                  + Add Coins
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    setCoinAdjustMode('deduct');
                  }}
                  className={`flex-1 py-1.5 rounded-[8px] text-xs font-bold transition-all cursor-pointer ${
                    coinAdjustMode === 'deduct'
                      ? 'bg-[#FF3B30] text-white shadow-2xs'
                      : 'text-[#48484A] hover:text-[#1D1D1F]'
                  }`}
                >
                  - Deduct Coins
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-1">
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    required
                    value={coinAdjustAmount}
                    onChange={(e) => setCoinAdjustAmount(e.target.value)}
                    placeholder="Coins"
                    className="w-full px-3 py-2 rounded-[10px] bg-white border border-[#E5E5EA] text-xs font-bold text-[#1D1D1F] focus:outline-none focus:border-[#007AFF]"
                  />
                </div>
                <div className="col-span-2">
                  <input
                    type="text"
                    value={coinAdjustReason}
                    onChange={(e) => setCoinAdjustReason(e.target.value)}
                    placeholder={
                      coinAdjustMode === 'add'
                        ? 'Reason (e.g. Birthday Gift / VIP Bonus)'
                        : 'Reason (e.g. Manual Correction)'
                    }
                    className="w-full px-3 py-2 rounded-[10px] bg-white border border-[#E5E5EA] text-xs font-medium text-[#1D1D1F] focus:outline-none focus:border-[#007AFF]"
                  />
                </div>
              </div>

              {coinAdjustError && (
                <div className="text-[11px] font-semibold text-[#D70015] bg-[#FF3B30]/10 border border-[#FF3B30]/25 rounded-[8px] px-2.5 py-1.5">
                  {coinAdjustError}
                </div>
              )}

              <button
                type="submit"
                disabled={isAdjustingCoins}
                className={`w-full py-2 rounded-[10px] text-white text-xs font-bold shadow-2xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                  coinAdjustMode === 'add'
                    ? 'bg-[#34C759] hover:bg-[#248A3D]'
                    : 'bg-[#FF3B30] hover:bg-[#D70015]'
                }`}
              >
                {isAdjustingCoins ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Updating Wallet...</span>
                  </>
                ) : (
                  <span>
                    {coinAdjustMode === 'add'
                      ? `Credit +${Number(coinAdjustAmount) || 0} Coins`
                      : `Deduct -${Number(coinAdjustAmount) || 0} Coins`}
                  </span>
                )}
              </button>
            </form>

            {/* Recent 10 Transactions History */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#86868B]">
                  Recent Coin Activity (Last 10)
                </span>
              </div>

              {!coinTargetUser.pointHistory || coinTargetUser.pointHistory.length === 0 ? (
                <div className="p-4 rounded-[12px] bg-[#F8F9FA] border border-[#E5E5EA] text-center text-xs text-[#86868B]">
                  No coin transactions recorded yet.
                </div>
              ) : (
                <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                  {coinTargetUser.pointHistory.slice(0, 10).map((tx) => {
                    const isPositive = tx.points >= 0;
                    return (
                      <div
                        key={tx.id}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-[10px] bg-[#F8F9FA] border border-[#E5E5EA] text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-[#1D1D1F] truncate">{tx.note}</p>
                          <p className="text-[10px] text-[#86868B]">
                            {tx.type} • {new Date(tx.date).toLocaleDateString()}
                          </p>
                        </div>
                        <span
                          className={`font-black tabular-nums shrink-0 px-2 py-0.5 rounded-[6px] text-[11px] inline-flex items-center gap-1 ${
                            isPositive
                              ? 'bg-[#34C759]/12 text-[#248A3D]'
                              : 'bg-[#FF3B30]/12 text-[#D70015]'
                          }`}
                        >
                          <span>{isPositive ? `+${tx.points}` : tx.points}</span>
                          <GBCoin className="w-3.5 h-3.5 object-contain inline-block shrink-0" />
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default UserPresetsTab;
