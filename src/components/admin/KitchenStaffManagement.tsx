import React, { useState } from 'react';
import {
  ChefHat,
  Plus,
  Phone,
  Mail,
  KeyRound,
  CheckCircle2,
  Trash2,
  Edit2,
  Search,
  Copy,
  Check,
  ShieldCheck,
  Power,
  Eye,
  UtensilsCrossed
} from 'lucide-react';
import { KitchenStaff } from '../../types';
import { addKitchenStaff, updateKitchenStaff, deleteKitchenStaff } from '../../services/staffService';

interface KitchenStaffManagementProps {
  staffList: KitchenStaff[];
  onDirectViewChef?: (staff: KitchenStaff) => void;
}

export const KitchenStaffManagement = React.memo<KitchenStaffManagementProps>(({
  staffList,
  onDirectViewChef
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<KitchenStaff | null>(null);
  const [deletingStaff, setDeletingStaff] = useState<KitchenStaff | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('Head Chef / All Stations');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const resetForm = () => {
    setName('');
    setPhone('');
    setEmail('');
    setPassword('');
    setRole('Head Chef / All Stations');
    setFormError(null);
    setEditingStaff(null);
  };

  const handleOpenAdd = () => {
    resetForm();
    setIsAddModalOpen(true);
  };

  const handleOpenEdit = (staff: KitchenStaff) => {
    setEditingStaff(staff);
    setName(staff.name);
    setPhone(staff.phone);
    setEmail(staff.email);
    setPassword(staff.password || '');
    setRole(staff.role);
    setFormError(null);
    setIsAddModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !phone.trim() || !email.trim() || !password.trim()) {
      setFormError('Please fill in Name, Phone, Login ID/Email, and Password.');
      return;
    }

    setIsSubmitting(true);
    setFormError(null);

    try {
      if (editingStaff) {
        await updateKitchenStaff(editingStaff.id, {
          name: name.trim(),
          phone: phone.trim(),
          email: email.trim().toLowerCase(),
          password: password.trim().slice(0, 20),
          role
        });
      } else {
        await addKitchenStaff({
          name: name.trim(),
          phone: phone.trim(),
          email: email.trim().toLowerCase(),
          password: password.trim().slice(0, 20),
          role,
          status: 'active'
        });
      }
      setIsAddModalOpen(false);
      resetForm();
    } catch (err: any) {
      setFormError(err.message || 'Failed to save kitchen staff.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleStatus = async (staff: KitchenStaff) => {
    const nextStatus = staff.status === 'active' ? 'inactive' : 'active';
    await updateKitchenStaff(staff.id, { status: nextStatus });
  };

  const handleConfirmDelete = async () => {
    if (!deletingStaff) return;
    setIsDeleting(true);
    try {
      await deleteKitchenStaff(deletingStaff.id);
      setDeletingStaff(null);
    } catch (err: any) {
      setFormError(err?.message || 'Failed to delete kitchen staff');
    } finally {
      setIsDeleting(false);
    }
  };

  const copyCredentials = (staff: KitchenStaff) => {
    const text = `Gidhaur Bakery Kitchen Portal Login:\nID / Email: ${staff.email}\nPassword: ${staff.password || ''}`;
    navigator.clipboard.writeText(text);
    setCopiedId(staff.id);
    setTimeout(() => setCopiedId(null), 2500);
  };

  const filteredStaff = staffList.filter(
    (s) =>
      s.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.phone.includes(searchQuery) ||
      s.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.role.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-[8px] bg-[#F2F2F7] border border-[#E5E5EA] text-[#007AFF] flex items-center justify-center shrink-0">
            <ChefHat className="w-4 h-4" />
          </div>
          <h2 className="font-bold text-[16px] tracking-[-0.015em] text-[#1D1D1F]">
            Kitchen Chefs &amp; Staff
          </h2>
          <span className="text-[12px] font-semibold text-[#1D1D1F] bg-[#F2F2F7] border border-[#E5E5EA] px-2 py-0.5 rounded-[6px] tabular-nums">
            {staffList.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-56">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#8E8E93]" />
            <input
              type="text"
              placeholder="Filter chef, station..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 font-medium text-[13px] text-[#1D1D1F] placeholder-[#8E8E93] focus:outline-none transition-all"
            />
          </div>

          {onDirectViewChef && staffList.length > 0 && (
            <button
              onClick={() => onDirectViewChef(staffList[0])}
              className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all flex items-center gap-1.5 shrink-0 cursor-pointer"
              title="Directly view live kitchen screen"
            >
              <UtensilsCrossed className="w-3.5 h-3.5 text-[#48484A]" />
              <span className="hidden md:inline">Open KDS</span>
            </button>
          )}

          <button
            onClick={handleOpenAdd}
            className="bg-[#007AFF] hover:bg-[#0066D6] text-white font-semibold text-[13px] tracking-[-0.01em] px-4 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all flex items-center gap-1.5 shrink-0 cursor-pointer"
            id="add-kitchen-staff-btn"
          >
            <Plus className="w-3.5 h-3.5 text-white" />
            <span>Add Chef</span>
          </button>
        </div>
      </div>

      {/* Staff Cards Grid */}
      {filteredStaff.length === 0 ? (
        <div className="bg-[#FFFFFF] backdrop-blur-none p-10 text-center rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] space-y-3">
          <div className="w-10 h-10 rounded-[10px] bg-[#F2F2F7] text-[#8E8E93] border border-[#E5E5EA] flex items-center justify-center mx-auto">
            <ChefHat className="w-5 h-5" />
          </div>
          <h3 className="font-bold text-[16px] text-[#1D1D1F]">
            No Kitchen Staff Registered
          </h3>
          <button
            onClick={handleOpenAdd}
            className="bg-[#007AFF] hover:bg-[#0066D6] text-white font-semibold text-[13px] tracking-[-0.01em] px-4 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all cursor-pointer"
          >
            + Add First Chef
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {filteredStaff.map((staff) => {
            const isPendingFirstLogin = !staff.hasLoggedInOnce;
            return (
            <div
              key={staff.id}
              className={`bg-[#FFFFFF] backdrop-blur-none p-4 rounded-[12px] border flex flex-col justify-between transition-all ${
                staff.status === 'active'
                  ? 'border-[#E5E5EA] hover:border-[#D1D1D6]'
                  : 'border-[#E5E5EA] opacity-60'
              }`}
              id={`staff-card-${staff.id}`}
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="relative w-8 h-8 rounded-[8px] bg-[#F2F2F7] border border-[#E5E5EA] text-[#1D1D1F] flex items-center justify-center font-semibold text-xs shrink-0">
                      <ChefHat className="w-4 h-4 text-[#007AFF]" />
                      {isPendingFirstLogin && (
                        <span
                          className="absolute -top-1 -right-1 flex h-2.5 w-2.5"
                          title="Pending first login"
                        >
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#FF9500] opacity-75" />
                          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#FF9500]" />
                        </span>
                      )}
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h3 className="font-bold text-[16px] tracking-[-0.015em] text-[#1D1D1F]">
                          {staff.name}
                        </h3>
                        {isPendingFirstLogin && (
                          <span
                            className="inline-flex items-center gap-1 bg-[#FF9500]/10 text-[#C96F00] border border-[#FF9500]/25 text-[12px] font-semibold px-2 py-0.5 rounded-[6px]"
                            title="Orange dot stays until this ID completes its first login"
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-[#FF9500] animate-pulse" />
                            <span>New</span>
                          </span>
                        )}
                      </div>
                      <span className="inline-block px-2 py-0.5 rounded-[6px] bg-[#F2F2F7] border border-[#E5E5EA] text-[12px] font-semibold text-[#1D1D1F] mt-0.5">
                        {staff.role}
                      </span>
                    </div>
                  </div>

                  <button
                    onClick={() => handleToggleStatus(staff)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] text-[13px] font-semibold tracking-[-0.01em] cursor-pointer border ${
                      staff.status === 'active'
                        ? 'bg-[#34C759]/10 text-[#248A3D] border-[#34C759]/25'
                        : 'bg-[#F2F2F7] text-[#48484A] border-[#E5E5EA]'
                    }`}
                  >
                    <Power className="w-3 h-3" />
                    <span>{staff.status === 'active' ? 'Active' : 'Inactive'}</span>
                  </button>
                </div>

                <div className="space-y-1.5 bg-[#F2F2F7] p-3 rounded-[10px] border border-[#E5E5EA] text-xs">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[#1D1D1F] text-[12px] font-semibold">
                      <Phone className="w-3 h-3 text-[#48484A]" /> Phone
                    </span>
                    <a href={`tel:${staff.phone}`} className="font-bold text-[13px] text-[#1D1D1F] hover:underline tabular-nums">
                      {staff.phone}
                    </a>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[#1D1D1F] text-[12px] font-semibold">
                      <Mail className="w-3 h-3 text-[#48484A]" /> ID / Email
                    </span>
                    <span className="text-[12px] font-semibold text-[#1D1D1F] truncate max-w-[160px] flex items-center gap-1.5">
                      {isPendingFirstLogin && (
                        <span className="w-2 h-2 rounded-full bg-[#FF9500] animate-pulse shrink-0" title="Not logged in yet" />
                      )}
                      <span className="truncate">{staff.email}</span>
                    </span>
                  </div>

                  <div className="flex items-center justify-between pt-1.5 border-t border-[#E5E5EA]">
                    <span className="flex items-center gap-1.5 text-[#1D1D1F] text-[12px] font-semibold">
                      <KeyRound className="w-3 h-3 text-[#48484A]" /> PIN
                    </span>
                    <span className="text-[12px] font-bold text-[#1D1D1F] bg-[#FFFFFF] px-2 py-0.5 rounded-[6px] border border-[#E5E5EA]">
                      {staff.password || '••••'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="pt-3 mt-3 border-t border-[#E5E5EA] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {onDirectViewChef && (
                    <button
                      onClick={() => onDirectViewChef(staff)}
                      className="bg-[#007AFF] hover:bg-[#0066D6] text-white font-semibold text-[13px] tracking-[-0.01em] px-3 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all flex items-center gap-1 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5 text-white" />
                      <span>Open KDS</span>
                    </button>
                  )}

                  <button
                    onClick={() => copyCredentials(staff)}
                    className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all flex items-center gap-1 cursor-pointer"
                  >
                    {copiedId === staff.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#248A3D]" />
                        <span className="text-[#248A3D]">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#48484A]" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    onClick={() => handleOpenEdit(staff)}
                    className="p-1.5 rounded-[6px] text-[#48484A] hover:text-[#1D1D1F] hover:bg-[#F2F2F7] font-semibold text-[13px] tracking-[-0.01em] transition-colors cursor-pointer"
                    title="Edit Staff"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => setDeletingStaff(staff)}
                    className="text-[#48484A] hover:text-[#FF3B30] hover:bg-[#FF3B30]/10 rounded-[6px] p-1.5 font-semibold text-[13px] tracking-[-0.01em] transition-colors cursor-pointer"
                    title="Delete Staff"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Kitchen Staff Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/25 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[#FFFFFF] backdrop-blur-none max-w-md w-full p-5 rounded-[16px] border border-[#E5E5EA] shadow-[0_12px_32px_rgba(0,0,0,0.12)] space-y-4">
            <div className="flex items-center justify-between border-b border-[#E5E5EA] pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-[8px] bg-[#F2F2F7] border border-[#E5E5EA] text-[#007AFF] flex items-center justify-center">
                  <ChefHat className="w-4 h-4" />
                </div>
                <h3 className="font-bold text-[16px] tracking-[-0.015em] text-[#1D1D1F]">
                  {editingStaff ? 'Edit Kitchen Staff' : 'Add Kitchen Chef'}
                </h3>
              </div>
              <button
                onClick={() => setIsAddModalOpen(false)}
                className="text-[#48484A] hover:text-[#1D1D1F] p-1 font-semibold text-[13px] tracking-[-0.01em] cursor-pointer"
              >
                ✕
              </button>
            </div>

            {formError && (
              <div className="p-3 rounded-[10px] bg-[#FF3B30]/10 border border-[#FF3B30]/25 text-[12px] text-[#D70015] font-semibold">
                {formError}
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-3">
              <div>
                <label className="block text-[12px] font-semibold text-[#1D1D1F] mb-1">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Vikram Singh"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 font-medium text-[13px] text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-semibold text-[#1D1D1F] mb-1">
                    Phone Number *
                  </label>
                  <input
                    type="tel"
                    required
                    placeholder="+91 98765 43210"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full px-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 font-medium text-[13px] text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[12px] font-semibold text-[#1D1D1F] mb-1">
                    Station / Role
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Head Chef"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className="w-full px-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 font-medium text-[13px] text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                  />
                </div>
              </div>

              <div className="p-3.5 rounded-[12px] bg-[#F2F2F7] border border-[#E5E5EA] space-y-3">
                <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#1D1D1F]">
                  <ShieldCheck className="w-4 h-4 text-[#007AFF]" />
                  <span>Portal Credentials</span>
                </div>

                <div>
                  <label className="block text-[12px] font-semibold text-[#1D1D1F] mb-1">
                    Login ID / Email *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. chef1 or chef.vikram@gmail.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 font-medium text-[13px] text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[12px] font-semibold text-[#1D1D1F] mb-1">
                    Login PIN / Password (4–20 Chars) *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={20}
                    placeholder="Enter password or PIN"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 font-medium text-[13px] text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-1.5 rounded-[8px] bg-[#F2F2F7] border border-[#E5E5EA] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-1.5 rounded-[8px] bg-[#007AFF] hover:bg-[#0066D6] text-white font-semibold text-[13px] tracking-[-0.01em] shadow-[0_1px_2px_rgba(0,122,255,0.2)] flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{editingStaff ? 'Update' : 'Create'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingStaff && (
        <div className="fixed inset-0 z-50 bg-black/25 flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] border border-[#E5E5EA] shadow-[0_12px_32px_rgba(0,0,0,0.12)] max-w-sm w-full p-5 space-y-4">
            <div className="space-y-1">
              <span className="text-[12px] font-semibold text-[#48484A] block">
                Confirm Removal
              </span>
              <h4 className="font-bold text-[16px] tracking-[-0.015em] text-[#1D1D1F]">
                Remove {deletingStaff.name}?
              </h4>
            </div>
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeletingStaff(null)}
                className="flex-1 py-2 rounded-[8px] text-[13px] font-semibold tracking-[-0.01em] text-[#1D1D1F] bg-[#F2F2F7] border border-[#E5E5EA] hover:bg-[#E5E5EA] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="flex-1 py-2 rounded-[8px] text-[13px] font-semibold tracking-[-0.01em] text-white bg-[#FF3B30] hover:bg-[#D70015] cursor-pointer disabled:opacity-50"
              >
                {isDeleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

KitchenStaffManagement.displayName = 'KitchenStaffManagement';
