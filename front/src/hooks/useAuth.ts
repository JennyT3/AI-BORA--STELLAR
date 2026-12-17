import { useEffect, useState } from 'react';
import { onIdTokenChanged, signInWithCustomToken, signInWithEmailAndPassword, signOut, type User as FirebaseUser } from 'firebase/auth';
import { auth } from '../services/firebase';
import { authenticateStaffPasskey } from '../services/staffPasskeys';

interface User {
  id: string;
  name: string;
  role: 'admin' | 'salesRep';
}

function isStaffRole(role: unknown): role is User['role'] {
  return role === 'admin' || role === 'salesRep';
}

async function confirmStaffLogin(user: FirebaseUser): Promise<boolean> {
  const { claims } = await user.getIdTokenResult();
  if (isStaffRole(claims.role)) return true;
  if (auth.currentUser === user) await signOut(auth);
  return false;
}

export function useAuth() {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let request = 0;
    const unsubscribe = onIdTokenChanged(auth, async firebaseUser => {
      const currentRequest = ++request;
      let user: User | null = null;
      try {
        const token = await firebaseUser?.getIdTokenResult();
        const role = token?.claims.role;
        if (firebaseUser && isStaffRole(role)) {
          user = {
            id: firebaseUser.uid,
            name: firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'AI BORA',
            role,
          };
        }
      } catch (error) {
        console.error('Could not verify staff session:', error);
      }

      if (currentRequest === request) {
        setCurrentUser(user);
        setLoading(false);
      }
    });

    return () => {
      request++;
      unsubscribe();
    };
  }, []);

  const login = async (email: string, password: string) => {
    const { user } = await signInWithEmailAndPassword(auth, email, password);
    return confirmStaffLogin(user);
  };

  const loginWithPasskey = async () => {
    const customToken = await authenticateStaffPasskey();
    const { user } = await signInWithCustomToken(auth, customToken);
    return confirmStaffLogin(user);
  };

  return { currentUser, loading, login, loginWithPasskey, logout: () => signOut(auth) };
}
