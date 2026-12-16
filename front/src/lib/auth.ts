const TOKEN_KEY = 'aibora_session';
const TOKEN_EXPIRY = 24 * 60 * 60 * 1000;

export interface SessionToken {
  id: string;
  name: string;
  email: string;
  role: 'admin' | 'salesRep';
  createdAt: number;
  expiresAt: number;
}

export function createSessionToken(user: {
  id: string;
  name: string;
  email: string;
  role: 'admin' | 'salesRep';
}): SessionToken {
  const now = Date.now();
  return { ...user, createdAt: now, expiresAt: now + TOKEN_EXPIRY };
}

export function saveSession(token: SessionToken): void {
  try {
    sessionStorage.setItem(TOKEN_KEY, btoa(JSON.stringify(token)));
  } catch (err) {
    console.error('Failed to save session:', err);
  }
}

export function getSession(): SessionToken | null {
  try {
    let stored = sessionStorage.getItem(TOKEN_KEY);
    if (!stored) {
      stored = localStorage.getItem(TOKEN_KEY);
      if (stored) {
        sessionStorage.setItem(TOKEN_KEY, stored);
        localStorage.removeItem(TOKEN_KEY);
      }
    }
    if (!stored) return null;
    const decoded = JSON.parse(atob(stored)) as SessionToken;
    if (Date.now() > decoded.expiresAt) {
      clearSession();
      return null;
    }
    return decoded;
  } catch {
    clearSession();
    return null;
  }
}

export function clearSession(): void {
  sessionStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(TOKEN_KEY);
}

export function refreshSession(): boolean {
  const session = getSession();
  if (!session) return false;
  saveSession({ ...session, createdAt: Date.now(), expiresAt: Date.now() + TOKEN_EXPIRY });
  return true;
}

export function isSalesRepSession(session: SessionToken | null): boolean {
  return session?.role === 'salesRep';
}

export function isAdminSession(session: SessionToken | null): boolean {
  return session?.role === 'admin';
}
