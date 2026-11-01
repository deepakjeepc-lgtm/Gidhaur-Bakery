import React, { useState } from 'react';
import {
  ArrowLeft,
  Eye,
  EyeOff,
  User,
  Phone,
  Mail,
  Lock,
  Check,
  Loader2,
  AlertCircle,
  ShieldCheck,
  X,
} from 'lucide-react';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { auth } from '../firebase/config';
import { triggerHaptic } from '../utils/haptics';
import {
  registerCustomerAccount,
  loginCustomerAccount,
  fetchCustomerProfile,
  updateCustomerProfile,
  CustomerProfileData,
  isUserAdminEmail,
  syncRoleSessionForUser,
} from './customerUserHelper';
import { GBCoin } from './GBCoin';

interface CustomerAuthScreenProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthSuccess: (profile: CustomerProfileData) => void;
}

export const CustomerAuthScreen: React.FC<CustomerAuthScreenProps> = ({
  isOpen,
  onClose,
  onAuthSuccess,
}) => {
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');

  // Login Form State
  const [loginId, setLoginId] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Register Form State
  const [regFullName, setRegFullName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfPassword, setRegConfPassword] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [showRegConfPassword, setShowRegConfPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  // Loading & Error States
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  // Google Sign In Handler
  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    setIsLoading(true);
    triggerHaptic('medium');

    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const result = await signInWithPopup(auth, provider);
      const gUser = result.user;
      const effectiveEmail = gUser.email || '';

      // Check if this user account profile document ALREADY exists in Firestore
      const existingProfile = await fetchCustomerProfile(gUser.uid);

      if (!existingProfile) {
        // Account does NOT exist in Firestore yet!
        // Do not sign in automatically — redirect user to Create Account with Google details pre-filled.
        setRegFullName(gUser.displayName || '');
        setRegEmail(effectiveEmail);
        if (gUser.phoneNumber) {
          setRegPhone(gUser.phoneNumber);
        }
        setAuthMode('register');
        setErrorMsg('Account not found for this Google email. Please complete registration below to create your account.');
        triggerHaptic('warning');
        return;
      }

      // Account DOES exist in Firestore! Synchronize role & sign in
      const effectiveRole = isUserAdminEmail(effectiveEmail)
        ? 'admin'
        : existingProfile.role || 'user';
      let profile = existingProfile;
      if (profile.role !== effectiveRole || !profile.phoneVerified) {
        profile = { ...profile, role: effectiveRole, phoneVerified: true };
        await updateCustomerProfile(gUser.uid, { role: effectiveRole, phoneVerified: true });
      }

      syncRoleSessionForUser(gUser, profile);
      triggerHaptic('success');
      onAuthSuccess(profile);
    } catch (err: any) {
      console.warn('Google Sign In note:', err?.message || err);
      if (err?.code !== 'auth/popup-closed-by-user') {
        setErrorMsg(err?.message || 'Google authentication failed. Please try again.');
      }
      triggerHaptic('warning');
    } finally {
      setIsLoading(false);
    }
  };

  // Password Login Handler
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanId = loginId.trim();
    const cleanPw = loginPassword.trim();

    if (!cleanId || !cleanPw) {
      setErrorMsg('Please enter your Email Address and password.');
      return;
    }

    setIsLoading(true);
    triggerHaptic('medium');

    try {
      const result = await loginCustomerAccount(cleanId, cleanPw);
      triggerHaptic('success');
      if (result.profile) {
        onAuthSuccess(result.profile);
      } else {
        onClose();
      }
    } catch (err: any) {
      const msg = err?.message || '';
      if (msg.includes('user-not-found') || msg.includes('invalid-credential')) {
        setErrorMsg('Invalid credentials. If you are new, tap Create Account below.');
      } else if (msg.includes('wrong-password')) {
        setErrorMsg('Incorrect password. Please verify and try again.');
      } else {
        setErrorMsg(err?.message || 'Login failed. Please check credentials.');
      }
      triggerHaptic('warning');
    } finally {
      setIsLoading(false);
    }
  };

  // Register Form Handler
  const handleRegisterFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanName = regFullName.trim();
    const cleanPhone = regPhone.trim();
    const cleanEmail = regEmail.trim();
    const cleanPw = regPassword.trim();
    const cleanConfPw = regConfPassword.trim();

    if (!cleanName) {
      setErrorMsg('Please enter your Full Name.');
      return;
    }
    if (!cleanPhone && !cleanEmail) {
      setErrorMsg('Please enter either a Phone Number or Email Address.');
      return;
    }
    if (cleanPw.length < 6) {
      setErrorMsg('Set Password must be at least 6 characters.');
      return;
    }
    if (cleanPw !== cleanConfPw) {
      setErrorMsg('Passwords do not match. Please verify Confirm Password.');
      return;
    }

    setIsLoading(true);
    triggerHaptic('medium');

    try {
      const result = await registerCustomerAccount({
        name: cleanName,
        phone: cleanPhone,
        email: cleanEmail,
        password: cleanPw,
        phoneVerified: true, // Automatically marked verified upon account creation
      });

      triggerHaptic('success');
      onAuthSuccess(result.profile);
    } catch (err: any) {
      const msg = err?.message || '';
      if (msg.includes('email-already-in-use')) {
        setErrorMsg('This account is already registered. Please Sign In instead.');
      } else {
        setErrorMsg(err?.message || 'Registration failed. Please try again.');
      }
      triggerHaptic('warning');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#FFFFFF] overflow-y-auto animate-fadeIn select-none"
      id="customer-auth-fullscreen-view"
    >
      <div className="w-full max-w-md mx-auto min-h-screen flex flex-col justify-between p-4 sm:p-6 pb-12 pt-[max(env(safe-area-inset-top,1rem),1rem)]">
        {/* Top Header */}
        <div>
          <div className="flex items-center justify-between pb-4 border-b border-[#F2F2F7]">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                if (authMode === 'register') {
                  setAuthMode('login');
                  setErrorMsg(null);
                } else {
                  onClose();
                }
              }}
              className="bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#111827] font-bold text-[12px] px-3.5 py-1.5 rounded-full shadow-2xs flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
              id="auth-back-btn"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>

            <span className="font-bold text-[15px] text-[#111827] text-center">
              {authMode === 'login' ? 'Customer Sign In' : 'Create Account'}
            </span>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                onClose();
              }}
              className="w-8 h-8 rounded-full bg-[#F2F2F7] hover:bg-[#E5E5EA] flex items-center justify-center text-[#8E8E93] hover:text-[#111827] transition-all cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {errorMsg && (
            <div className="mt-4 bg-[#FF3B30]/10 border border-[#FF3B30]/25 rounded-[14px] p-3 text-xs font-semibold text-[#D70015] flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* VIEW 1: SIGN IN VIEW */}
          {authMode === 'login' && (
            <div className="mt-6 space-y-5">
              {/* Centered Attractive Branding Header with Gidhaur Bakery Logo */}
              <div className="text-center px-4">
                <div className="w-14 h-14 rounded-full bg-gradient-to-tr from-[#F43F5E] via-[#F59E0B] to-[#10B981] p-[2.5px] mx-auto mb-3 shadow-xs flex items-center justify-center overflow-hidden">
                  <img
                    src="/gidhaur_bakery_emblem.png"
                    alt="Gidhaur Bakery Logo"
                    className="w-full h-full object-cover rounded-full bg-white"
                    onError={(e) => {
                      // Fallback if logo fails
                      (e.target as HTMLElement).style.display = 'none';
                    }}
                  />
                </div>
                <h2 className="font-extrabold text-[22px] text-[#111827] tracking-tight text-center">
                  Welcome to Gidhaur Bakery
                </h2>
              </div>

              {/* Password Login Form */}
              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[20px] overflow-hidden shadow-xs divide-y divide-[#F2F2F7]">
                  {/* Email Input */}
                  <div className="px-4 py-3 flex items-center gap-3">
                    <Mail className="w-4 h-4 text-[#8E8E93] shrink-0 stroke-[2]" />
                    <input
                      type="text"
                      placeholder="Email Address"
                      value={loginId}
                      onChange={(e) => setLoginId(e.target.value)}
                      className="w-full text-[14px] text-[#111827] placeholder:text-[#8E8E93] bg-transparent focus:outline-none font-medium"
                      autoCapitalize="none"
                      autoCorrect="off"
                      required
                    />
                  </div>

                  {/* Password Input */}
                  <div className="px-4 py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 flex-1">
                      <Lock className="w-4 h-4 text-[#8E8E93] shrink-0 stroke-[2]" />
                      <input
                        type={showLoginPassword ? 'text' : 'password'}
                        placeholder="Password"
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        className="w-full text-[14px] text-[#111827] placeholder:text-[#8E8E93] bg-transparent focus:outline-none font-medium"
                        required
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowLoginPassword((prev) => !prev)}
                      className="text-[#8E8E93] hover:text-[#111827] transition-colors p-1"
                    >
                      {showLoginPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Primary Sign In Button */}
                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full bg-[#111827] hover:bg-[#000000] text-white font-bold text-[14px] py-3.5 px-4 rounded-[16px] shadow-sm active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  id="customer-login-submit-btn"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Signing In...</span>
                    </>
                  ) : (
                    <span>Login</span>
                  )}
                </button>
              </form>

              {/* Single Line Divider */}
              <div className="relative flex items-center justify-center my-3">
                <div className="border-t border-[#E5E5EA] w-full" />
                <span className="bg-white px-3 text-[11px] font-bold text-[#8E8E93] uppercase tracking-wider relative whitespace-nowrap shrink-0">
                  OR SIGN IN WITH
                </span>
              </div>

              {/* Google Sign In Button with Simple Monochrome SVG Logo */}
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={isLoading}
                className="w-full bg-[#FFFFFF] hover:bg-[#F8F9FA] text-[#111827] font-bold text-[14px] py-3.5 px-4 rounded-[16px] border border-[#E5E5EA] shadow-2xs active:scale-[0.98] transition-all flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-50"
                id="google-signin-btn"
              >
                <svg className="w-5 h-5 shrink-0 text-[#111827]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.013 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z" />
                </svg>
                <span>Google</span>
              </button>

              {/* Create Account Divider & Button */}
              <div className="pt-2 text-center space-y-3">
                <div className="relative flex items-center justify-center">
                  <div className="border-t border-[#E5E5EA] w-full" />
                  <span className="bg-white px-3 text-[11px] font-bold text-[#8E8E93] uppercase tracking-wider relative whitespace-nowrap shrink-0">
                    NEW TO STORE?
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    setAuthMode('register');
                    setErrorMsg(null);
                  }}
                  className="w-full bg-[#F2F2F7] hover:bg-[#E5E5EA] text-[#111827] font-bold text-[14px] py-3.5 px-4 rounded-[16px] border border-[#E5E5EA] active:scale-[0.98] transition-all cursor-pointer"
                  id="customer-create-account-toggle-btn"
                >
                  Create Account
                </button>
              </div>
            </div>
          )}

          {/* VIEW 2: CREATE ACCOUNT FORM VIEW */}
          {authMode === 'register' && (
            <div className="mt-5 space-y-5">
              <div className="text-center px-4">
                <div className="w-14 h-14 rounded-full bg-gradient-to-tr from-[#F43F5E] via-[#F59E0B] to-[#10B981] p-[2.5px] mx-auto mb-3 shadow-xs flex items-center justify-center overflow-hidden">
                  <img
                    src="/gidhaur_bakery_emblem.png"
                    alt="Gidhaur Bakery Logo"
                    className="w-full h-full object-cover rounded-full bg-white"
                    onError={(e) => {
                      (e.target as HTMLElement).style.display = 'none';
                    }}
                  />
                </div>
                <h2 className="font-extrabold text-[20px] text-[#111827] tracking-tight text-center">
                  Create Account
                </h2>
              </div>

              <form onSubmit={handleRegisterFormSubmit} className="space-y-4">
                <div className="bg-[#FFFFFF] border border-[#E5E5EA] rounded-[20px] overflow-hidden shadow-xs divide-y divide-[#F2F2F7]">
                  {/* Field 1: Full Name */}
                  <div className="px-4 py-3 flex items-center gap-3">
                    <User className="w-4 h-4 text-[#8E8E93] shrink-0 stroke-[2]" />
                    <input
                      type="text"
                      placeholder="Full Name"
                      value={regFullName}
                      onChange={(e) => setRegFullName(e.target.value)}
                      className="w-full text-[14px] text-[#111827] placeholder:text-[#8E8E93] bg-transparent focus:outline-none font-medium"
                      required
                    />
                  </div>

                  {/* Field 2: Phone Number */}
                  <div className="px-4 py-3 flex items-center gap-3">
                    <Phone className="w-4 h-4 text-[#8E8E93] shrink-0 stroke-[2]" />
                    <input
                      type="tel"
                      placeholder="Phone Number"
                      value={regPhone}
                      onChange={(e) => setRegPhone(e.target.value)}
                      className="w-full text-[14px] text-[#111827] placeholder:text-[#8E8E93] bg-transparent focus:outline-none font-medium"
                    />
                  </div>

                  {/* Field 3: Email Address */}
                  <div className="px-4 py-3 flex items-center gap-3">
                    <Mail className="w-4 h-4 text-[#8E8E93] shrink-0 stroke-[2]" />
                    <input
                      type="email"
                      placeholder="Email Address"
                      value={regEmail}
                      onChange={(e) => setRegEmail(e.target.value)}
                      className="w-full text-[14px] text-[#111827] placeholder:text-[#8E8E93] bg-transparent focus:outline-none font-medium"
                    />
                  </div>

                  {/* Field 4: Set Password */}
                  <div className="px-4 py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 flex-1">
                      <Lock className="w-4 h-4 text-[#8E8E93] shrink-0 stroke-[2]" />
                      <input
                        type={showRegPassword ? 'text' : 'password'}
                        placeholder="Set Password (min. 6 characters)"
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        className="w-full text-[14px] text-[#111827] placeholder:text-[#8E8E93] bg-transparent focus:outline-none font-medium"
                        required
                        minLength={6}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowRegPassword((prev) => !prev)}
                      className="text-[#8E8E93] hover:text-[#111827] transition-colors p-1"
                    >
                      {showRegPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>

                  {/* Field 5: Confirm Password */}
                  <div className="px-4 py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 flex-1">
                      <Lock className="w-4 h-4 text-[#8E8E93] shrink-0 stroke-[2]" />
                      <input
                        type={showRegConfPassword ? 'text' : 'password'}
                        placeholder="Confirm Password"
                        value={regConfPassword}
                        onChange={(e) => setRegConfPassword(e.target.value)}
                        className="w-full text-[14px] text-[#111827] placeholder:text-[#8E8E93] bg-transparent focus:outline-none font-medium"
                        required
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowRegConfPassword((prev) => !prev)}
                      className="text-[#8E8E93] hover:text-[#111827] transition-colors p-1"
                    >
                      {showRegConfPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Remember Me Checkbox */}
                <div className="px-1 flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setRememberMe((prev) => !prev);
                    }}
                    className={`w-5 h-5 rounded-[7px] flex items-center justify-center transition-all cursor-pointer ${
                      rememberMe
                        ? 'bg-[#10B981] text-white shadow-xs'
                        : 'bg-[#F2F2F7] border border-[#D1D1D6] text-transparent'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                  </button>
                  <span
                    onClick={() => setRememberMe((prev) => !prev)}
                    className="text-[13px] font-semibold text-[#374151] cursor-pointer"
                  >
                    Remember Me on this device
                  </span>
                </div>

                {/* Done / Register Button */}
                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full bg-[#111827] hover:bg-[#000000] text-white font-bold text-[14px] py-3.5 px-4 rounded-[16px] shadow-sm active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  id="customer-register-submit-btn"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Creating Account...</span>
                    </>
                  ) : (
                    <span>Done / Register</span>
                  )}
                </button>

                {/* Back to Login Toggle */}
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setAuthMode('login');
                      setErrorMsg(null);
                    }}
                    className="text-xs font-semibold text-[#007AFF] hover:underline cursor-pointer"
                  >
                    Already have an account? Sign in here
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default CustomerAuthScreen;
