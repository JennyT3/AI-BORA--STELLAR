import { useState, useEffect, useRef } from 'react';
import { useLocation } from 'wouter';
import { Mail, ArrowRight, CheckCircle, AlertCircle, Loader } from 'lucide-react';
import { signInWithCustomToken } from 'firebase/auth';
import { auth } from '../services/firebase';
import { usePageTitle } from '../hooks/usePageTitle';

function readTokenFromHash(): string {
  const raw = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '';
  if (!raw) return '';
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

export default function ClientLoginPage() {
  usePageTitle(
    'Client Sign In · AI BORA',
    'Request a secure magic sign-in link to open your AI BORA client area and view your service requests and payment links.',
  );
  const [token] = useState(readTokenFromHash);
  const [, setLocation] = useLocation();
  const requestedPath = new URLSearchParams(window.location.search).get('returnTo');
  const returnTo = requestedPath && /^\/payment\/[A-Za-z0-9_-]{1,128}$/.test(requestedPath) ? requestedPath : null;
  
  const [loading, setLoading] = useState(Boolean(token));
  const [error, setError] = useState<string | null>(null);
  const [emailInput, setEmailInput] = useState('');
  const [magicLinkSent, setMagicLinkSent] = useState(false);
  const [sending, setSending] = useState(false);
  const attemptedToken = useRef<string | null>(null);

  useEffect(() => {
    if (!token) return;
    // Remove the fragment from the address bar/history as soon as it is read.
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + window.location.search,
    );
    if (attemptedToken.current === token) return;
    attemptedToken.current = token;
    void handleTokenLogin(token);
  }, [token]);

  const handleTokenLogin = async (token: string) => {
    setLoading(true);
    setError(null);

    try {
      const response = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/client-login-validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });

      if (!response.ok) {
        setError('Link expired or invalid. Please request a new link.');
        setLoading(false);
        return;
      }

      const result = await response.json();

      // (Bloque 2 / A4 fix): exchange the backend-minted custom token for a
      // real Firebase session before navigating to the client portal.
      if (!result.customToken) {
        setError('Session could not be established. Please request a new link.');
        setLoading(false);
        return;
      }
      await signInWithCustomToken(auth, result.customToken);
      setLocation(returnTo || `/c/${result.clientId}?logged=true`, { replace: true });
    } catch (err) {
      console.error('Login error:', err);
      setError('Could not sign in. Please try again.');
      setLoading(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailInput.trim()) return;
    
    setSending(true);
    setError(null);
    try {
      const response = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/client-magic-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: emailInput, ...(returnTo ? { returnTo } : {}) })
      });
      
      if (response.ok) {
        setMagicLinkSent(true);
      } else {
        setError('Could not request a sign-in link. Please try again.');
      }
    } catch (err) {
      setError('Could not send link. Please try again.');
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return (
      <div style={{ 
        minHeight: '100vh', 
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'center',
        backgroundColor: '#f8f7f4'
      }}>
        <div style={{ textAlign: 'center' }}>
          <Loader size={40} color="#F25C05" style={{ animation: 'spin 1s linear infinite' }} />
          <p style={{ marginTop: '16px', color: '#666' }}>Verifying access...</p>
        </div>
        <style>{`
          @keyframes spin { 100% { transform: rotate(360deg); } }
        `}</style>
      </div>
    );
  }

  if (error && token) {
    return (
      <div style={{ 
        minHeight: '100vh', 
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'center',
        backgroundColor: '#f8f7f4',
        padding: '20px'
      }}>
        <div style={{ 
          backgroundColor: '#fff', 
          borderRadius: '16px', 
          padding: '32px', 
          maxWidth: '400px',
          width: '100%',
          textAlign: 'center',
          boxShadow: '0 4px 20px rgba(0,0,0,0.1)'
        }}>
          <AlertCircle size={48} color="#dc2626" style={{ marginBottom: '16px' }} />
          <h2 style={{ fontSize: '18px', fontWeight: 700, color: '#1b1c1b', marginBottom: '12px' }}>
            Access error
          </h2>
          <p style={{ color: '#666', marginBottom: '24px' }}>{error}</p>
          <a 
            href={returnTo ? `/client/login?returnTo=${encodeURIComponent(returnTo)}` : '/client/login'}
            style={{
              display: 'inline-block',
              padding: '12px 24px',
              backgroundColor: '#F25C05',
              color: '#fff',
              borderRadius: '8px',
              textDecoration: 'none',
              fontWeight: 600
            }}
          >
            Request a new link
          </a>
        </div>
      </div>
    );
  }

  if (magicLinkSent) {
    return (
      <div style={{ 
        minHeight: '100vh', 
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'center',
        backgroundColor: '#f8f7f4',
        padding: '20px'
      }}>
        <div style={{ 
          backgroundColor: '#fff', 
          borderRadius: '16px', 
          padding: '32px', 
          maxWidth: '400px',
          width: '100%',
          textAlign: 'center',
          boxShadow: '0 4px 20px rgba(0,0,0,0.1)'
        }}>
          <CheckCircle size={48} color="#10b981" style={{ marginBottom: '16px' }} />
          <h2 style={{ fontSize: '18px', fontWeight: 700, color: '#1b1c1b', marginBottom: '12px' }}>
            Check your email
          </h2>
          <p style={{ color: '#666', marginBottom: '24px' }}>
            If this address belongs to an active client account, you’ll receive a sign-in link.
          </p>
          <p style={{ color: '#888', fontSize: '14px' }}>
            The link is valid for 5 minutes.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div style={{ 
      minHeight: '100vh', 
      display: 'flex', 
      alignItems: 'center', 
      justifyContent: 'center',
      backgroundColor: '#f8f7f4',
      padding: '20px'
    }}>
      <div style={{ 
        backgroundColor: '#fff', 
        borderRadius: '16px', 
        padding: '32px', 
        maxWidth: '420px',
        width: '100%',
        boxShadow: '0 4px 20px rgba(0,0,0,0.1)'
      }}>
        <div style={{ textAlign: 'center', marginBottom: '24px' }}>
          <h1 style={{ fontSize: '24px', fontWeight: 900, color: '#1b1c1b', marginBottom: '8px' }}>
            Client area
          </h1>
          <p style={{ color: '#666' }}>
            View your profile and service history
          </p>
        </div>

        <form onSubmit={handleEmailSubmit}>
          {error && <p role="alert" style={{ color: '#dc2626' }}>{error}</p>}
          <div style={{ marginBottom: '20px' }}>
            <label htmlFor="client-login-email" style={{
              display: 'block', 
              fontSize: '13px', 
              fontWeight: 700, 
              color: '#374151', 
              marginBottom: '8px' 
            }}>
              Email on your account
            </label>
            <div style={{ position: 'relative' }}>
              <Mail 
                size={18} 
                style={{ 
                  position: 'absolute', 
                  left: '14px', 
                  top: '50%', 
                  transform: 'translateY(-50%)',
                  color: '#9ca3af'
                }} 
              />
              <input
                id="client-login-email"
                type="email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="you@example.com"
                required
                style={{
                  width: '100%',
                  padding: '14px 14px 14px 44px',
                  border: '1px solid #d1d5db',
                  borderRadius: '10px',
                  fontSize: '15px',
                  outline: 'none',
                  boxSizing: 'border-box'
                }}
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={sending || !emailInput.trim()}
            style={{
              width: '100%',
              padding: '14px',
              backgroundColor: emailInput.trim() && !sending ? '#F25C05' : '#d1d5db',
              color: '#fff',
              border: 'none',
              borderRadius: '10px',
              fontSize: '15px',
              fontWeight: 700,
              cursor: emailInput.trim() && !sending ? 'pointer' : 'not-allowed',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px'
            }}
          >
            {sending ? (
              <>
                <Loader size={18} style={{ animation: 'spin 1s linear infinite' }} />
                Sending...
              </>
            ) : (
              <>
                Send sign-in link
                <ArrowRight size={18} />
              </>
            )}
          </button>
        </form>

        <p style={{ 
          textAlign: 'center', 
          fontSize: '13px', 
          color: '#9ca3af', 
          marginTop: '20px' 
        }}>
          Or contact us to get access
        </p>

        <style>{`
          @keyframes spin { 100% { transform: rotate(360deg); } }
        `}</style>
      </div>
    </div>
  );
}
