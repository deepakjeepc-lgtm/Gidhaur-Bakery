import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import {
  User,
  UserCredential,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut as fbSignOut
} from 'firebase/auth';
import { auth } from '../firebase/config';
import {
  resolveStaffSessionByIdentity,
  getSavedStaffSession,
  saveStaffSession,
  markAccountLoggedInOnce,
  syncStaffToBackend
} from '../services/staffService';
import { getStaffAuthToken, saveStaffAuthToken, saveFirebaseIdToken, clearStaffAuthToken } from '../utils/securityClient';
import {
  isEffectiveAdminUser,
  getCachedCustomerProfile,
  purgeLegacyAdminSessions,
  buildStaffSessionFromProfile,
} from '../components/customerUserHelper';

interface AuthContextType {
  user: User | null;
  loading: boolean;
  isAdmin: boolean;
  signIn: (email: string, password: string) => Promise<UserCredential>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(
      auth,
      (currentUser) => {
        if (currentUser?.email) {
          const cleanEmail = currentUser.email.trim().toLowerCase();
          const matchedStaff = resolveStaffSessionByIdentity(cleanEmail);

          // CRITICAL GUARD: If the Firebase user is a Kitchen, Preparing, or Delivery Staff member
          // (or a synthesized @staff.swadeep.app ID that is not an Admin), NEVER set `user` as Master Admin!
          if (
            (matchedStaff && matchedStaff.session.role !== 'admin') ||
            (cleanEmail.endsWith('@staff.swadeep.app') && (!matchedStaff || matchedStaff.session.role !== 'admin'))
          ) {
            if (matchedStaff && !getSavedStaffSession()) {
              saveStaffSession(matchedStaff.session);
              markAccountLoggedInOnce(
                matchedStaff.session.role,
                matchedStaff.session.data.id,
                matchedStaff.session.data.email
              ).catch(() => {});
              window.dispatchEvent(new CustomEvent('swadeep_staff_session_recovered', { detail: matchedStaff.session }));
            }
            setUser(null);
            setLoading(false);
            fbSignOut(auth).catch(() => {});
            return;
          }

          // Strictly verify whether this user is actually an Admin or Staff member before requesting a backend token
          const cachedProfile = getCachedCustomerProfile();
          const profileForUser =
            cachedProfile && cachedProfile.uid === currentUser.uid ? cachedProfile : null;
          const verifiedStaffSession =
            buildStaffSessionFromProfile(
              currentUser.uid,
              profileForUser,
              currentUser.email,
              currentUser.displayName
            ) || matchedStaff?.session || null;

          if (verifiedStaffSession) {
            currentUser
              .getIdToken()
              .catch(() => '')
              .then((firebaseIdToken) => {
                if (firebaseIdToken) {
                  saveFirebaseIdToken(firebaseIdToken);
                }
                return fetch('/api/auth/login', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    email: cleanEmail,
                    password: 'firebase-owner-session',
                    clientMatchedRole: verifiedStaffSession.role,
                    clientMatchedData: verifiedStaffSession.data,
                    firebaseVerified: true,
                    firebaseIdToken,
                  }),
                });
              })
              .then((r) => r.json())
              .then((data) => {
                if (data?.token) {
                  saveStaffAuthToken(data.token);
                  syncStaffToBackend().catch(() => {});
                }
              })
              .catch(() => {});
          } else if (!verifiedStaffSession && profileForUser) {
            clearStaffAuthToken();
          }
        }

        setUser(currentUser);
        setLoading(false);
        try {
          if (currentUser) {
            localStorage.setItem('swadeep_auth_cached', 'true');
          } else if (!localStorage.getItem('swadeep_active_staff_session')) {
            localStorage.removeItem('swadeep_auth_cached');
          }
          // Strict Role Guard: Wipe any legacy unauthorized admin sessions
          purgeLegacyAdminSessions(currentUser, getCachedCustomerProfile());
        } catch {}
      },
      (error) => {
        const msg = error?.message || '';
        if (msg.includes('Database is closing') || msg.includes('closing/hidden')) {
          // Benign background tab warning
          return;
        }
        console.warn('Auth state subscription note:', error);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, []);

  const signIn = async (email: string, password: string) => {
    try {
      return await signInWithEmailAndPassword(auth, email, password);
    } catch (error: any) {
      const msg = error?.message || '';
      if (msg.includes('Database is closing') || msg.includes('closing/hidden')) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        return await signInWithEmailAndPassword(auth, email, password);
      }
      throw error;
    }
  };

  const signOut = async () => {
    try {
      clearStaffAuthToken();
      localStorage.removeItem('swadeep_auth_cached');
      localStorage.removeItem('swadeep_active_staff_session');
      localStorage.removeItem('swadeep_is_admin_device');
    } catch {}
    await fbSignOut(auth);
  };

  const isRoleAdmin = isEffectiveAdminUser(user, getCachedCustomerProfile());

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isAdmin: isRoleAdmin,
        signIn,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
