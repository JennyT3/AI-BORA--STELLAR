import { useCallback, useEffect, useState } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { AlertCircle, CheckCircle2, ExternalLink, Loader2, RefreshCw, RotateCcw } from 'lucide-react';
import { auth, db } from '../../services/firebase';
import { EXPLORER_URLS } from '../../config/contracts';

const API_URL = import.meta.env.VITE_API_URL || '';

interface EscrowInvoice {
  id: string;
  number?: string;
  clientName?: string;
  totalAmount?: number;
  status?: string;
  splitStatus?: string;
  paymentEscrow?: boolean;
  payerAddress?: string;
  paymentTxHash?: string;
  splitTxHash?: string;
  refundTxHash?: string;
  refundedAt?: unknown;
  paidAt?: unknown;
  createdAt?: unknown;
  dataEmissao?: unknown;
}

interface RefundResult {
  success?: boolean;
  error?: string;
  refundTxHash?: string | null;
  alreadyRefunded?: boolean;
}

type Notice = {
  kind: 'success' | 'error';
  message: string;
  txHash?: string | null;
};

function toMillis(value: unknown): number {
  if (!value) return 0;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof value === 'object' && value && 'toMillis' in value && typeof (value as { toMillis?: () => number }).toMillis === 'function') {
    return (value as { toMillis: () => number }).toMillis();
  }
  if (typeof value === 'object' && value && 'seconds' in value && typeof (value as { seconds?: number }).seconds === 'number') {
    return (value as { seconds: number }).seconds * 1000;
  }
  return 0;
}

function isRefundable(invoice: EscrowInvoice): boolean {
  return invoice.status === 'paid' &&
    invoice.paymentEscrow === true &&
    (invoice.splitStatus === 'pending' || invoice.splitStatus === 'failed') &&
    !invoice.refundTxHash;
}

function splitBadge(invoice: EscrowInvoice): { label: string; color: string; background: string } {
  if (invoice.splitStatus === 'succeeded') {
    return { label: 'Split completed', color: '#0f766e', background: 'rgba(13, 148, 136, 0.1)' };
  }
  if (invoice.splitStatus === 'refunded' || invoice.refundTxHash) {
    return { label: 'Refunded to payer', color: '#7c3aed', background: 'rgba(124, 58, 237, 0.1)' };
  }
  if (invoice.splitStatus === 'failed') {
    return { label: 'Split failed · escrow held', color: '#b45309', background: 'rgba(245, 158, 11, 0.12)' };
  }
  if (invoice.splitStatus === 'pending') {
    return { label: 'Split pending · escrow held', color: '#b45309', background: 'rgba(245, 158, 11, 0.12)' };
  }
  return { label: 'No escrow split', color: '#64748b', background: 'rgba(100, 116, 139, 0.1)' };
}

