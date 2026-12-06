import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { User } from 'firebase/auth';
import {
  isAuthorizedDirector,
  signOutDirector,
  subscribeToAuthState,
} from '@/lib/auth';
import { syncDirectorLoginRecord } from '@/lib/firestore';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  authorized: boolean;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    const unsubscribe = subscribeToAuthState(async (firebaseUser) => {
      if (firebaseUser && !isAuthorizedDirector(firebaseUser)) {
        await signOutDirector().catch(() => undefined);
        setUser(null);
        setLoading(false);
        return;
      }

      setUser(firebaseUser);
      setLoading(false);

      if (firebaseUser && firebaseUser.email) {
        firebaseUser
          .getIdToken()
          .then(() => syncDirectorLoginRecord(firebaseUser.uid, firebaseUser.email!))
          .catch(() => undefined);
      }
    });

    return () => unsubscribe();
  }, []);

  const logout = async () => {
    await signOutDirector();
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        authorized: Boolean(user && isAuthorizedDirector(user)),
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
