import { useState, useEffect, useRef } from 'react';
import { useLocation, useRoute } from 'wouter';
import { Loader2, CheckCircle2, AlertCircle, ExternalLink, Zap, Wallet } from 'lucide-react';
import { Layout, shortAddr } from '../components/brand/Layout';
import { EXPLORER_URLS } from '../config/contracts';
import { HORIZON_URL, NETWORK_PASSPHRASE, networkLabel } from '../config/network';
import * as StellarSdk from '@stellar/stellar-sdk';
import { auth } from '../services/firebase';
import { useFreighter } from '../hooks/useFreighter';
import { usePageTitle } from '../hooks/usePageTitle';

const API_URL = import.meta.env.VITE_API_URL || '';
const STATUS_POLL_INTERVAL_MS = 10_000;
const MAX_STATUS_CHECKS = 12;

type PaymentStatus = {
  status: 'unpaid' | 'confirming' | 'paid';
  txHash: string | null;
  splitTxHash: string | null;
  splitStatus: 'pending' | 'failed' | 'succeeded' | 'not_required' | null;
};

type Checkout = PaymentStatus & {
  clientId: string;
  invoiceId: string;
  number: string;
  description: string;
  dueDate: string | null;
  /** USDC settlement amount (kept for backwards compatibility with older responses). */
  totalAmount: number | null;
  amount: string | null;
  amountEUR: number | null;
  amountUSDC: number | null;
  currency: 'EUR' | 'USD' | null;
  exchangeRate: number | null;
  rateTimestamp: string | null;
  rateSource: string | null;
  recipient: string;
  usdcIssuer: string;
};

type PendingStage = 'payment' | 'split';

function formatUsdcAmount(amount: number): string {
  return amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 7 });
}

