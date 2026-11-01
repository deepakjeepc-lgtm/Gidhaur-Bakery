import React, { useState, useEffect } from 'react';
import {
  UserPlus,
  Trash2,
  Edit2,
  KeyRound,
  Mail,
  User,
  Phone,
  CheckCircle2,
  AlertCircle,
  Eye,
  EyeOff
} from 'lucide-react';
import {
  AdminAccount,
  getLocalAdminAccounts,
  subscribeToAdminAccounts,
  addAdminAccount,
  updateAdminAccount,
  deleteAdminAccount
} from '../../services/staffService';

export const AdminAccountsManagement = React.memo(() => {
  const [admins, setAdmins] = useState<AdminAccount[]>(() => getLocalAdminAccounts());
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingAdmin, setEditingAdmin] = useState<AdminAccount | null>(null);
  const [deletingAdmin, setDeletingAdmin] = useState<AdminAccount | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'admin' | 'manager'>('admin');
  const [phone, setPhone] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [visiblePasswords, setVisiblePasswords] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const unsub = subscribeToAdminAccounts((updated) => {
      setAdmins(updated);
    });
    return () => unsub();
  }, []);

  const togglePasswordVisibility = (adminId: string) => {
    setVisiblePasswords((prev) => ({
      ...prev,
      [adminId]: !prev[adminId]
    }));
  };

  const openAddModal = () => {
    setName('');
    setEmail('');
    setPassword('');
    setRole('admin');
    setPhone('');
    setFormError(null);
    setEditingAdmin(null);
    setIsAddModalOpen(true);
  };

  const openEditModal = (admin: AdminAccount) => {
    setName(admin.name);
    setEmail(admin.email);
    setPassword(admin.password || '');
    setRole(admin.role === 'manager' ? 'manager' : 'admin');
    setPhone(admin.phone || '');
    setFormError(null);
    setEditingAdmin(admin);
    setIsAddModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    const cleanPassword = password.trim().slice(0, 20);

    if (!cleanName) {
      setFormError('Admin name is required.');
      return;
    }
    if (!cleanEmail) {
      setFormError('Please enter a valid Login ID or Email.');
      return;
    }
    if (!cleanPassword || cleanPassword.length < 4) {
      setFormError('Password must be between 4 and 20 characters.');
      return;
    }

    setIsSubmitting(true);
    setFormError(null);

    try {
      if (editingAdmin) {
        await updateAdminAccount(editingAdmin.id, {
          name: cleanName,
          email: cleanEmail,
          password: cleanPassword,
          role,
          phone: phone.trim()
        });
        setSuccessMessage(`Admin "${cleanName}" updated & synced to Firebase Auth!`);
      } else {
        const exists = admins.some((a) => a.email.toLowerCase() === cleanEmail);
        if (exists) {
          setFormError('An admin with this Login ID / Email already exists.');
          setIsSubmitting(false);
          return;
        }
        await addAdminAccount({
          name: cleanName,
          email: cleanEmail,
          password: cleanPassword,
          role,
          phone: phone.trim()
        });
        setSuccessMessage(`New admin "${cleanName}" created & provisioned in Firebase Auth!`);
      }

      setAdmins(getLocalAdminAccounts());
      setIsAddModalOpen(false);
      setTimeout(() => setSuccessMessage(null), 3500);
    } catch (err: any) {
      setFormError(err.message || 'Failed to save admin account.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deletingAdmin) return;
    const success = await deleteAdminAccount(deletingAdmin.id);
    if (success) {
      setSuccessMessage(`Admin "${deletingAdmin.name}" removed permanently.`);
      setAdmins(getLocalAdminAccounts());
    } else {
      setFormError('Could not remove admin account.');
    }
    setDeletingAdmin(null);
    setTimeout(() => {
      setSuccessMessage(null);
      setFormError(null);
    }, 3500);
  };

  return (
    <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 sm:p-5 space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E5E5EA]">
        <div className="flex items-center gap-2.5">
          <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-[6px] bg-[#F2F2F7] text-[#48484A] border border-[#E5E5EA]">
            Firebase Auth
          </span>
          <div className="flex items-center gap-2">
            <h3 className="font-bold text-[16px] tracking-[-0.015em] text-[#1D1D1F]">
              Admin Accounts
            </h3>
            <span className="text-[12px] font-semibold px-2 py-0.5 rounded-[6px] bg-[#F2F2F7] text-[#1D1D1F] border border-[#E5E5EA] tabular-nums">
              {admins.length}
            </span>
          </div>
        </div>

        <button
          onClick={openAddModal}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-[8px] bg-[#007AFF] hover:bg-[#0066D6] text-[#FFFFFF] text-[13px] font-semibold tracking-[-0.01em] shadow-[0_1px_2px_rgba(0,122,255,0.2)] cursor-pointer self-start sm:self-auto shrink-0 transition-all"
          id="add-admin-btn"
        >
          <UserPlus className="w-3.5 h-3.5" />
          <span>Add Admin</span>
        </button>
      </div>

      {successMessage && (
        <div className="p-3 rounded-[10px] bg-[#34C759]/12 border border-[#34C759]/25 text-[13px] font-semibold text-[#248A3D] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#248A3D] shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Admin Cards List */}
      {admins.length === 0 ? (
        <div className="p-6 text-center bg-[#F9F9FB] rounded-[12px] border border-[#E5E5EA] space-y-2">
          <p className="text-[13px] font-medium text-[#636366]">
            No extra manual Admin IDs added yet. Your primary Firebase login is active.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {admins.map((admin) => {
            const isPwVisible = visiblePasswords[admin.id];
            const isPendingFirstLogin = !admin.hasLoggedInOnce;

            return (
              <div
                key={admin.id}
                className="p-4 rounded-[12px] border border-[#E5E5EA] hover:border-[#D1D1D6] bg-[#FFFFFF] backdrop-blur-none transition-all"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="relative w-8 h-8 rounded-[8px] border border-[#E5E5EA] bg-[#F2F2F7] text-[#1D1D1F] flex items-center justify-center font-bold text-xs shrink-0">
                      {admin.name.substring(0, 2).toUpperCase()}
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
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-[15px] text-[#1D1D1F] truncate">
                          {admin.name}
                        </span>
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-[6px] bg-[#F2F2F7] text-[#48484A] border border-[#E5E5EA]">
                          {admin.role === 'manager' ? 'Manager' : 'Admin'}
                        </span>
                        {isPendingFirstLogin && (
                          <span
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[#FF9500]/12 border border-[#FF9500]/25 text-[11px] font-semibold text-[#C96F00]"
                            title="Orange dot stays until this ID completes its first login"
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-[#FF9500] animate-pulse" />
                            <span>New</span>
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#636366] mt-0.5 truncate">
                        <Mail className="w-3 h-3 text-[#8E8E93] shrink-0" />
                        <span className="truncate">{admin.email}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => openEditModal(admin)}
                      className="p-1.5 rounded-[7px] text-[#636366] hover:text-[#1D1D1F] hover:bg-[#F2F2F7] cursor-pointer transition-colors"
                      title="Edit Admin"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => setDeletingAdmin(admin)}
                      className="p-1.5 rounded-[7px] text-[#8E8E93] hover:text-[#FF3B30] hover:bg-[#FF3B30]/10 cursor-pointer transition-colors"
                      title="Delete Admin"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="mt-3 pt-2.5 border-t border-[#E5E5EA] flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <KeyRound className="w-3.5 h-3.5 text-[#636366]" />
                    <span className="text-[#636366] text-[12px] font-semibold">PIN:</span>
                    <span className="text-[#1D1D1F] font-bold text-[13px]">
                      {isPwVisible ? (admin.password || '••••') : '••••••••'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => togglePasswordVisibility(admin.id)}
                    className="text-[#636366] hover:text-[#1D1D1F] p-1 cursor-pointer"
                    title={isPwVisible ? 'Hide password' : 'Show password'}
                  >
                    {isPwVisible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Admin Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/25 flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] border border-[#E5E5EA] shadow-[0_12px_32px_rgba(0,0,0,0.12)] max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E5E5EA]">
              <div>
                <span className="text-[11px] font-semibold text-[#636366] block">
                  Firebase Auth Provisioning
                </span>
                <h4 className="font-bold text-[16px] tracking-[-0.015em] text-[#1D1D1F]">
                  {editingAdmin ? 'Edit Administrator' : 'Add Administrator'}
                </h4>
              </div>
              <button
                onClick={() => setIsAddModalOpen(false)}
                className="w-7 h-7 rounded-[7px] border border-[#E5E5EA] bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#48484A] hover:text-[#1D1D1F] flex items-center justify-center cursor-pointer font-semibold"
              >
                ✕
              </button>
            </div>

            {formError && (
              <div className="p-3 rounded-[10px] bg-[#FF3B30]/10 border border-[#FF3B30]/25 text-[12px] font-semibold text-[#D70015] flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-[#D70015] shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3">
              <div>
                <label className="block text-[12px] font-semibold text-[#1D1D1F] mb-1">
                  Full Name
                </label>
                <div className="relative">
                  <User className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#8E8E93]" />
                  <input
                    type="text"
                    required
                    placeholder="e.g. Vikash Kumar"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-[#1D1D1F] mb-1">
                  Login ID or Email
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#8E8E93]" />
                  <input
                    type="text"
                    required
                    placeholder="e.g. vikash@swadeep.com or vikash01"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-[#1D1D1F] mb-1">
                  Login Password / PIN (Max 20 Chars)
                </label>
                <div className="relative">
                  <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#8E8E93]" />
                  <input
                    type="text"
                    required
                    maxLength={20}
                    placeholder="Min 4 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value.slice(0, 20))}
                    className="w-full pl-9 pr-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-semibold text-[#1D1D1F] mb-1">
                    Role
                  </label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-medium text-[#1D1D1F] focus:outline-none cursor-pointer"
                  >
                    <option value="admin">Full Admin</option>
                    <option value="manager">Store Manager</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[12px] font-semibold text-[#1D1D1F] mb-1">
                    Phone (Optional)
                  </label>
                  <div className="relative">
                    <Phone className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#8E8E93]" />
                    <input
                      type="tel"
                      placeholder="Phone"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="w-full pl-8 pr-2 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] text-[13px] font-medium text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-3 flex items-center justify-end gap-2 border-t border-[#E5E5EA]">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-1.5 rounded-[8px] text-[13px] font-semibold tracking-[-0.01em] text-[#1D1D1F] bg-[#F2F2F7] border border-[#E5E5EA] hover:bg-[#E5E5EA] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-1.5 rounded-[8px] bg-[#007AFF] hover:bg-[#0066D6] disabled:opacity-50 text-[#FFFFFF] text-[13px] font-semibold tracking-[-0.01em] shadow-sm cursor-pointer"
                >
                  {isSubmitting ? 'Saving...' : editingAdmin ? 'Update' : 'Create'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingAdmin && (
        <div className="fixed inset-0 z-50 bg-black/25 flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] border border-[#E5E5EA] shadow-[0_12px_32px_rgba(0,0,0,0.12)] max-w-sm w-full p-5 space-y-4">
            <div className="space-y-1">
              <span className="text-[12px] font-semibold text-[#48484A] block">
                Confirm Removal
              </span>
              <h4 className="font-bold text-[16px] tracking-[-0.015em] text-[#1D1D1F]">
                Delete {deletingAdmin.name}?
              </h4>
              <p className="text-[12px] font-medium text-[#636366]">This user will lose access to the console immediately.</p>
            </div>
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeletingAdmin(null)}
                className="flex-1 py-2 rounded-[8px] text-[13px] font-semibold tracking-[-0.01em] text-[#1D1D1F] bg-[#F2F2F7] border border-[#E5E5EA] hover:bg-[#E5E5EA] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDelete}
                className="flex-1 py-2 rounded-[8px] text-[13px] font-semibold tracking-[-0.01em] text-[#FFFFFF] bg-[#FF3B30] hover:bg-[#D70015] cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

AdminAccountsManagement.displayName = 'AdminAccountsManagement';
