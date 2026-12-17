import { useState, useEffect } from 'react';
import { useLocation, useRoute } from 'wouter';
import { Loader, CheckCircle, AlertCircle, ExternalLink, Zap, Wallet } from 'lucide-react';
import * as StellarSdk from '@stellar/stellar-sdk';
import { getPaymentLink, markAsPaid } from '../services/payments';
import { getInvoice } from '../services/invoices';
import { processPaidCollaborators } from '../services/paymentToTasks';
import { useFreighter } from '../hooks/useFreighter';

const API_URL = import.meta.env.VITE_API_URL || '';
const NETWORK_PASSPHRASE = StellarSdk.Networks.TESTNET;
const HORIZON_URL = 'https://horizon-testnet.stellar.org';

// Vendor address receives payment
const VENDOR_PUBLIC = process.env.REACT_APP_VENDOR_PUBLIC || import.meta.env.VITE_VENDOR_PUBLIC || 'GDQX74MG4TVG7BBZCLDCOEOQX2PADCTRUIDAWG5KLIQ64LYURC5XC7CN';

export default function PaymentPage() {
  const [match, params] = useRoute('/payment/:id');
  const [, setLocation] = useLocation();
  const freighter = useFreighter();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [invoice, setInvoice] = useState<any>(null);
  const [paymentLink, setPaymentLink] = useState<any>(null);
  const [processing, setProcessing] = useState(false);
  const [paid, setPaid] = useState(false);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [splitTxHash, setSplitTxHash] = useState<string | null>(null);
  const [clientAddress, setClientAddress] = useState<string | null>(null);

  useEffect(() => {
    if (!match || !params?.id) return;
    loadPaymentData(params.id);
  }, [params?.id]);

  const loadPaymentData = async (id: string) => {
    setLoading(true);
    try {
      const link = await getPaymentLink(id);

      if (!link) {
        setError('Payment link not found');
        setLoading(false);
        return;
      }

      setPaymentLink(link);
      const invoiceDate = await getInvoice(link.invoiceId);
      setInvoice(invoiceDate);
    } catch {
      setError('Error loading payment details');
    } finally {
      setLoading(false);
    }
  };

  const handleConnectFreighter = async () => {
    if (!freighter.installed) {
      setError('Freighter not installed. Install the extension first.');
      return;
    }

    const pubKey = await freighter.requestAccess();
    if (!pubKey) {
      setError(freighter.error || 'Failed to connect Freighter');
      return;
    }

    setClientAddress(pubKey);
  };

  const handleStellarPay = async () => {
    if (!invoice || !paymentLink || !clientAddress) {
      setError('Connect Freighter first');
      return;
    }

    setProcessing(true);
    setError(null);

    try {
      // Step 1: Get client's account from Horizon
      const server = new StellarSdk.Horizon.Server(HORIZON_URL);
      const account = await server.loadAccount(clientAddress);

      // Step 2: Build transaction — CLIENT pays VENDOR
      const _amountStroops = Math.floor((invoice.totalAmount || 1) * 10_000_000);
      const asset = new StellarSdk.Asset('USDC', process.env.REACT_APP_USDC_ISSUER || import.meta.env.VITE_USDC_ISSUER || 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN');

      const tx = new StellarSdk.TransactionBuilder(account, {
        fee: StellarSdk.BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addOperation(
          StellarSdk.Operation.payment({
            destination: VENDOR_PUBLIC,
            asset: asset,
            amount: (invoice.totalAmount || 1).toString(),
          })
        )
        .addMemo(StellarSdk.Memo.text(`AIBORA invoice ${invoice.number}`.slice(0, 28)))
        .setTimeout(60)
        .build();

      const xdr = tx.toXDR();
      console.log('📄 Transaction XDR built (client account, vendor destination):', xdr.slice(0, 50) + '...');

      // Step 3: Request Freighter to sign
      const signedXdr = await freighter.signTransaction(xdr, NETWORK_PASSPHRASE);
      if (!signedXdr) {
        setError(freighter.error || 'User rejected signature');
        return;
      }

      console.log('✅ Freighter signed transaction');
      console.log('   Signed XDR (first 50 chars):', signedXdr.slice(0, 50) + '...');

      // Step 4: Send signed XDR to backend for verification and submission
      // NOTE: Backend endpoint is not ready yet (sub-step 2), but we send the XDR
      const res = await fetch(`${API_URL}/api/stellar-pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          invoiceId: paymentLink.invoiceId,
          txSignedXdr: signedXdr,
          clientAddress: clientAddress,
        }),
      });

      const data = await res.json();

      if (!data.success) {
        setError(data.error || 'Payment verification failed.');
        setProcessing(false);
        return;
      }

      setTxHash(data.txHash);

      if (data.split?.txHash) {
        setSplitTxHash(data.split.txHash);
      } else if (data.splitError) {
        console.warn('[Split] Not executed:', data.splitError);
      }

      // Mark as paid in Firestore
      await markAsPaid(paymentLink.id);

      if (paymentLink.clientId) {
        try {
          await processPaidCollaborators(
            paymentLink.clientId,
            invoice.totalAmount || 0,
            paymentLink.id
          );
          console.log('✅ Tasks updated');
        } catch (taskErr) {
          console.warn('⚠️ Task update skipped:', taskErr);
        }
      }

      setPaid(true);

    } catch (err: any) {
      setError(err?.message || 'Network error');
      console.error('Payment error:', err);
    } finally {
      setProcessing(false);
    }
  };

  if (loading) return (
    <div style={styles.center}>
      <Loader size={40} color="#F25C05" style={{ animation: 'spin 1s linear infinite' }} />
      <p style={{ marginTop: 16, color: '#666' }}>Loading payment...</p>
      <style>{`@keyframes spin { 100% { transform: rotate(360deg); } }`}</style>
    </div>
  );

  if (paid) return (
    <div style={styles.center}>
      <div style={styles.card}>
        <CheckCircle size={56} color="#22c55e" style={{ marginBottom: 16 }} />
        <h1 style={{ fontSize: 24, fontWeight: 900, color: '#1b1c1b', marginBottom: 8 }}>
          Payment confirmed! ✅
        </h1>
        <p style={{ color: '#666', marginBottom: 16 }}>
          Your invoice has been paid via Stellar x402 (USDC testnet).
        </p>
        <p style={{ color: '#F25C05', fontWeight: 700, marginBottom: 24 }}>
          {splitTxHash
            ? '70/30 split executed on-chain via PaymentSplitter contract + Pollar'
            : 'Payment recorded. On-chain split is pending configuration.'}
        </p>

        {txHash && (
          <div style={{ marginBottom: 16 }}>
            <p style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}>Payment Transaction:</p>
            <a
              href={`https://stellar.expert/explorer/testnet/tx/${txHash}`}
              target="_blank"
              rel="noopener noreferrer"
              style={styles.explorerBtn}
            >
              <ExternalLink size={16} />
              View on Stellar Explorer
            </a>
          </div>
        )}

        {splitTxHash && (
          <div style={{ marginBottom: 16 }}>
            <p style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}>Split Transaction:</p>
            <a
              href={`https://stellar.expert/explorer/testnet/tx/${splitTxHash}`}
              target="_blank"
              rel="noopener noreferrer"
              style={{ ...styles.explorerBtn, backgroundColor: '#F25C05' }}
            >
              <ExternalLink size={16} />
              View Split on Blockchain
            </a>
          </div>
        )}

        <button
          onClick={() => setLocation(`/c/${paymentLink?.clientId}`)}
          style={{ ...styles.btn, marginTop: 24, backgroundColor: '#1b1c1b' }}
        >
          Back to my area
        </button>
      </div>
    </div>
  );

  if (error && !invoice) return (
    <div style={styles.center}>
      <div style={styles.card}>
        <AlertCircle size={48} color="#dc2626" style={{ marginBottom: 16 }} />
        <p style={{ color: '#666' }}>{error}</p>
        <button onClick={() => setLocation('/')} style={{ ...styles.btn, marginTop: 16 }}>Back</button>
      </div>
    </div>
  );

  return (
    <div style={styles.center}>
      <div style={styles.card}>
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <Zap size={32} color="#F25C05" />
            <span style={{ fontSize: 13, fontWeight: 700, color: '#F25C05', letterSpacing: 1 }}>STELLAR x402</span>
          </div>
          <h1 style={{ fontSize: 24, fontWeight: 900, color: '#1b1c1b', marginBottom: 8 }}>
            Invoice Payment
          </h1>
          <p style={{ color: '#666', fontSize: 14 }}>
            Secure on-chain payment via Stellar testnet (USDC)
          </p>
          <p style={{ color: '#F25C05', fontSize: 12, fontWeight: 600, marginTop: 8 }}>
            Payment automatically splits 70/30 on-chain
          </p>
        </div>

        {invoice && (
          <div style={{ backgroundColor: '#f8f7f4', borderRadius: 12, padding: 20, marginBottom: 24 }}>
            <Row label="Invoice no." value={invoice.number} />
            <Row label="Description" value={invoice.description || 'AI BORA services'} />
            <Row label="Due date" value={invoice.dueDate || '15 days'} />
            <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 12, borderTop: '1px solid #e5e7eb', marginTop: 8 }}>
              <span style={{ fontWeight: 700, color: '#1b1c1b' }}>Total</span>
              <div style={{ textAlign: 'right' }}>
                <span style={{ fontSize: 24, fontWeight: 900, color: '#F25C05' }}>
                  {invoice.totalAmount?.toFixed(2) || '0.00'} USDC
                </span>
                <div style={{ fontSize: 11, color: '#9ca3af' }}>
                  ≈ {invoice.totalAmount?.toFixed(2) || '0.00'} USDC (testnet)
                </div>
              </div>
            </div>
          </div>
        )}

        <div style={{ backgroundColor: '#eff6ff', borderRadius: 8, padding: '10px 14px', marginBottom: 20, display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <span style={{ fontSize: 18 }}>⭐</span>
          <div>
            <p style={{ fontSize: 12, fontWeight: 700, color: '#1d4ed8', margin: 0 }}>Powered by Stellar x402 + Soroban</p>
            <p style={{ fontSize: 11, color: '#3b82f6', margin: 0 }}>
              Fast settlement · On-chain split · Transparent distribution
            </p>
          </div>
        </div>

        <div style={{ backgroundColor: '#fef3c7', borderRadius: 6, padding: '8px 12px', marginBottom: 16, fontSize: 11, color: '#92400e', textAlign: 'center' }}>
          💳 Paying from: GBM4USEN... (testnet wallet)
        </div>

        {error && (
          <div style={{ backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: '10px 14px', marginBottom: 16, fontSize: 13, color: '#dc2626' }}>
            ⚠️ {error}
          </div>
        )}

        {!freighter.installed && (
          <div style={{ backgroundColor: '#fef3c7', borderRadius: 8, padding: '14px', marginBottom: 16, fontSize: 12, color: '#92400e', textAlign: 'center' }}>
            <p style={{ margin: '0 0 8px' }}>🔗 Freighter wallet not detected</p>
            <a
              href="https://www.freighter.app/"
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: '#b45309', textDecoration: 'underline', fontWeight: 600 }}
            >
              Install Freighter extension
            </a>
          </div>
        )}

        {freighter.installed && !clientAddress && (
          <button
            onClick={handleConnectFreighter}
            disabled={freighter.loading}
            style={{
              ...styles.btn,
              backgroundColor: freighter.loading ? '#9ca3af' : '#22c55e',
              cursor: freighter.loading ? 'not-allowed' : 'pointer',
              marginBottom: 12,
            }}
          >
            {freighter.loading ? (
              <><Loader size={18} style={{ animation: 'spin 1s linear infinite' }} /> Connecting...</>
            ) : (
              <><Wallet size={18} /> Connect Freighter Wallet</>
            )}
          </button>
        )}

        {clientAddress && (
          <div style={{ backgroundColor: '#dbeafe', borderRadius: 8, padding: '10px 14px', marginBottom: 16, fontSize: 11, color: '#1e40af', textAlign: 'center' }}>
            ✅ Connected: {clientAddress.slice(0, 8)}...{clientAddress.slice(-8)}
          </div>
        )}

        <button
          onClick={handleStellarPay}
          disabled={processing || !clientAddress}
          style={{
            ...styles.btn,
            backgroundColor: !clientAddress ? '#d1d5db' : processing ? '#9ca3af' : '#F25C05',
            cursor: !clientAddress || processing ? 'not-allowed' : 'pointer',
          }}
        >
          {!clientAddress ? (
            <>Connect wallet first</>
          ) : processing ? (
            <><Loader size={18} style={{ animation: 'spin 1s linear infinite' }} /> Processing Payment...</>
          ) : (
            <><Zap size={18} /> Pay with Stellar</>
          )}
        </button>

        <p style={{ textAlign: 'center', fontSize: 11, color: '#9ca3af', marginTop: 12 }}>
          Stellar testnet · x402 protocol · Soroban PaymentSplitter
        </p>

        <div style={{ textAlign: 'center', marginTop: 16, paddingTop: 16, borderTop: '1px solid #e5e7eb' }}>
          <a href={`/c/${paymentLink?.clientId}`} style={{ color: '#666', fontSize: 13 }}>
            Back to my area
          </a>
        </div>
      </div>
      <style>{`@keyframes spin { 100% { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
      <span style={{ color: '#666', fontSize: 14 }}>{label}</span>
      <span style={{ color: '#1b1c1b', fontSize: 14 }}>{value}</span>
    </div>
  );
}

const styles = {
  center: { minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#f8f7f4', padding: 20 } as React.CSSProperties,
  card: { backgroundColor: '#fff', borderRadius: 16, padding: 32, maxWidth: 480, width: '100%', boxShadow: '0 4px 20px rgba(0,0,0,0.1)' } as React.CSSProperties,
  btn: { width: '100%', padding: 16, backgroundColor: '#F25C05', color: '#fff', border: 'none', borderRadius: 12, fontSize: 15, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 } as React.CSSProperties,
  explorerBtn: { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '10px 20px', backgroundColor: '#0ea5e9', color: '#fff', borderRadius: 8, textDecoration: 'none', fontWeight: 600, fontSize: 14 } as React.CSSProperties,
};
