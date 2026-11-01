import React, { useState } from 'react';
import {
  Bike,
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
  Smartphone
} from 'lucide-react';
import { DeliveryAgent } from '../../types';
import { addDeliveryAgent, updateDeliveryAgent, deleteDeliveryAgent } from '../../services/staffService';

interface DeliveryAgentsManagementProps {
  agents: DeliveryAgent[];
  onDirectViewAgent?: (agent: DeliveryAgent) => void;
}

export const DeliveryAgentsManagement = React.memo<DeliveryAgentsManagementProps>(({
  agents,
  onDirectViewAgent
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingAgent, setEditingAgent] = useState<DeliveryAgent | null>(null);
  const [deletingAgent, setDeletingAgent] = useState<DeliveryAgent | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [vehicleType, setVehicleType] = useState('Bike');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const resetForm = () => {
    setName('');
    setPhone('');
    setEmail('');
    setPassword('');
    setVehicleType('Bike');
    setVehicleNumber('');
    setFormError(null);
    setEditingAgent(null);
  };

  const handleOpenAdd = () => {
    resetForm();
    setIsAddModalOpen(true);
  };

  const handleOpenEdit = (agent: DeliveryAgent) => {
    setEditingAgent(agent);
    setName(agent.name);
    setPhone(agent.phone);
    setEmail(agent.email);
    setPassword(agent.password || '');
    setVehicleType(agent.vehicleType || 'Bike');
    setVehicleNumber(agent.vehicleNumber || '');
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
      if (editingAgent) {
        await updateDeliveryAgent(editingAgent.id, {
          name: name.trim(),
          phone: phone.trim(),
          email: email.trim().toLowerCase(),
          password: password.trim().slice(0, 20),
          vehicleType,
          vehicleNumber: vehicleNumber.trim()
        });
      } else {
        await addDeliveryAgent({
          name: name.trim(),
          phone: phone.trim(),
          email: email.trim().toLowerCase(),
          password: password.trim().slice(0, 20),
          vehicleType,
          vehicleNumber: vehicleNumber.trim(),
          status: 'active'
        });
      }
      setIsAddModalOpen(false);
      resetForm();
    } catch (err: any) {
      setFormError(err.message || 'Failed to save delivery agent.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleStatus = async (agent: DeliveryAgent) => {
    const nextStatus = agent.status === 'active' ? 'inactive' : 'active';
    await updateDeliveryAgent(agent.id, { status: nextStatus });
  };

  const handleConfirmDelete = async () => {
    if (!deletingAgent) return;
    setIsDeleting(true);
    try {
      await deleteDeliveryAgent(deletingAgent.id);
      setDeletingAgent(null);
    } catch (err: any) {
      setFormError(err?.message || 'Failed to delete delivery agent');
    } finally {
      setIsDeleting(false);
    }
  };

  const copyCredentials = (agent: DeliveryAgent) => {
    const text = `Gidhaur Bakery Delivery Portal Login:\nID / Email: ${agent.email}\nPassword: ${agent.password || ''}`;
    navigator.clipboard.writeText(text);
    setCopiedId(agent.id);
    setTimeout(() => setCopiedId(null), 2500);
  };

  const filteredAgents = agents.filter(
    (a) =>
      a.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      a.phone.includes(searchQuery) ||
      a.email.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-[8px] bg-[#F2F2F7] border border-[#E5E5EA] text-[#007AFF] flex items-center justify-center shrink-0">
            <Bike className="w-4 h-4" />
          </div>
          <h2 className="font-bold text-[16px] tracking-[-0.015em] text-[#1D1D1F]">
            Delivery Agents
          </h2>
          <span className="text-[12px] font-semibold text-[#1D1D1F] bg-[#F2F2F7] border border-[#E5E5EA] px-2 py-0.5 rounded-[6px] tabular-nums">
            {agents.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-56">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#8E8E93]" />
            <input
              type="text"
              placeholder="Filter rider, phone..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 font-medium text-[13px] text-[#1D1D1F] placeholder-[#8E8E93] focus:outline-none transition-all"
            />
          </div>

          {onDirectViewAgent && agents.length > 0 && (
            <button
              onClick={() => onDirectViewAgent(agents[0])}
              className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3.5 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all flex items-center gap-1.5 shrink-0 cursor-pointer"
              title="Directly view rider screen"
            >
              <Smartphone className="w-3.5 h-3.5 text-[#48484A]" />
              <span className="hidden md:inline">Live Screen</span>
            </button>
          )}

          <button
            onClick={handleOpenAdd}
            className="bg-[#007AFF] hover:bg-[#0066D6] text-white font-semibold text-[13px] tracking-[-0.01em] px-4 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all flex items-center gap-1.5 shrink-0 cursor-pointer"
            id="add-delivery-agent-btn"
          >
            <Plus className="w-3.5 h-3.5 text-white" />
            <span>Add Rider</span>
          </button>
        </div>
      </div>

      {/* Agents Cards Grid */}
      {filteredAgents.length === 0 ? (
        <div className="bg-[#FFFFFF] backdrop-blur-none p-10 text-center rounded-[16px] border border-[#E5E5EA] shadow-[0_1px_2px_rgba(0,0,0,0.04)] space-y-3">
          <div className="w-10 h-10 rounded-[10px] bg-[#F2F2F7] border border-[#E5E5EA] text-[#8E8E93] flex items-center justify-center mx-auto">
            <Bike className="w-5 h-5" />
          </div>
          <h3 className="font-bold text-[16px] text-[#1D1D1F]">
            No Delivery Agents Found
          </h3>
          <button
            onClick={handleOpenAdd}
            className="bg-[#007AFF] hover:bg-[#0066D6] text-white font-semibold text-[13px] tracking-[-0.01em] px-4 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all cursor-pointer"
          >
            + Add First Rider
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {filteredAgents.map((agent) => {
            const isPendingFirstLogin = !agent.hasLoggedInOnce;
            return (
            <div
              key={agent.id}
              className={`bg-[#FFFFFF] backdrop-blur-none p-4 rounded-[12px] border flex flex-col justify-between transition-all ${
                agent.status === 'active'
                  ? 'border-[#E5E5EA] hover:border-[#D1D1D6]'
                  : 'border-[#E5E5EA] opacity-60'
              }`}
              id={`agent-card-${agent.id}`}
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="relative w-8 h-8 rounded-[8px] bg-[#F2F2F7] text-[#007AFF] border border-[#E5E5EA] flex items-center justify-center font-semibold text-xs shrink-0">
                      <Bike className="w-4 h-4" />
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
                          {agent.name}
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
                        {agent.vehicleType || 'Bike'} {agent.vehicleNumber ? `· ${agent.vehicleNumber}` : ''}
                      </span>
                    </div>
                  </div>

                  <button
                    onClick={() => handleToggleStatus(agent)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] text-[13px] font-semibold tracking-[-0.01em] cursor-pointer border ${
                      agent.status === 'active'
                        ? 'bg-[#34C759]/10 text-[#248A3D] border-[#34C759]/25'
                        : 'bg-[#F2F2F7] text-[#48484A] border-[#E5E5EA]'
                    }`}
                  >
                    <Power className="w-3 h-3" />
                    <span>{agent.status === 'active' ? 'Active' : 'Inactive'}</span>
                  </button>
                </div>

                <div className="space-y-1.5 bg-[#F2F2F7] p-3 rounded-[10px] border border-[#E5E5EA] text-xs">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[#1D1D1F] text-[12px] font-semibold">
                      <Phone className="w-3 h-3 text-[#48484A]" /> Phone
                    </span>
                    <a href={`tel:${agent.phone}`} className="font-bold text-[13px] text-[#1D1D1F] hover:underline tabular-nums">
                      {agent.phone}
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
                      <span className="truncate">{agent.email}</span>
                    </span>
                  </div>

                  <div className="flex items-center justify-between pt-1.5 border-t border-[#E5E5EA]">
                    <span className="flex items-center gap-1.5 text-[#1D1D1F] text-[12px] font-semibold">
                      <KeyRound className="w-3 h-3 text-[#48484A]" /> PIN
                    </span>
                    <span className="text-[12px] font-bold text-[#1D1D1F] bg-[#FFFFFF] px-2 py-0.5 rounded-[6px] border border-[#E5E5EA]">
                      {agent.password || '••••'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-center text-xs">
                  <div className="bg-[#F2F2F7] p-2 rounded-[10px] border border-[#E5E5EA]">
                    <span className="text-[12px] text-[#48484A] font-semibold block">Delivered</span>
                    <span className="font-bold text-[14px] text-[#1D1D1F] tabular-nums">
                      {agent.totalDeliveredCount || 0}
                    </span>
                  </div>
                  <div className="bg-[#F2F2F7] p-2 rounded-[10px] border border-[#E5E5EA]">
                    <span className="text-[12px] text-[#48484A] font-semibold block">Active Now</span>
                    <span className="font-bold text-[14px] text-[#248A3D] tabular-nums">
                      {agent.activeOrdersCount || 0}
                    </span>
                  </div>
                </div>
              </div>

              <div className="pt-3 mt-3 border-t border-[#E5E5EA] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {onDirectViewAgent && (
                    <button
                      onClick={() => onDirectViewAgent(agent)}
                      className="bg-[#007AFF] hover:bg-[#0066D6] text-white font-semibold text-[13px] tracking-[-0.01em] px-3 py-1.5 rounded-[8px] shadow-[0_1px_2px_rgba(0,122,255,0.2)] active:scale-[0.98] transition-all flex items-center gap-1 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5 text-white" />
                      <span>Open Screen</span>
                    </button>
                  )}

                  <button
                    onClick={() => copyCredentials(agent)}
                    className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#1D1D1F] font-semibold text-[13px] tracking-[-0.01em] px-3 py-1.5 rounded-[8px] border border-[#E5E5EA] active:scale-[0.98] transition-all flex items-center gap-1 cursor-pointer"
                  >
                    {copiedId === agent.id ? (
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
                    onClick={() => handleOpenEdit(agent)}
                    className="p-1.5 rounded-[6px] text-[#48484A] hover:text-[#1D1D1F] hover:bg-[#F2F2F7] font-semibold text-[13px] tracking-[-0.01em] transition-colors cursor-pointer"
                    title="Edit Agent"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => setDeletingAgent(agent)}
                    className="text-[#48484A] hover:text-[#FF3B30] hover:bg-[#FF3B30]/10 rounded-[6px] p-1.5 font-semibold text-[13px] tracking-[-0.01em] transition-colors cursor-pointer"
                    title="Delete Agent"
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

      {/* Add / Edit Delivery Agent Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/25 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[#FFFFFF] backdrop-blur-none max-w-md w-full p-5 rounded-[16px] border border-[#E5E5EA] shadow-[0_12px_32px_rgba(0,0,0,0.12)] space-y-4">
            <div className="flex items-center justify-between border-b border-[#E5E5EA] pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-[8px] bg-[#F2F2F7] border border-[#E5E5EA] text-[#007AFF] flex items-center justify-center">
                  <Bike className="w-4 h-4" />
                </div>
                <h3 className="font-bold text-[16px] tracking-[-0.015em] text-[#1D1D1F]">
                  {editingAgent ? 'Edit Delivery Agent' : 'Add Delivery Agent'}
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
                  placeholder="e.g. Rahul Kumar"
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
                    Vehicle Type
                  </label>
                  <select
                    value={vehicleType}
                    onChange={(e) => setVehicleType(e.target.value)}
                    className="w-full px-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 font-medium text-[13px] text-[#1D1D1F] focus:outline-none"
                  >
                    <option value="Bike">Motorcycle / Bike</option>
                    <option value="Scooter">Scooter</option>
                    <option value="Electric Vehicle">Electric Bike / EV</option>
                    <option value="Bicycle">Bicycle</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-[#1D1D1F] mb-1">
                  Vehicle Number Plate (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. BR 46 A 1234"
                  value={vehicleNumber}
                  onChange={(e) => setVehicleNumber(e.target.value)}
                  className="w-full px-3 py-2 rounded-[8px] bg-[#FFFFFF] border border-[#D1D1D6] focus:border-[#007AFF] focus:ring-2 focus:ring-[#007AFF]/20 font-medium text-[13px] text-[#1D1D1F] placeholder:text-[#8E8E93] focus:outline-none"
                />
              </div>

              <div className="p-3.5 rounded-[12px] bg-[#F2F2F7] border border-[#E5E5EA] space-y-3">
                <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#1D1D1F]">
                  <ShieldCheck className="w-4 h-4 text-[#007AFF]" />
                  <span>Rider Login Credentials</span>
                </div>

                <div>
                  <label className="block text-[12px] font-semibold text-[#1D1D1F] mb-1">
                    Login ID / Email *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. rider1 or rahul@gmail.com"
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
                  <span>{editingAgent ? 'Update' : 'Create'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingAgent && (
        <div className="fixed inset-0 z-50 bg-black/25 flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] backdrop-blur-none rounded-[16px] border border-[#E5E5EA] shadow-[0_12px_32px_rgba(0,0,0,0.12)] max-w-sm w-full p-5 space-y-4">
            <div className="space-y-1">
              <span className="text-[12px] font-semibold text-[#48484A] block">
                Confirm Removal
              </span>
              <h4 className="font-bold text-[16px] tracking-[-0.015em] text-[#1D1D1F]">
                Remove {deletingAgent.name}?
              </h4>
            </div>
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeletingAgent(null)}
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

DeliveryAgentsManagement.displayName = 'DeliveryAgentsManagement';
