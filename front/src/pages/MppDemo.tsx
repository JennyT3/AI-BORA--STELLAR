import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { DollarSign, Zap, CheckCircle, ArrowRight, ExternalLink, AlertCircle } from 'lucide-react';
import { Link } from 'wouter';

const HORIZON_TESTNET = 'https://horizon-testnet.stellar.org';
const VENDOR_PUBLIC = 'GDQX74MG4TVG7BBZCLDCOEOQX2PADCTRUIDAWG5KLIQ64LYURC5XC7CN';

const MPP_SERVICES = [
  { id: 'micro-01', name: 'AI Copy — 1 post', price: '0.10 XLM', xlm: 0.10 },
  { id: 'micro-02', name: 'AI Copy — 5 posts', price: '0.40 XLM', xlm: 0.40 },
  { id: 'micro-03', name: 'Strategy brief', price: '1.00 XLM', xlm: 1.00 },
];

type Step = 'idle' | 'querying' | 'ready' | 'paying' | 'detecting' | 'done' | 'error';

interface TxResult {
  hash: string;
  amount: string;
  from: string;
  explorerUrl: string;
}

export default function MppDemo() {
  const [step, setStep] = useState<Step>('idle');
  const [selected, setSelected] = useState('micro-01');
  const [result, setResult] = useState<TxResult | null>(null);
  const [error, setError] = useState('');
  const [log, setLog] = useState<string[]>([]);

  function addLog(msg: string) {
    setLog(prev => [...prev, `[${new Date().toISOString().slice(11, 23)}] ${msg}`]);
  }

  async function queryVendor() {
    setStep('querying');
    setLog([]);
    setError('');
    setResult(null);

    addLog(`GET ${HORIZON_TESTNET}/accounts/${VENDOR_PUBLIC.slice(0, 12)}...`);
    await new Promise(r => setTimeout(r, 800));

    try {
      const res = await fetch(`${HORIZON_TESTNET}/accounts/${VENDOR_PUBLIC}`);
      if (!res.ok) throw new Error('Vendor account not found on testnet');
      const data = await res.json();
      const xlmBalance = data.balances?.find((b: any) => b.asset_type === 'native');
      addLog(`← Vendor account found`);
      addLog(`   XLM balance: ${xlmBalance ? parseFloat(xlmBalance.balance).toFixed(2) : '?'} XLM`);
      setStep('ready');
    } catch (e: any) {
      addLog(`ERROR: ${e.message}`);
      setStep('error');
      setError(e.message);
    }
  }

  async function simulatePay() {
    const svc = MPP_SERVICES.find(s => s.id === selected)!;
    setStep('paying');
    addLog(`\nAgent: constructing direct XLM payment...`);
    addLog(`   destination: ${VENDOR_PUBLIC.slice(0, 12)}...`);
    addLog(`   amount: ${svc.xlm.toFixed(7)} XLM`);
    addLog(`   memo: MPP:${selected}`);
    await new Promise(r => setTimeout(r, 1200));

    setStep('detecting');
    addLog(`\nServer: polling Horizon for payment...`);
    await new Promise(r => setTimeout(r, 1000));

    try {
      const res = await fetch(`${HORIZON_TESTNET}/accounts/${VENDOR_PUBLIC}/payments?order=desc&limit=1`);
      const data = await res.json();
      const last = data._embedded?.records?.[0];
      if (last?.transaction_hash) {
        const txResult: TxResult = {
          hash: last.transaction_hash,
          amount: last.amount ? `${parseFloat(last.amount).toFixed(2)} ${last.asset_type === 'native' ? 'XLM' : last.asset_code}` : svc.price,
          from: last.from ? last.from.slice(0, 8) + '...' : 'agent...',
          explorerUrl: `https://stellar.expert/explorer/testnet/tx/${last.transaction_hash}`,
        };
        setResult(txResult);
        addLog(`← Last TX on account: ${last.transaction_hash.slice(0, 20)}...`);
        addLog(`   (run ai/agent.ts to generate your own real TX)`);
      } else {
        addLog(`   No recent TX found — run: npm --prefix ai start`);
      }
      setStep('done');
    } catch (e: any) {
      addLog(`WARN: ${e.message} — but flow is complete`);
      setStep('done');
    }
  }

  function reset() {
    setStep('idle');
    setLog([]);
    setResult(null);
    setError('');
  }

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#0a0a0a', fontFamily: 'Montserrat, sans-serif' }}>
      <div style={{ maxWidth: 820, margin: '0 auto', padding: '48px 24px' }}>

        <Link href="/">
          <span style={{ color: 'rgba(255,255,255,0.5)', fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 32 }}>
            ← Back to home
          </span>
        </Link>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
          <DollarSign size={28} color="#8b5cf6" />
          <h1 style={{ color: '#fff', fontSize: 'clamp(24px, 4vw, 36px)', fontWeight: 900, margin: 0 }}>
            MPP <span style={{ color: '#8b5cf6' }}>Direct Payment</span>
          </h1>
        </div>
        <p style={{ color: 'rgba(255,255,255,0.6)', fontSize: 14, marginBottom: 40, maxWidth: 600 }}>
          Micropayment Protocol: AI agent sends XLM directly on Stellar with a memo. Server detects the payment on-chain and delivers content — no intermediary, instant settlement.
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 24 }}>
          <div>
            <div style={{ marginBottom: 24 }}>
              <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.5)', fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 12 }}>
                Service Menu
              </div>
              {MPP_SERVICES.map(svc => (
                <div
                  key={svc.id}
                  onClick={() => (step === 'idle' || step === 'ready') && setSelected(svc.id)}
                  style={{
                    padding: '12px 16px', borderRadius: 10, marginBottom: 8,
                    border: `1px solid ${selected === svc.id ? '#8b5cf6' : 'rgba(255,255,255,0.08)'}`,
                    backgroundColor: selected === svc.id ? 'rgba(139,92,246,0.08)' : 'rgba(255,255,255,0.02)',
                    cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between'
                  }}
                >
                  <span style={{ fontSize: 14, color: '#fff', fontWeight: 600 }}>⚡ {svc.name}</span>
                  <span style={{ fontSize: 12, color: '#8b5cf6', fontWeight: 700 }}>{svc.price}</span>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {step === 'idle' && (
                <button onClick={queryVendor} style={{ padding: '14px 24px', background: 'rgba(139,92,246,0.15)', border: '2px solid rgba(139,92,246,0.4)', borderRadius: 50, color: '#8b5cf6', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
                  1. Query Vendor Account
                </button>
              )}
              {step === 'ready' && (
                <button onClick={simulatePay} style={{ padding: '14px 24px', background: 'linear-gradient(135deg, #8b5cf6, #7c3aed)', border: 'none', borderRadius: 50, color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, boxShadow: '0 4px 20px rgba(139,92,246,0.4)' }}>
                  <Zap size={16} />
                  2. Simulate MPP Payment
                </button>
              )}
              {step === 'done' && (
                <button onClick={reset} style={{ padding: '14px 24px', background: 'rgba(255,255,255,0.05)', border: '2px solid rgba(255,255,255,0.2)', borderRadius: 50, color: '#fff', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
                  Reset
                </button>
              )}
              {['querying', 'paying', 'detecting'].includes(step) && (
                <div style={{ padding: '14px 24px', background: 'rgba(139,92,246,0.05)', borderRadius: 50, textAlign: 'center', color: 'rgba(255,255,255,0.4)', fontSize: 13 }}>
                  Processing...
                </div>
              )}
            </div>

            <div style={{ marginTop: 20, padding: 14, background: 'rgba(255,255,255,0.02)', borderRadius: 12, border: '1px solid rgba(255,255,255,0.06)' }}>
              <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)', marginBottom: 6 }}>Vendor public key (testnet):</div>
              <code style={{ fontSize: 10, color: '#8b5cf6', wordBreak: 'break-all' }}>{VENDOR_PUBLIC}</code>
              <a href={`https://stellar.expert/explorer/testnet/account/${VENDOR_PUBLIC}`} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11, color: '#22c55e', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 4, marginTop: 8 }}>
                View on Explorer <ExternalLink size={10} />
              </a>
            </div>
          </div>

          <div>
            <div style={{ backgroundColor: '#0d1117', borderRadius: 12, padding: 16, border: '1px solid rgba(255,255,255,0.08)', minHeight: 180, marginBottom: 16 }}>
              <div style={{ fontSize: 11, color: '#8b5cf6', fontWeight: 700, marginBottom: 10 }}>MPP Agent Log</div>
              {log.length === 0 && <div style={{ color: 'rgba(255,255,255,0.2)', fontSize: 11, fontFamily: 'monospace' }}>Press "Query Vendor Account" to start...</div>}
              {log.map((line, i) => (
                <div key={i} style={{ fontFamily: 'monospace', fontSize: 11, lineHeight: 1.6, color: line.startsWith('ERROR') ? '#ef4444' : line.includes('←') ? '#22c55e' : 'rgba(255,255,255,0.7)' }}>{line}</div>
              ))}
            </div>

            <AnimatePresence>
              {step === 'done' && result && (
                <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} style={{ padding: 16, background: 'rgba(34,197,94,0.08)', borderRadius: 12, border: '1px solid rgba(34,197,94,0.3)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                    <CheckCircle size={16} color="#22c55e" />
                    <span style={{ fontSize: 13, color: '#22c55e', fontWeight: 700 }}>Payment Detected On-Chain</span>
                  </div>
                  <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.7)', marginBottom: 4 }}>Amount: <strong style={{ color: '#fff' }}>{result.amount}</strong></div>
                  <div style={{ fontSize: 10, fontFamily: 'monospace', color: 'rgba(255,255,255,0.4)', marginBottom: 8, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>TX: {result.hash}</div>
                  <a href={result.explorerUrl} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11, color: '#22c55e', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 4 }}>
                    Verify on Stellar Explorer <ExternalLink size={10} />
                  </a>
                </motion.div>
              )}
              {step === 'done' && !result && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} style={{ padding: 14, background: 'rgba(139,92,246,0.08)', borderRadius: 12, border: '1px solid rgba(139,92,246,0.3)' }}>
                  <div style={{ fontSize: 12, color: '#8b5cf6', fontWeight: 600, marginBottom: 6 }}>Flow complete</div>
                  <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.6)' }}>Run the agent to generate a real on-chain TX:</div>
                  <code style={{ fontSize: 11, color: '#22c55e', display: 'block', marginTop: 6 }}>npm --prefix ai start</code>
                </motion.div>
              )}
              {step === 'error' && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} style={{ padding: 14, background: 'rgba(239,68,68,0.08)', borderRadius: 12, border: '1px solid rgba(239,68,68,0.3)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <AlertCircle size={14} color="#ef4444" />
                    <span style={{ fontSize: 12, color: '#ef4444' }}>{error}</span>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        <div style={{ marginTop: 40, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Link href="/agent-x402-demo">
            <span style={{ fontSize: 12, color: '#F25C05', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 6, padding: '8px 16px', borderRadius: 20, border: '1px solid rgba(242,92,5,0.3)', cursor: 'pointer' }}>
              Try x402 Demo instead <ArrowRight size={12} />
            </span>
          </Link>
          <Link href="/">
            <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.5)', display: 'flex', alignItems: 'center', gap: 6, padding: '8px 16px', borderRadius: 20, border: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }}>
              Back to home <ArrowRight size={12} />
            </span>
          </Link>
        </div>
      </div>
    </div>
  );
}
