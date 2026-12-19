import { useState, useEffect } from 'react';
import { useLocation } from 'wouter';
import { motion } from 'framer-motion';
import { ShoppingCart, CreditCard, ArrowLeft } from 'lucide-react';
import { auth, db } from '../services/firebase';
import { onIdTokenChanged, signOut } from 'firebase/auth';
import { collection, query, where, getDocs } from 'firebase/firestore';
import { usePageTitle } from '../hooks/usePageTitle';

interface Request {
  id: string;
  name: string;
  email: string;
  services: string[];
  status: string;
  createdAt: string;
}

interface PaymentLink {
  id: string;
  description: string;
  amount: number;
  currency?: 'EUR' | 'USD';
  amountUSDC?: number;
  status: string;
  createdAt: string;
}

export default function ClientPage() {
  const [, setLocation] = useLocation();
  const [loading, setLoading] = useState(true);
  const [signedIn, setSignedIn] = useState(false);
  const [error, setError] = useState('');
  const [requests, setRequests] = useState<Request[]>([]);
  const [payments, setPayments] = useState<PaymentLink[]>([]);

  usePageTitle(
    'Client Dashboard · AI BORA',
    'Sign in to the AI BORA client area to view your service requests and payment links.',
  );

  useEffect(() => {
    let request = 0;
    const unsubscribe = onIdTokenChanged(auth, async user => {
      const currentRequest = ++request;
      setLoading(true);
      setSignedIn(false);
      setError('');
      setRequests([]);
      setPayments([]);
      try {
        const token = await user?.getIdTokenResult();
        const { role, clientId, clientEmail } = token?.claims ?? {};
        if (currentRequest !== request || role !== 'client' || typeof clientId !== 'string' || typeof clientEmail !== 'string') return;

        setSignedIn(true);
        const [requestResult, paymentResult] = await Promise.allSettled([
          getDocs(query(collection(db, 'requests'), where('email', '==', clientEmail))),
          getDocs(query(collection(db, 'payment_links'), where('clientId', '==', clientId))),
        ]);
        if (currentRequest !== request) return;
        if (requestResult.status === 'fulfilled') {
          setRequests(requestResult.value.docs.map(doc => ({ ...doc.data(), id: doc.id }) as Request));
        }
        if (paymentResult.status === 'fulfilled') {
          setPayments(paymentResult.value.docs.map(doc => ({ ...doc.data(), id: doc.id }) as PaymentLink));
        }
        if (requestResult.status === 'rejected' || paymentResult.status === 'rejected') {
          setError('Some dashboard data could not be loaded. Please try again.');
        }
      } catch (e) {
        console.error('Error loading data:', e);
        if (currentRequest === request) setError('Could not verify your session. Please sign in again.');
      } finally {
        if (currentRequest === request) setLoading(false);
      }
    });
    return () => {
      request++;
      unsubscribe();
    };
  }, []);

  const handleLogout = async () => {
    try {
      await signOut(auth);
      setLocation('/');
    } catch {
      setError('Could not sign out. Please try again.');
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-orange-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!signedIn) {
    return (
      <main className="min-h-screen bg-slate-900 p-8 text-white">
        <h1 className="text-2xl font-bold">Client dashboard</h1>
        <p className="mt-2">{error || 'Sign in to view your requests and payment links.'}</p>
        <a className="mt-4 inline-block text-orange-400 underline" href="/client/login">Sign in</a>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-black to-slate-900 p-4">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="max-w-2xl mx-auto"
      >
        <div className="flex items-center justify-between mb-8">
          <div>
            <span style={{ 
              fontFamily: 'Montserrat, sans-serif',
              fontWeight: 900,
              fontSize: 14,
              color: '#F25C05',
              letterSpacing: '0.3em',
            }}>
              AI BORA
            </span>
            <h1 className="text-2xl font-bold text-white mt-2">My Dashboard</h1>
          </div>
          <button
            onClick={handleLogout}
            className="text-gray-400 hover:text-white text-sm"
          >
            Logout
          </button>
        </div>

        {error && <p role="alert" className="mb-4 text-orange-300">{error}</p>}
        <div className="space-y-6">
          <div className="bg-slate-800/50 rounded-2xl p-6 border border-slate-700">
            <div className="flex items-center gap-3 mb-4">
              <ShoppingCart className="w-6 h-6 text-orange-500" />
              <h2 className="text-xl font-bold text-white">My Requests</h2>
            </div>
            
            {requests.length === 0 ? (
              <p className="text-gray-400">No requests yet. <a href="/servicos" className="text-orange-500 hover:underline">Request a service</a></p>
            ) : (
              <div className="space-y-3">
                {requests.map(sol => (
                  <div key={sol.id} className="bg-slate-700/50 rounded-xl p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-white font-semibold">{sol.services?.join(', ') || 'Service'}</p>
                        <p className="text-gray-400 text-sm">{new Date(sol.createdAt).toLocaleDateString()}</p>
                      </div>
                      <span className={`px-3 py-1 rounded-full text-xs font-bold ${
                        sol.status === 'pending' ? 'bg-yellow-500/20 text-yellow-400' :
                        sol.status === 'approved' ? 'bg-green-500/20 text-green-400' :
                        'bg-gray-500/20 text-gray-400'
                      }`}>
                        {sol.status || 'pending'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-slate-800/50 rounded-2xl p-6 border border-slate-700">
            <div className="flex items-center gap-3 mb-4">
              <CreditCard className="w-6 h-6 text-fuchsia-500" />
              <h2 className="text-xl font-bold text-white">Payment Links</h2>
            </div>
            
            {payments.length === 0 ? (
              <p className="text-gray-400">No pending payments</p>
            ) : (
              <div className="space-y-3">
                {payments.map(pay => (
                  <div key={pay.id} className="bg-slate-700/50 rounded-xl p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-white font-semibold">{pay.description}</p>
                        <p className="text-gray-400 text-sm">
                          {pay.amount > 0
                            ? pay.currency === 'EUR'
                              ? `€${pay.amount.toFixed(2)}${typeof pay.amountUSDC === 'number' ? ` (≈ ${pay.amountUSDC.toFixed(2)} USDC)` : ''}`
                              : `${pay.amount} USDC`
                            : 'Contact for price'}
                        </p>
                      </div>
                      <a
                        href={`/payment/${pay.id}`}
                        className="px-4 py-2 bg-gradient-to-r from-orange-500 to-fuchsia-600 text-white font-bold rounded-xl text-sm hover:opacity-90"
                      >
                        💳 Pay
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <a
            href="/servicos"
            className="block w-full py-4 bg-slate-800 text-white font-bold rounded-2xl text-center hover:bg-slate-700 transition-colors"
          >
            + Request New Service
          </a>
        </div>

        <a
          href="/"
          className="mt-8 flex items-center justify-center gap-2 text-gray-400 hover:text-white"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Home
        </a>
      </motion.div>
    </div>
  );
}
