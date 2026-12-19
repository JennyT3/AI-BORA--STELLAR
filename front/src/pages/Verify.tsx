import { useState, useEffect } from 'react';
import { useRoute, useLocation } from 'wouter';
import { Shield, CheckCircle2, AlertCircle, ExternalLink, Loader2, Clock } from 'lucide-react';
import { Layout, shortAddr } from '../components/brand/Layout';
import { networkLabel } from '../config/network';
import { usePageTitle } from '../hooks/usePageTitle';

interface VerificationData {
  documentHash: string;
  anchorTxHash: string;
  explorerUrl: string;
  anchoredAt: string;
  status: 'verified' | 'pending' | 'not_found';
  contractStatus?: string | null;
  message?: string;
}

type VerificationResult = {
  hash: string;
  attempt: number;
} & ({ data: VerificationData; error: null } | { data: null; error: string });

export default function VerifyPage() {
  const [, params] = useRoute('/verify/:hash');
  const [, setLocation] = useLocation();
  const hash = params?.hash;

  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<VerificationResult | null>(null);
  const matchesHash = result?.hash === hash;
  const loading = !matchesHash || result?.attempt !== attempt;
  const data = matchesHash ? result?.data : null;
  const error = matchesHash && !loading ? result?.error : null;
  const checkAgain = () => setAttempt(current => current + 1);

  usePageTitle(
    'Verify Document · AI BORA',
    'Check whether an AI BORA proposal document SHA-256 hash is anchored and verified through the ProposalRegistry on Stellar.',
  );

  useEffect(() => {
    if (!hash) return;
    const controller = new AbortController();

    async function verifyDocument(documentHash: string) {
      try {
        const response = await fetch(
          `${import.meta.env.VITE_API_URL || ''}/api/verify-proposal?hash=${encodeURIComponent(documentHash)}`,
          { signal: controller.signal },
        );
        if (response.status === 400) throw new Error('This link needs a valid SHA-256 document hash.');
        if (!response.ok) throw new Error('Verification service unavailable. Try again later.');

        const verification = await response.json();
        if (controller.signal.aborted) return;
        if (!verification || !['verified', 'pending', 'not_found'].includes(verification.status)) {
          throw new Error('Verification service returned an invalid response.');
        }
        if (verification.status === 'verified' && verification.contractVerified !== true) {
          throw new Error('The verification response is missing Stellar confirmation.');
        }
        setResult({
          hash: documentHash,
          attempt,
          error: null,
          data: {
            documentHash,
            anchorTxHash: verification.anchorTxHash || '',
            explorerUrl: verification.explorerUrl || '',
            anchoredAt: verification.anchoredAt || '',
            status: verification.status,
            contractStatus: verification.contractStatus ?? null,
            message: verification.message,
          },
        });
      } catch (failure) {
        if (controller.signal.aborted) return;
        const message = failure instanceof Error ? failure.message : 'Could not verify the document.';
        setResult({ hash: documentHash, attempt, data: null, error: message });
      }
    }

    queueMicrotask(() => {
      if (!controller.signal.aborted) void verifyDocument(hash);
    });
    return () => controller.abort();
  }, [hash, attempt]);

  const shell = (content: React.ReactNode) => (
    <Layout>
      <div className="ab-center-page">
        <div className="ab-card ab-center-card ab-center">{content}</div>
      </div>
    </Layout>
  );

  if (loading && !data) {
    return shell(
      <>
        <Loader2 size={36} color="#ff8a4d" className="ab-spin" style={{ margin: '0 auto 14px' }} />
        <p className="ab-muted" role="status">Verifying document on Stellar…</p>
      </>
    );
  }

  if (error) {
    return shell(
      <>
        <AlertCircle size={44} color="#ff5c6c" style={{ margin: '0 auto 14px' }} />
        <h1 style={{ fontSize: 22 }}>Verification error</h1>
        <p className="ab-muted" style={{ margin: '8px 0 18px' }}>{error}</p>
        <button onClick={checkAgain} className="ab-btn ab-btn-primary ab-btn-block">Try again</button>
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
              <p className="ab-center" style={{ marginTop: 12 }}><span className="ab-badge ab-badge-ok">Verified on {networkLabel}</span></p>
            </>
          )}

          {isPending && (
            <div className="ab-alert ab-alert-warn" style={{ marginBottom: 16, flexDirection: 'column' }}>
              <strong>Registered, but the on-chain anchor is not confirmed yet.</strong>
              <span>{data?.message || 'Check again in a few minutes.'}</span>
              <code style={{ fontSize: 11, wordBreak: 'break-all' }}>Hash: {hash}</code>
            </div>
          )}

          {!isVerified && !isPending && (
            <>
              <div className="ab-alert ab-alert-warn" style={{ marginBottom: 16, flexDirection: 'column' }}>
                <span>This document hash was not found in the registry.</span>
                <code style={{ fontSize: 11, wordBreak: 'break-all' }}>Hash: {hash}</code>
              </div>
              <p className="ab-muted" style={{ fontSize: 13, marginBottom: 12 }}>
                If you generated this proposal in AI BORA, the anchor may still be pending.
              </p>
              <button onClick={checkAgain} disabled={loading} className="ab-btn ab-btn-primary ab-btn-block">
                {loading ? 'Checking…' : 'Check again'}
              </button>
            </>
          )}

          {isPending && (
            <button onClick={checkAgain} disabled={loading} className="ab-btn ab-btn-primary ab-btn-block">
              {loading ? 'Checking…' : 'Check again'}
            </button>
          )}

          <button onClick={() => setLocation('/')} className="ab-btn ab-btn-ghost ab-btn-block" style={{ marginTop: 10 }}>
            Back to home
          </button>
        </div>
      </div>
    </Layout>
  );
}