function formatRateTimestamp(timestamp: string | null): string {
  if (!timestamp) return '';
  const time = Date.parse(timestamp);
  if (!Number.isFinite(time)) return '';
  return new Date(time).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

function getPendingStage(payment: PaymentStatus | null): PendingStage | null {
  if (payment?.status === 'confirming') return 'payment';
  if (payment?.status === 'paid' && payment.splitStatus === 'pending') return 'split';
  return null;
}

class PaymentRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

async function paymentRequest<Result extends PaymentStatus>(paymentLinkId: string, body?: object, signal?: AbortSignal): Promise<Result> {
  await auth.authStateReady();
  signal?.throwIfAborted();
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new PaymentRequestError('Sign in to see this invoice.', 401);
  const url = body ? '/api/stellar-pay' : `/api/stellar-pay?paymentLinkId=${encodeURIComponent(paymentLinkId)}`;
  const response = await fetch(`${API_URL}${url}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify({ ...body, paymentLinkId }) : undefined,
    signal,
  });
  const result = await response.json().catch(() => null);
  if (response.status === 409 && result?.status === 'paid') return result;
  if (!response.ok) throw new PaymentRequestError(
    result?.error || 'Payment service unavailable.',
    response.status,
    typeof result?.code === 'string' ? result.code : undefined,
  );
  if (!result) throw new Error('Payment service returned an invalid response.');
  return result;
}

export default function PaymentPage() {
  const [, params] = useRoute('/payment/:id');
  usePageTitle(
    'Invoice Payment · AI BORA',
    'Review an AI BORA invoice and pay in USDC on Stellar with Freighter. Client USDC invoice splitting is pending a hardened PaymentSplitter redeploy.',
  );
  return params ? <InvoiceCheckout key={params.id} paymentLinkId={params.id} /> : null;
}

function InvoiceCheckout({ paymentLinkId }: { paymentLinkId: string }) {
  const [, setLocation] = useLocation();
  const freighter = useFreighter();
  const checkout = useRef<AbortController | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [invoice, setInvoice] = useState<Checkout | null>(null);
  const [payment, setPayment] = useState<PaymentStatus | null>(null);
  const [processing, setProcessing] = useState(false);
  const [signInRequired, setSignInRequired] = useState(false);
  const [clientAddress, setClientAddress] = useState<string | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [pollingPaused, setPollingPaused] = useState(false);
  const [manualCheck, setManualCheck] = useState<{ stage: PendingStage } | null>(null);
  const pendingStage = getPendingStage(payment);

  useEffect(() => {
    const controller = new AbortController();
    checkout.current = controller;

    paymentRequest<Checkout>(paymentLinkId, undefined, controller.signal)
      .then(details => {
        if (controller.signal.aborted) return;
        setInvoice(details);
        setPayment(details);
      })
      .catch((failure: Error) => {
        if (controller.signal.aborted) return;
        setSignInRequired(failure instanceof PaymentRequestError && failure.status === 401);
        setError(failure.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [paymentLinkId]);

  useEffect(() => {
    setCheckingStatus(false);
    setPollingPaused(false);
    if (!pendingStage) return;

    const controller = new AbortController();
    let checks = 0;
    let timer: ReturnType<typeof setTimeout>;

    const check = async () => {
      checks++;
      setCheckingStatus(true);
      try {
        const result = await paymentRequest<PaymentStatus>(paymentLinkId, { action: 'check' }, controller.signal);
        if (controller.signal.aborted) return;
        setPayment(result);
        setError(result.status === 'unpaid' ? 'No payment was confirmed. You can try again.' : null);
        if (getPendingStage(result) !== pendingStage) return;
      } catch (failure) {
        if (controller.signal.aborted) return;
        setError(failure instanceof Error ? failure.message : 'Could not check the payment.');
        if (failure instanceof PaymentRequestError && failure.status >= 400 && failure.status < 500) {
          setPollingPaused(true);
          return;
        }
      } finally {
        if (!controller.signal.aborted) setCheckingStatus(false);
      }

      if (checks < MAX_STATUS_CHECKS) timer = setTimeout(check, STATUS_POLL_INTERVAL_MS);
      else setPollingPaused(true);
    };

    timer = setTimeout(check, manualCheck?.stage === pendingStage ? 0 : STATUS_POLL_INTERVAL_MS);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [paymentLinkId, pendingStage, manualCheck]);

  const handleConnectFreighter = async () => {
    const publicKey = await freighter.requestAccess();
    if (publicKey) setClientAddress(publicKey);
    else setError(freighter.error || 'Failed to connect Freighter');
  };

  const handleStellarPay = async () => {
    const signal = checkout.current?.signal;
    if (!invoice?.amount || !clientAddress || processing || !signal || signal.aborted) return;

    setProcessing(true);
    setError(null);
    setManualCheck(null);
    let submitting = false;
    try {
      const server = new StellarSdk.Horizon.Server(HORIZON_URL);
      const account = await server.loadAccount(clientAddress);
      signal.throwIfAborted();
      const asset = new StellarSdk.Asset('USDC', invoice.usdcIssuer);
      const hasTrustline = (account.balances as StellarSdk.Horizon.HorizonApi.BalanceLine[]).some(
        b => b.asset_type !== 'native' && (b as StellarSdk.Horizon.HorizonApi.BalanceLineAsset).asset_code === 'USDC' &&
          (b as StellarSdk.Horizon.HorizonApi.BalanceLineAsset).asset_issuer === invoice.usdcIssuer,
      );
      if (!hasTrustline) {
        setError('Your wallet does not have a USDC trustline. Open Freighter, go to Assets, and add USDC (issuer ' + shortAddr(invoice.usdcIssuer, 6) + ') before paying.');
        return;
      }
      // Classic payments cannot target Soroban contract addresses, so transfer
      // USDC through the Stellar Asset Contract to the PaymentSplitter escrow.
      // Soroban transactions cannot carry a memo; the authenticated checkout
      // request binds this transfer to the invoice and the backend claims the
      // transaction hash against replay.
      const [whole, fraction = ''] = invoice.amount.split('.');
      const amountStroops = BigInt(whole) * 10_000_000n + BigInt((fraction + '0000000').slice(0, 7));
      const tx = new StellarSdk.TransactionBuilder(account, {
        fee: StellarSdk.BASE_FEE,
        networkPassphrase: NETWORK_PASSPHRASE,
      })
        .addSacTransferOperation(invoice.recipient, asset, amountStroops)
        .setTimeout(60)
        .build();

      const signedXdr = await freighter.signTransaction(tx.toXDR(), NETWORK_PASSPHRASE);
      signal.throwIfAborted();
      if (!signedXdr) {
        setError(freighter.error || 'User rejected signature');
        return;
      }
      submitting = true;
      const result = await paymentRequest<PaymentStatus>(paymentLinkId, { txSignedXdr: signedXdr, clientAddress }, signal);
      if (!signal.aborted) setPayment(result);
    } catch (failure) {
      if (signal.aborted) return;
      const uncertain = !(failure instanceof PaymentRequestError) ||
        failure.status === 408 ||
        (failure.status === 409 && failure.code !== 'exchange_rate_changed') ||
        failure.status >= 500;
      if (submitting && uncertain) {
        setPayment({ status: 'confirming', txHash: null, splitTxHash: null, splitStatus: null });
      }
      setError(failure instanceof Error ? failure.message : 'Payment could not be submitted.');
    } finally {
      if (!signal.aborted) setProcessing(false);
    }
  };

  const checkPayment = () => {
    if (pendingStage && !checkingStatus) setManualCheck({ stage: pendingStage });
  };

  const pollingMessage = pollingPaused ? 'Automatic checks paused. You can check again.' : 'Checking automatically for updates.';

  const { txHash, splitTxHash, splitStatus } = payment ?? {};
  const paid = payment?.status === 'paid';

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
          <p className="ab-muted" style={{ margin: '8px 0 14px', fontSize: 14 }}>Your invoice was paid in USDC on {networkLabel}.</p>
          <span className={'ab-badge ' + (splitTxHash ? 'ab-badge-ok' : 'ab-badge-warn')}>
            {splitStatus === 'succeeded' ? 'Escrow split executed by PaymentSplitter'
              : splitStatus === 'failed' ? 'Escrow split requires review'
              : splitStatus === 'pending' ? 'Escrow split pending' : 'Payment recorded'}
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
          {splitStatus === 'pending' && (
            <>
              <p className="ab-muted" role="status" style={{ marginTop: 10 }}>{pollingMessage}</p>
              <button className="ab-btn ab-btn-ghost ab-btn-block" style={{ marginTop: 10 }} onClick={checkPayment} disabled={checkingStatus}>
                {checkingStatus ? 'Checking…' : 'Check split status'}
              </button>
            </>
          )}
          {error && <p className="ab-muted" role="status">{error}</p>}
          <button className="ab-btn ab-btn-primary ab-btn-block" style={{ marginTop: 10 }} onClick={() => setLocation('/c/' + invoice?.clientId)}>
            Back to my area
          </button>
        </div>
      </div>
    </Layout>
  );

  if (payment?.status === 'confirming') return (
    <Layout>
      <div className="ab-center-page">
        <div className="ab-card ab-center-card ab-center">
          <h1 style={{ fontSize: 22 }}>Checking your payment</h1>
          <p className="ab-muted" role="status" style={{ margin: '8px 0 18px' }}>
            {error ? `${error} ${pollingMessage}` : pollingMessage}
          </p>
          <button className="ab-btn ab-btn-primary" onClick={checkPayment} disabled={checkingStatus}>
            {checkingStatus ? 'Checking…' : 'Check payment status'}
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
          {signInRequired && paymentLinkId ? (
            <>
              <p className="ab-muted" style={{ marginBottom: 18 }}>
                <a href="https://www.freighter.app/" target="_blank" rel="noopener noreferrer">Install Freighter</a>{' '}
                to pay on {networkLabel}.
              </p>
              <button className="ab-btn ab-btn-primary" onClick={() => setLocation(
                '/client/login?returnTo=' + encodeURIComponent('/payment/' + paymentLinkId)
              )}>Sign in to pay</button>
            </>
          ) : (
            <button className="ab-btn ab-btn-ghost" onClick={() => setLocation('/')}>Back to home</button>
          )}
        </div>
      </div>
    </Layout>
  );

  const step = clientAddress ? 2 : 1;
  const currency = invoice?.currency ?? 'USD';
  const usdcAmount = invoice?.amountUSDC ?? invoice?.totalAmount ?? null;
  const isEurInvoice = currency === 'EUR';
  const eurAmount = isEurInvoice ? (invoice?.amountEUR ?? null) : null;
  const rateTimestampLabel = formatRateTimestamp(invoice?.rateTimestamp ?? null);
  const rateSourceLabel = invoice?.rateSource === 'coinbase'
    ? 'Coinbase'
    : (invoice?.rateSource === 'usd-usdc-peg' ? '' : (invoice?.rateSource ?? ''));

  return (
    <Layout>
      <div className="ab-center-page">
        <div className="ab-card ab-card-glow ab-center-card">
          <div className="ab-center" style={{ marginBottom: 20 }}>
            <span className="ab-eyebrow"><Zap size={14} /> Invoice payment · USDC on {networkLabel}</span>
            <h1 style={{ fontSize: 26, marginTop: 10 }}>Pay your invoice</h1>
            <p className="ab-muted" style={{ fontSize: 14, marginTop: 6 }}>Approve the payment with Freighter. Your USDC is escrowed by the PaymentSplitter contract on-chain; if a collaborator is assigned, PaymentSplitter sends them 70%. Escrowed payments can be refunded to your wallet before the split executes.</p>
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
              <div className="ab-kv"><span className="k">Billing currency</span><span className="v">{currency}</span></div>
              <div className="ab-kv" style={{ alignItems: 'center' }}>
                <span className="k" style={{ fontWeight: 700, color: '#fff' }}>Total</span>
                <span className="v ab-grad-text" style={{ fontSize: 24, fontWeight: 800 }}>
                  {isEurInvoice && eurAmount != null && usdcAmount != null ? (
                    <>
                      €{eurAmount.toFixed(2)}{' '}
                      <span style={{ fontSize: 14, fontWeight: 700 }}>(≈ {formatUsdcAmount(usdcAmount)} USDC)</span>
                    </>
                  ) : usdcAmount != null ? (
                    <>{currency === 'USD' ? '$' : ''}{formatUsdcAmount(usdcAmount)} USDC</>
                  ) : '0.00 USDC'}
                </span>
              </div>
              {isEurInvoice && invoice.exchangeRate != null && (
                <div className="ab-kv" style={{ fontSize: 11 }}>
                  <span className="k">Rate</span>
                  <span className="v" style={{ fontWeight: 600 }}>
                    1 EUR = {invoice.exchangeRate} USD
                    {rateSourceLabel ? ` · ${rateSourceLabel}` : ''}
                    {rateTimestampLabel ? ` · ${rateTimestampLabel}` : ''}
                  </span>
                </div>
              )}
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
            {!clientAddress ? <>Connect your wallet first</> : processing ? <><Loader2 size={17} className="ab-spin" /> Waiting for confirmation…</> : <><Zap size={17} /> Pay {usdcAmount != null ? formatUsdcAmount(usdcAmount) : ''} USDC</>}
          </button>

          <p className="ab-center ab-faint" style={{ fontSize: 12, marginTop: 14 }}>{networkLabel} · USDC · Soroban PaymentSplitter escrow · refundable before split</p>

          <div className="ab-center" style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
            <a href={'/c/' + invoice?.clientId} className="ab-muted" style={{ fontSize: 13 }}>Back to my area</a>
          </div>
        </div>
      </div>
    </Layout>
  );
}
