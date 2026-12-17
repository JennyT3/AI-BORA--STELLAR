import { useState, useEffect } from 'react';
import { useRoute, useLocation } from 'wouter';
import { Shield, CheckCircle2, AlertCircle, ExternalLink, Loader2, Clock } from 'lucide-react';
import { Layout, shortAddr } from '../components/brand/Layout';

interface VerificationData {
  documentHash: string;
  anchorTxHash: string;
  explorerUrl: string;
  anchoredAt: string;
  documentId: string;
  status: 'verified' | 'pending' | 'not_found';
  contractVerified?: boolean;
  contractStatus?: string | null;
  message?: string;
}

export default function VerifyPage() {
  const [match, params] = useRoute('/verify/:hash');
  const [, setLocation] = useLocation();

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<VerificationData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (match && params?.hash) verifyDocument(params.hash);
  }, [match, params]);

  const verifyDocument = async (documentHash: string) => {
    setLoading(true);
    setError(null);

    // (Bloque 3 fix) Real verification: the backend looks up the hash in the
    // registry (Firestore) and cross-checks the on-chain ProposalRegistry
    // record. No more fabricated demo transactions.
    try {
      const res = await fetch(
        `${import.meta.env.VITE_API_URL || ''}/api/verify-proposal?hash=${encodeURIComponent(documentHash)}`
      );
      if (!res.ok) {
        setError('Verification service error. Try again later.');
        setLoading(false);
        return;
      }
      const result = await res.json();

      setData({
        documentHash,
        documentId: result.proposalId || '',
        anchorTxHash: result.anchorTxHash || '',
        explorerUrl: result.explorerUrl || '',
        anchoredAt: result.anchoredAt || '',
        status: result.status === 'verified' ? 'verified' : result.status === 'pending' ? 'pending' : 'not_found',
        contractVerified: result.contractVerified === true,
        contractStatus: result.contractStatus ?? null,
        message: result.message,
      });
    } catch (err) {
      setError('Failed to verify document');
    } finally {
      setLoading(false);
    }
  };

  const shell = (content: React.ReactNode) => (
    <Layout>
      <div className="ab-center-page">
        <div className="ab-card ab-center-card ab-center">{content}</div>
      </div>
    </Layout>
  );

  if (loading) {
    return shell(
      <>
        <Loader2 size={36} color="#ff8a4d" className="ab-spin" style={{ margin: '0 auto 14px' }} />
        <p className="ab-muted">Verifying document on Stellar…</p>
      </>
    );
  }

  if (error) {
    return shell(
      <>
        <AlertCircle size={44} color="#ff5c6c" style={{ margin: '0 auto 14px' }} />
        <h1 style={{ fontSize: 22 }}>Verification error</h1>
        <p className="ab-muted" style={{ margin: '8px 0 18px' }}>{error}</p>
        <button onClick={() => setLocation('/')} className="ab-btn ab-btn-ghost">Go home</button>
      </>
    );
  }

  const isVerified = data?.status === 'verified';
  const isPending = data?.status === 'pending';

  return (
    <Layout>
      <div className="ab-center-page">
        <div className={'ab-card ab-center-card ' + (isVerified ? 'ab-card-cyan' : '')}>
          <div className="ab-center" style={{ marginBottom: 20 }}>
            {isVerified ? (
              <Shield size={46} color="#68e0ee" style={{ margin: '0 auto' }} />
            ) : isPending ? (
              <Clock size={46} color="#f5b544" style={{ margin: '0 auto' }} />
            ) : (
              <AlertCircle size={46} color="#f5b544" style={{ margin: '0 auto' }} />
            )}
            <span className="ab-eyebrow" style={{ marginTop: 12 }}>Proposal verification</span>
            <h1 style={{ fontSize: 26, marginTop: 8 }}>
              {isVerified ? 'Document verified' : isPending ? 'Anchor pending' : 'Document not found'}
            </h1>
          </div>

          {isVerified && data && (
            <>
              <div className="ab-alert ab-alert-ok" style={{ marginBottom: 16 }}>
                <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
                <span>This document is authentic and has not been modified.</span>
              </div>

              <div className="ab-kv" style={{ flexDirection: 'column', gap: 4 }}>
                <span className="k">Document hash (SHA-256)</span>
                <code style={{ fontSize: 12, wordBreak: 'break-all' }}>{data.documentHash}</code>
              </div>
              <div className="ab-kv">
                <span className="k">Stellar transaction</span>
                <span className="v">
                  {data.anchorTxHash ? (
                    <a href={data.explorerUrl} target="_blank" rel="noopener noreferrer">{shortAddr(data.anchorTxHash, 8)} <ExternalLink size={12} /></a>
                  ) : <span className="ab-faint">Anchor pending</span>}
                </span>
              </div>
              <div className="ab-kv">
                <span className="k">Anchored on</span>
                <span className="v">{data.anchoredAt ? new Date(data.anchoredAt).toLocaleString() : '—'}</span>
              </div>
              {data.contractStatus && (
                <div className="ab-kv"><span className="k">ProposalRegistry status</span><span className="v">{data.contractStatus}</span></div>
              )}

              {data.explorerUrl && (
                <a href={data.explorerUrl} target="_blank" rel="noopener noreferrer" className="ab-btn ab-btn-cyan ab-btn-block" style={{ marginTop: 18 }}>
                  View transaction on Stellar Expert <ExternalLink size={15} />
                </a>
              )}
              <p className="ab-center" style={{ marginTop: 12 }}><span className="ab-badge ab-badge-ok">Verified on Stellar testnet</span></p>
            </>
          )}

          {isPending && (
            <div className="ab-alert ab-alert-warn" style={{ marginBottom: 16, flexDirection: 'column' }}>
              <strong>Registered, but the on-chain anchor is not confirmed yet.</strong>
              <span>{data?.message || 'Check again in a few minutes.'}</span>
              <code style={{ fontSize: 11, wordBreak: 'break-all' }}>Hash: {params?.hash || 'N/A'}</code>
            </div>
          )}

          {!isVerified && !isPending && (
            <div className="ab-alert ab-alert-warn" style={{ marginBottom: 16, flexDirection: 'column' }}>
              <span>This document hash was not found in the registry.</span>
              <code style={{ fontSize: 11, wordBreak: 'break-all' }}>Hash: {params?.hash || 'N/A'}</code>
            </div>
          )}

          <button onClick={() => setLocation('/')} className="ab-btn ab-btn-ghost ab-btn-block" style={{ marginTop: 10 }}>
            Back to home
          </button>
        </div>
      </div>
    </Layout>
  );
}
