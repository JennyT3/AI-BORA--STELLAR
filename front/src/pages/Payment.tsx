import { useState, useEffect } from 'react';
import { useLocation, useRoute } from 'wouter';
import { Loader2, CheckCircle2, AlertCircle, ExternalLink, Zap, Wallet } from 'lucide-react';
import { Layout, shortAddr } from '../components/brand/Layout';
import { EXPLORER_URLS } from '../config/contracts';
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
      const asset = new StellarSdk.Asset('USDC', import.meta.env.VITE_USDC_ISSUER || 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');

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
    <Layout>
      <div className="ab-center-page">
        <div style={{ textAlign: 'center' }}>
          <Loader2 size={36} color="#ff8a4d" className="ab-spin" />
          <p className="ab-muted" style={{ marginTop: 14 }}>Loading payment…</p>
        </div>
      </div>
    </Layout>
  );

  if (paid) return (
    <Layout>
      <div className="ab-center-page">
        <div className="ab-card ab-card-cyan ab-center-card ab-center">
          <CheckCircle2 size={52} color="#68e0ee" style={{ margin: '0 auto 14px' }} />
          <h1 style={{ fontSize: 26, color: '#68e0ee' }}>Payment confirmed</h1>
          <p className="ab-muted" style={{ margin: '8px 0 14px', fontSize: 14 }}>Your invoice was paid in USDC on Stellar testnet.</p>
          <span className={'ab-badge ' + (splitTxHash ? 'ab-badge-ok' : 'ab-badge-warn')}>
            {splitTxHash ? '70/30 split executed by PaymentSplitter' : 'Payment recorded · on-chain split pending'}
          </span>

          {txHash && (
            <a className="ab-btn ab-btn-cyan ab-btn-block" style={{ marginTop: 20 }} href={EXPLORER_URLS.transaction(txHash)} target="_blank" rel="noopener noreferrer">
              View payment on Stellar Expert <ExternalLink size={15} />
            </a>
          )}
          {splitTxHash && (
            <a className="ab-btn ab-btn-ghost ab-btn-block" style={{ marginTop: 10 }} href={EXPLORER_URLS.transaction(splitTxHash)} target="_blank" rel="noopener noreferrer">
              View 70/30 split transaction <ExternalLink size={15} />
            </a>
          )}
          <button className="ab-btn ab-btn-primary ab-btn-block" style={{ marginTop: 10 }} onClick={() => setLocation('/c/' + paymentLink?.clientId)}>
            Back to my area
          </button>
        </div>
      </div>
    </Layout>
  );

  if (error && !invoice) return (
    <Layout>
      <div className="ab-center-page">
        <div className="ab-card ab-center-card ab-center">
          <AlertCircle size={44} color="#ff5c6c" style={{ margin: '0 auto 14px' }} />
          <h1 style={{ fontSize: 22 }}>Payment unavailable</h1>
          <p className="ab-muted" style={{ margin: '8px 0 18px' }}>{error}</p>
          <button className="ab-btn ab-btn-ghost" onClick={() => setLocation('/')}>Back to home</button>
        </div>
      </div>
    </Layout>
  );

  const step = paid ? 3 : clientAddress ? 2 : 1;

  return (
    <Layout>
      <div className="ab-center-page">
        <div className="ab-card ab-card-glow ab-center-card">
          <div className="ab-center" style={{ marginBottom: 20 }}>
            <span className="ab-eyebrow"><Zap size={14} /> Invoice payment · USDC on Stellar testnet</span>
            <h1 style={{ fontSize: 26, marginTop: 10 }}>Pay your invoice</h1>
            <p className="ab-muted" style={{ fontSize: 14, marginTop: 6 }}>Approve the payment with your Freighter wallet. It is split 70/30 on-chain.</p>
          </div>

          <ol style={{ listStyle: 'none', padding: 0, margin: '0 0 20px', display: 'flex', gap: 8, justifyContent: 'center', fontSize: 12 }}>
            {['Connect wallet', 'Approve payment', 'Confirmed'].map((label, i) => (
              <li key={label} className={'ab-badge ' + (step > i + 1 ? 'ab-badge-ok' : step === i + 1 ? 'ab-badge-brand' : '')}>
                {i + 1}. {label}
              </li>
            ))}
          </ol>

          {invoice && (
            <div style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 14, padding: '6px 16px', marginBottom: 18 }}>
              <div className="ab-kv"><span className="k">Invoice no.</span><span className="v">{invoice.number}</span></div>
              <div className="ab-kv"><span className="k">Description</span><span className="v">{invoice.description || 'AI BORA services'}</span></div>
              <div className="ab-kv"><span className="k">Due date</span><span className="v">{invoice.dueDate || '15 days'}</span></div>
              <div className="ab-kv" style={{ alignItems: 'center' }}>
                <span className="k" style={{ fontWeight: 700, color: '#fff' }}>Total</span>
                <span className="v ab-grad-text" style={{ fontSize: 24, fontWeight: 800 }}>{invoice.totalAmount?.toFixed(2) || '0.00'} USDC</span>
              </div>
            </div>
          )}

          {error && (
            <div className="ab-alert ab-alert-err" style={{ marginBottom: 14 }}>
              <AlertCircle size={17} style={{ flexShrink: 0 }} /><span>{error}</span>
            </div>
          )}

          {!freighter.installed && (
            <div className="ab-alert ab-alert-warn" style={{ marginBottom: 14 }}>
              <Wallet size={17} style={{ flexShrink: 0 }} />
              <span>
                To pay you need the <strong>Freighter</strong> wallet extension in your browser.{' '}
                <a href="https://www.freighter.app/" target="_blank" rel="noopener noreferrer">Install Freighter</a>, then reload this page.
              </span>
            </div>
          )}

          {freighter.installed && !clientAddress && (
            <button className="ab-btn ab-btn-ghost ab-btn-block" onClick={handleConnectFreighter} disabled={freighter.loading} style={{ marginBottom: 10 }}>
              {freighter.loading ? <><Loader2 size={17} className="ab-spin" /> Connecting…</> : <><Wallet size={17} /> Connect Freighter wallet</>}
            </button>
          )}

          {clientAddress && (
            <div className="ab-alert ab-alert-ok" style={{ marginBottom: 12, justifyContent: 'center' }}>
              <CheckCircle2 size={16} /> Connected: <span className="ab-mono">{shortAddr(clientAddress, 6)}</span>
            </div>
          )}

          <button className="ab-btn ab-btn-primary ab-btn-block" onClick={handleStellarPay} disabled={processing || !clientAddress}>
            {!clientAddress ? <>Connect your wallet first</> : processing ? <><Loader2 size={17} className="ab-spin" /> Waiting for confirmation…</> : <><Zap size={17} /> Pay {invoice?.totalAmount?.toFixed(2) || ''} USDC</>}
          </button>

          <p className="ab-center ab-faint" style={{ fontSize: 12, marginTop: 14 }}>Stellar testnet · USDC · Soroban PaymentSplitter 70/30</p>

          <div className="ab-center" style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
            <a href={'/c/' + paymentLink?.clientId} className="ab-muted" style={{ fontSize: 13 }}>Back to my area</a>
          </div>
        </div>
      </div>
    </Layout>
  );
}
