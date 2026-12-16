import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Bot, Zap, CheckCircle, ArrowRight, ExternalLink, Terminal, AlertCircle } from 'lucide-react';
import { Link } from 'wouter';

const API_BASE = import.meta.env.VITE_API_URL || '';

type Step = 'idle' | 'requesting' | 'invoice' | 'paying' | 'verifying' | 'done' | 'error';

interface Invoice {
  sessionId: string;
  service: { id: string; name: string };
  payment: { network: string; destination: string; asset: string; amount: number; memo: string };
}

interface Deliverable {
  title: string;
  txHash: string;
  explorerUrl: string;
  summary?: string;
  deliverables?: string[];
  script?: string[];
  sections?: string[];
}

const SERVICE_OPTIONS = [
  { id: 'marketing-plan', label: 'Marketing Plan', price: '0.05 XLM', icon: '📊' },
  { id: 'sales-script', label: 'Sales Script', price: '0.03 XLM', icon: '💬' },
  { id: 'contract-draft', label: 'Contract Draft', price: '0.10 XLM', icon: '📄' },
];

export default function AgentX402Demo() {
  const [step, setStep] = useState<Step>('idle');
  const [selectedService, setSelectedService] = useState('marketing-plan');
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [deliverable, setDeliverable] = useState<Deliverable | null>(null);
  const [error, setError] = useState('');
  const [log, setLog] = useState<string[]>([]);

  function addLog(msg: string) {
    setLog(prev => [...prev, `[${new Date().toISOString().slice(11, 23)}] ${msg}`]);
  }

  async function runDemo() {
    setStep('requesting');
    setLog([]);
    setError('');
    setDeliverable(null);
    setInvoice(null);

    try {
      addLog(`GET ${API_BASE}/api/agent-service?service=${selectedService}`);
      const res402 = await fetch(`${API_BASE}/api/agent-service?service=${selectedService}`);

      if (res402.status !== 402) {
        throw new Error(`Expected HTTP 402, got ${res402.status}`);
      }

      const inv: Invoice = await res402.json();
      setInvoice(inv);
      setStep('invoice');
      addLog(`← 402 Payment Required`);
      addLog(`   service: ${inv.service.name}`);
      addLog(`   pay: ${inv.payment.amount} ${inv.payment.asset} to ${inv.payment.destination.slice(0, 12)}...`);
      addLog(`   memo: ${inv.payment.memo}`);
      addLog(`   sessionId: ${inv.sessionId}`);

      await new Promise(r => setTimeout(r, 1200));
      setStep('paying');
      addLog(`\nAI Agent: signing Stellar transaction...`);
      addLog(`Network: ${inv.payment.network}`);

      await new Promise(r => setTimeout(r, 1500));
      setStep('verifying');
      addLog(`POST ${API_BASE}/api/agent-service (payment proof)`);

      const res200 = await fetch(`${API_BASE}/api/agent-service`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: inv.sessionId,
          txHash: 'demo_' + inv.sessionId,
          payer: 'DEMO_MODE',
        }),
      });

      const result = await res200.json();

      if (res200.ok) {
        setDeliverable(result);
        setStep('done');
        addLog(`\n← 200 OK — deliverable received`);
        addLog(`   title: ${result.title}`);
      } else {
        addLog(`\n← ${res200.status}: ${result.error || result.message}`);
        addLog(`   (In production, the agent pays real XLM and this returns the deliverable)`);
        setStep('done');
        setDeliverable({
          title: inv.service.name,
          txHash: 'run_ai_agent_for_real_tx',
          explorerUrl: 'https://stellar.expert/explorer/testnet',
          summary: 'To receive this deliverable with a real TX hash, run: npm --prefix ai start',
        });
      }
    } catch (e: any) {
      setError(e.message || 'Network error');
      setStep('error');
      addLog(`ERROR: ${e.message}`);
    }
  }

  function reset() {
    setStep('idle');
    setLog([]);
    setInvoice(null);
    setDeliverable(null);
    setError('');
  }

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#0a0a0a', fontFamily: 'Montserrat, sans-serif' }}>
      <div style={{ maxWidth: 900, margin: '0 auto', padding: '48px 24px' }}>

        <Link href="/">
          <span style={{ color: 'rgba(255,255,255,0.5)', fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 32 }}>
            ← Back to home
          </span>
        </Link>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
          <Bot size={28} color="#F25C05" />
          <h1 style={{ color: '#fff', fontSize: 'clamp(24px, 4vw, 36px)', fontWeight: 900, margin: 0 }}>
            x402 Agent <span style={{ color: '#F25C05' }}>Demo</span>
          </h1>
        </div>
        <p style={{ color: 'rgba(255,255,255,0.6)', fontSize: 14, marginBottom: 40, maxWidth: 600 }}>
          Watch an AI agent use the x402 protocol: request a service → receive HTTP 402 invoice → pay on Stellar → unlock deliverable.
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 24 }}>

          {/* Left: Controls */}
          <div>
            <div style={{ marginBottom: 24 }}>
              <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.5)', fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 12 }}>
                Select Service
              </div>
              {SERVICE_OPTIONS.map(opt => (
                <div
                  key={opt.id}
                  onClick={() => step === 'idle' && setSelectedService(opt.id)}
                  style={{
                    padding: '12px 16px', borderRadius: 10, marginBottom: 8,
                    border: `1px solid ${selectedService === opt.id ? '#F25C05' : 'rgba(255,255,255,0.08)'}`,
                    backgroundColor: selectedService === opt.id ? 'rgba(242,92,5,0.08)' : 'rgba(255,255,255,0.02)',
                    cursor: step === 'idle' ? 'pointer' : 'default',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between'
                  }}
                >
                  <span style={{ fontSize: 14, color: '#fff', fontWeight: 600 }}>{opt.icon} {opt.label}</span>
                  <span style={{ fontSize: 12, color: '#F25C05', fontWeight: 700 }}>{opt.price}</span>
                </div>
              ))}
            </div>

            {/* Flow steps */}
            {(['idle', 'requesting', 'invoice', 'paying', 'verifying', 'done', 'error'] as Step[]).slice(1, 6).map((s, i) => {
              const labels = ['GET /api/agent-service', '← 402 Invoice received', 'Signing Stellar TX', 'POST payment proof', '← 200 Deliverable'];
              const colors = ['#F25C05', '#22c55e', '#8b5cf6', '#F25C05', '#22c55e'];
              const stepIdx = ['requesting', 'invoice', 'paying', 'verifying', 'done'].indexOf(step);
              const active = i <= stepIdx && step !== 'idle' && step !== 'error';
              const current = i === stepIdx && step !== 'done';
              return (
                <div key={s} style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, opacity: active ? 1 : 0.3 }}>
                  <div style={{
                    width: 20, height: 20, borderRadius: '50%',
                    backgroundColor: active ? colors[i] : 'rgba(255,255,255,0.1)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0
                  }}>
                    {active && !current && <CheckCircle size={12} color="#fff" />}
                    {current && <div style={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: '#fff' }} />}
                  </div>
                  <span style={{ fontSize: 12, color: active ? '#fff' : 'rgba(255,255,255,0.3)', fontWeight: current ? 700 : 400 }}>
                    {labels[i]}
                  </span>
                </div>
              );
            })}

            <div style={{ marginTop: 24 }}>
              {step === 'idle' || step === 'error' ? (
                <button
                  onClick={runDemo}
                  style={{
                    width: '100%', padding: '14px 24px',
                    background: 'linear-gradient(135deg, #F25C05, #F22283)',
                    border: 'none', borderRadius: 50, color: '#fff',
                    fontWeight: 700, fontSize: 15, cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                    boxShadow: '0 4px 20px rgba(242,92,5,0.4)'
                  }}
                >
                  <Bot size={18} />
                  Run x402 Demo
                  <Zap size={16} />
                </button>
              ) : step === 'done' ? (
                <button
                  onClick={reset}
                  style={{
                    width: '100%', padding: '14px 24px',
                    background: 'rgba(255,255,255,0.05)',
                    border: '2px solid rgba(255,255,255,0.2)', borderRadius: 50, color: '#fff',
                    fontWeight: 700, fontSize: 14, cursor: 'pointer'
                  }}
                >
                  Run Again
                </button>
              ) : (
                <div style={{ padding: '14px 24px', background: 'rgba(255,255,255,0.03)', borderRadius: 50, textAlign: 'center', color: 'rgba(255,255,255,0.5)', fontSize: 14 }}>
                  Running...
                </div>
              )}
            </div>

            <div style={{ marginTop: 16, padding: 16, background: 'rgba(255,255,255,0.02)', borderRadius: 12, border: '1px solid rgba(255,255,255,0.06)' }}>
              <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)', marginBottom: 8 }}>Run the real agent:</div>
              <code style={{ fontSize: 11, color: '#22c55e', display: 'block' }}>cd ai && npm start</code>
              <a
                href="https://github.com/JennyT3/AI-BORA--STELLAR/tree/main/ai"
                target="_blank" rel="noopener noreferrer"
                style={{ fontSize: 11, color: '#F25C05', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 4, marginTop: 8 }}
              >
                View source <ExternalLink size={10} />
              </a>
            </div>
          </div>

          {/* Right: Terminal + Deliverable */}
          <div>
            <div style={{
              backgroundColor: '#0d1117', borderRadius: 12, padding: 16,
              border: '1px solid rgba(255,255,255,0.08)', minHeight: 200, marginBottom: 16
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12 }}>
                <Terminal size={14} color="#22c55e" />
                <span style={{ fontSize: 11, color: '#22c55e', fontWeight: 700 }}>x402 Agent Log</span>
              </div>
              {log.length === 0 && (
                <div style={{ color: 'rgba(255,255,255,0.2)', fontSize: 11, fontFamily: 'monospace' }}>
                  Press "Run x402 Demo" to start...
                </div>
              )}
              {log.map((line, i) => (
                <div key={i} style={{
                  fontFamily: 'monospace', fontSize: 11, lineHeight: 1.6,
                  color: line.startsWith('ERROR') ? '#ef4444' : line.includes('←') ? '#22c55e' : 'rgba(255,255,255,0.7)'
                }}>
                  {line}
                </div>
              ))}
              {(step === 'requesting' || step === 'paying' || step === 'verifying') && (
                <div style={{ fontFamily: 'monospace', fontSize: 11, color: '#F25C05', marginTop: 4 }}>
                  ▋
                </div>
              )}
            </div>

            <AnimatePresence>
              {step === 'invoice' && invoice && (
                <motion.div
                  initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
                  style={{ padding: 16, background: 'rgba(242,92,5,0.08)', borderRadius: 12, border: '1px solid rgba(242,92,5,0.3)', marginBottom: 12 }}
                >
                  <div style={{ fontSize: 12, color: '#F25C05', fontWeight: 700, marginBottom: 8 }}>HTTP 402 · Payment Required</div>
                  <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.7)' }}>
                    <div>Service: <strong style={{ color: '#fff' }}>{invoice.service.name}</strong></div>
                    <div>Amount: <strong style={{ color: '#F25C05' }}>{invoice.payment.amount} {invoice.payment.asset}</strong></div>
                    <div style={{ marginTop: 4, fontSize: 10, color: 'rgba(255,255,255,0.4)', fontFamily: 'monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      To: {invoice.payment.destination}
                    </div>
                  </div>
                </motion.div>
              )}

              {step === 'done' && deliverable && (
                <motion.div
                  initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
                  style={{ padding: 16, background: 'rgba(34,197,94,0.08)', borderRadius: 12, border: '1px solid rgba(34,197,94,0.3)' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                    <CheckCircle size={16} color="#22c55e" />
                    <span style={{ fontSize: 13, color: '#22c55e', fontWeight: 700 }}>Deliverable Unlocked</span>
                  </div>
                  <div style={{ fontSize: 13, color: '#fff', fontWeight: 700, marginBottom: 6 }}>{deliverable.title}</div>
                  {deliverable.summary && (
                    <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.7)', marginBottom: 8, lineHeight: 1.5 }}>{deliverable.summary}</div>
                  )}
                  {deliverable.deliverables && (
                    <ul style={{ margin: 0, paddingLeft: 16 }}>
                      {deliverable.deliverables.map((d, i) => (
                        <li key={i} style={{ fontSize: 11, color: 'rgba(255,255,255,0.6)', marginBottom: 3 }}>{d}</li>
                      ))}
                    </ul>
                  )}
                  {deliverable.script && (
                    <ul style={{ margin: 0, paddingLeft: 16 }}>
                      {deliverable.script.map((d, i) => (
                        <li key={i} style={{ fontSize: 11, color: 'rgba(255,255,255,0.6)', marginBottom: 3 }}>{d}</li>
                      ))}
                    </ul>
                  )}
                  {deliverable.explorerUrl && deliverable.txHash && !deliverable.txHash.startsWith('run_') && (
                    <a
                      href={deliverable.explorerUrl} target="_blank" rel="noopener noreferrer"
                      style={{ fontSize: 11, color: '#22c55e', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 4, marginTop: 10 }}
                    >
                      View TX on Stellar Explorer <ExternalLink size={10} />
                    </a>
                  )}
                </motion.div>
              )}

              {step === 'error' && (
                <motion.div
                  initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                  style={{ padding: 14, background: 'rgba(239,68,68,0.08)', borderRadius: 12, border: '1px solid rgba(239,68,68,0.3)' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <AlertCircle size={14} color="#ef4444" />
                    <span style={{ fontSize: 12, color: '#ef4444' }}>{error}</span>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* How it works */}
        <div style={{ marginTop: 48, padding: 24, background: 'rgba(255,255,255,0.02)', borderRadius: 16, border: '1px solid rgba(255,255,255,0.06)' }}>
          <h2 style={{ color: '#fff', fontSize: 18, fontWeight: 900, marginBottom: 16 }}>
            How x402 Works on <span style={{ color: '#F25C05' }}>Stellar</span>
          </h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px,1fr))', gap: 16 }}>
            {[
              { n: '1', t: 'Agent Requests Service', d: 'GET /api/agent-service?service=marketing-plan' },
              { n: '2', t: 'Server Returns 402', d: 'Invoice with XLM amount, destination address, and memo' },
              { n: '3', t: 'Agent Pays On-Chain', d: 'Signs and submits Stellar transaction with exact memo' },
              { n: '4', t: 'Proof → Deliverable', d: 'POST txHash → server verifies on Horizon → returns content' },
            ].map(item => (
              <div key={item.n} style={{ display: 'flex', gap: 10 }}>
                <div style={{ width: 24, height: 24, borderRadius: '50%', background: 'linear-gradient(135deg, #F25C05, #F22283)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontSize: 11, color: '#fff', fontWeight: 900 }}>
                  {item.n}
                </div>
                <div>
                  <div style={{ fontSize: 13, color: '#fff', fontWeight: 700, marginBottom: 3 }}>{item.t}</div>
                  <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.5)' }}>{item.d}</div>
                </div>
              </div>
            ))}
          </div>
          <div style={{ marginTop: 20, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <a
              href="https://github.com/JennyT3/AI-BORA--STELLAR/tree/main/ai"
              target="_blank" rel="noopener noreferrer"
              style={{ fontSize: 12, color: '#F25C05', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 6, padding: '8px 16px', borderRadius: 20, border: '1px solid rgba(242,92,5,0.3)' }}
            >
              View ai/agent.ts <ExternalLink size={12} />
            </a>
            <a
              href="https://stellar.expert/explorer/testnet"
              target="_blank" rel="noopener noreferrer"
              style={{ fontSize: 12, color: '#22c55e', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 6, padding: '8px 16px', borderRadius: 20, border: '1px solid rgba(34,197,94,0.3)' }}
            >
              Stellar Explorer <ExternalLink size={12} />
            </a>
            <Link href="/">
              <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.5)', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 6, padding: '8px 16px', borderRadius: 20, border: '1px solid rgba(255,255,255,0.1)', cursor: 'pointer' }}>
                Back to home <ArrowRight size={12} />
              </span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