export function EscrowRefunds() {
  const [invoices, setInvoices] = useState<EscrowInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refundingId, setRefundingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const loadInvoices = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const snapshot = await getDocs(collection(db, 'invoices'));
      const loaded = snapshot.docs.map(doc => ({ id: doc.id, ...(doc.data() as Omit<EscrowInvoice, 'id'>) }));
      loaded.sort((left, right) => {
        const leftTime = Math.max(toMillis(left.paidAt), toMillis(left.createdAt), toMillis(left.dataEmissao));
        const rightTime = Math.max(toMillis(right.paidAt), toMillis(right.createdAt), toMillis(right.dataEmissao));
        return rightTime - leftTime;
      });
      setInvoices(loaded
        .filter(invoice => invoice.paymentEscrow || invoice.splitStatus || invoice.refundTxHash)
        .slice(0, 25));
    } catch {
      setError('Could not load escrow invoices. Check your admin session and try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInvoices();
  }, [loadInvoices]);

  const handleRefund = async (invoice: EscrowInvoice) => {
    if (refundingId) return;
    const label = invoice.number || invoice.id;
    if (!window.confirm(`Refund invoice ${label}? The full escrowed USDC amount will be returned to the client wallet and the invoice will be marked cancelled.`)) {
      return;
    }
    setRefundingId(invoice.id);
    setNotice(null);
    try {
      await auth.authStateReady();
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Sign in as an admin to refund an invoice.');
      const response = await fetch(`${API_URL}/api/stellar-pay`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: 'refund', invoiceId: invoice.id }),
      });
      const result = await response.json().catch(() => null) as RefundResult | null;
      if (!response.ok || !result?.success) {
        throw new Error(result?.error || 'The refund could not be completed.');
      }
      setNotice({
        kind: 'success',
        message: result.alreadyRefunded
          ? 'This escrowed invoice was already refunded.'
          : 'Escrow refund confirmed. The USDC was returned to the client payer wallet.',
        txHash: result.refundTxHash ?? null,
      });
      await loadInvoices();
    } catch (failure) {
      setNotice({
        kind: 'error',
        message: failure instanceof Error ? failure.message : 'The refund could not be completed.',
      });
    } finally {
      setRefundingId(null);
    }
  };

  return (
    <div style={{
      backgroundColor: '#ffffff',
      borderRadius: 24,
      padding: 32,
      marginBottom: 48,
      boxShadow: '0px 20px 40px rgba(90, 65, 55, 0.04)',
      border: '1px solid rgba(0,0,0,0.02)',
      fontFamily: 'Montserrat, sans-serif',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, marginBottom: 12, flexWrap: 'wrap' }}>
        <div>
          <h3 style={{ fontSize: 18, fontWeight: 900, color: '#1b1c1b', marginBottom: 4 }}>Escrow payments &amp; refunds</h3>
          <p style={{ fontSize: 13, color: '#64748b', fontWeight: 600, margin: 0 }}>
            Client payments are held by the PaymentSplitter contract. Refunds call cancel_payment and return USDC to the stored payer wallet; executed splits cannot be reversed.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadInvoices()}
          disabled={loading}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            padding: '10px 14px',
            borderRadius: 12,
            border: '1px solid rgba(0,0,0,0.08)',
            background: '#fff',
            color: '#1b1c1b',
            fontWeight: 800,
            fontSize: 12,
            cursor: loading ? 'wait' : 'pointer',
          }}
        >
          {loading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
          Refresh
        </button>
      </div>

      {error && (
        <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 14px', borderRadius: 12, background: 'rgba(239, 68, 68, 0.08)', color: '#b91c1c', fontSize: 13, fontWeight: 700, marginTop: 14 }}>
          <AlertCircle size={17} /> {error}
        </div>
      )}

      {notice && (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
            padding: '12px 14px',
            borderRadius: 12,
            marginTop: 14,
            fontSize: 13,
            fontWeight: 700,
            background: notice.kind === 'error' ? 'rgba(239, 68, 68, 0.08)' : 'rgba(16, 185, 129, 0.1)',
            color: notice.kind === 'error' ? '#b91c1c' : '#047857',
          }}
        >
          {notice.kind === 'error' ? <AlertCircle size={17} /> : <CheckCircle2 size={17} />}
          <span>{notice.message}</span>
          {notice.txHash && (
            <a
              href={EXPLORER_URLS.transaction(notice.txHash)}
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: 'inherit', textDecoration: 'underline', display: 'inline-flex', alignItems: 'center', gap: 4 }}
            >
              View refund transaction <ExternalLink size={13} />
            </a>
          )}
        </div>
      )}

      <div style={{ overflowX: 'auto', marginTop: 20 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: 'left', color: '#8e7165', fontSize: 10, letterSpacing: 1, textTransform: 'uppercase' }}>
              <th style={{ padding: '0 12px 10px 0' }}>Invoice</th>
              <th style={{ padding: '0 12px 10px 0' }}>Client</th>
              <th style={{ padding: '0 12px 10px 0' }}>Amount</th>
              <th style={{ padding: '0 12px 10px 0' }}>Escrow status</th>
              <th style={{ padding: '0 12px 10px 0' }}>Transactions</th>
              <th style={{ padding: '0 0 10px 0' }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {invoices.map(invoice => {
              const badge = splitBadge(invoice);
              const refundable = isRefundable(invoice);
              const busy = refundingId === invoice.id;
              return (
                <tr key={invoice.id} style={{ borderTop: '1px solid rgba(0,0,0,0.06)' }}>
                  <td style={{ padding: '12px 12px 12px 0', fontWeight: 800, color: '#1b1c1b' }}>
                    {invoice.number || invoice.id}
                    <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>{invoice.id}</div>
                  </td>
                  <td style={{ padding: '12px 12px 12px 0', color: '#475569' }}>{invoice.clientName || invoice.id}</td>
                  <td style={{ padding: '12px 12px 12px 0', fontWeight: 800, color: '#1b1c1b' }}>
                    {typeof invoice.totalAmount === 'number' ? `${invoice.totalAmount.toFixed(2)} USDC` : '—'}
                  </td>
                  <td style={{ padding: '12px 12px 12px 0' }}>
                    <span style={{ display: 'inline-block', padding: '4px 10px', borderRadius: 999, fontSize: 11, fontWeight: 800, color: badge.color, background: badge.background }}>
                      {badge.label}
                    </span>
                  </td>
                  <td style={{ padding: '12px 12px 12px 0', color: '#475569', fontSize: 12 }}>
                    <div style={{ display: 'grid', gap: 4 }}>
                      {invoice.paymentTxHash && (
                        <a href={EXPLORER_URLS.transaction(invoice.paymentTxHash)} target="_blank" rel="noopener noreferrer" style={{ color: '#F25C05', textDecoration: 'none' }}>
                          Payment ↗
                        </a>
                      )}
                      {invoice.splitTxHash && (
                        <a href={EXPLORER_URLS.transaction(invoice.splitTxHash)} target="_blank" rel="noopener noreferrer" style={{ color: '#0f766e', textDecoration: 'none' }}>
                          Split ↗
                        </a>
                      )}
                      {invoice.refundTxHash && (
                        <a href={EXPLORER_URLS.transaction(invoice.refundTxHash)} target="_blank" rel="noopener noreferrer" style={{ color: '#7c3aed', textDecoration: 'none' }}>
                          Refund ↗
                        </a>
                      )}
                      {!invoice.paymentTxHash && !invoice.splitTxHash && !invoice.refundTxHash && <span style={{ color: '#94a3b8' }}>—</span>}
                    </div>
                  </td>
                  <td style={{ padding: '12px 0' }}>
                    {refundable ? (
                      <button
                        type="button"
                        onClick={() => void handleRefund(invoice)}
                        disabled={Boolean(refundingId)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '9px 12px',
                          borderRadius: 10,
                          border: 'none',
                          background: 'linear-gradient(135deg, #F25C05, #F22283)',
                          color: '#fff',
                          fontSize: 12,
                          fontWeight: 800,
                          cursor: refundingId ? 'not-allowed' : 'pointer',
                          opacity: refundingId && !busy ? 0.55 : 1,
                        }}
                      >
                        {busy ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />}
                        {busy ? 'Refunding…' : 'Refund / Cancel'}
                      </button>
                    ) : (
                      <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>
                        {invoice.refundTxHash || invoice.splitStatus === 'refunded'
                          ? 'Refunded'
                          : invoice.splitStatus === 'succeeded'
                            ? 'Irreversible'
                            : 'Not eligible'}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
            {!loading && invoices.length === 0 && (
              <tr>
                <td colSpan={6} style={{ padding: '24px 0', textAlign: 'center', color: '#94a3b8', fontWeight: 600 }}>
                  No escrow invoices found yet.
                </td>
              </tr>
            )}
            {loading && invoices.length === 0 && (
              <tr>
                <td colSpan={6} style={{ padding: '24px 0', textAlign: 'center', color: '#94a3b8', fontWeight: 600 }}>
                  Loading escrow invoices…
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
