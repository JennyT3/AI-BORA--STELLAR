import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { Bot, Play, Loader2, CheckCircle2, ExternalLink, AlertCircle, RotateCcw, Terminal, Store, ArrowRight } from 'lucide-react';
import { Layout, shortAddr, GITHUB_URL } from '../components/brand/Layout';
import { PaymentsTable, PaymentsTableSkeleton } from '../components/PaymentsTable';
import { Reveal, FlowLine, AnimatedCheck, motion, AnimatePresence, useReducedMotion } from '../components/brand/MotionBits';
import { EXPLORER_URLS } from '../config/contracts';
import {
  AGENT_DEMO_SERVICES, VENDOR_PUBLIC, runAgentPayment, fetchVendorPayments,
  type AgentDemoServiceId, type AgentRunResult, type VendorPayment,
} from '../lib/agentPayments';

type Phase = 'idle' | 'wallet' | 'fund' | 'pay' | 'confirm' | 'done' | 'error';

const PROGRESS: { id: Phase; title: string; detail: string }[] = [
  { id: 'wallet', title: 'Create agent wallet', detail: 'Temporary keypair, generated in your browser.' },
  { id: 'fund', title: 'Fund on testnet', detail: 'Friendbot sends test XLM.' },
  { id: 'pay', title: 'Pay the provider', detail: 'XLM payment with memo hash(AI-BORA:<service>).' },
  { id: 'confirm', title: 'Confirm on Stellar', detail: 'Transaction read back from Horizon.' },
];
const ORDER: Phase[] = ['wallet', 'fund', 'pay', 'confirm', 'done'];

export default function AgentDemo() {
  const [service, setService] = useState<AgentDemoServiceId>('marketing-plan');
  const [phase, setPhase] = useState<Phase>('idle');
  const [log, setLog] = useState<string[]>([]);
  const [result, setResult] = useState<AgentRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<VendorPayment[] | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const reduce = useReducedMotion();

  useEffect(() => { document.title = 'Live Demo · AI BORA'; }, []);

  // Tick the post-run cooldown so Friendbot isn't spammed
  useEffect(() => {
    if (!cooldownUntil) return;
    const id = setInterval(() => {
      const left = Math.ceil((cooldownUntil - Date.now()) / 1000);
      if (left <= 0) { setCooldownUntil(null); setCooldownLeft(0); }
      else setCooldownLeft(left);
    }, 500);
    return () => clearInterval(id);
  }, [cooldownUntil]);

  const running = ['wallet', 'fund', 'pay', 'confirm'].includes(phase);
  const onCooldown = !!cooldownUntil;
  const selected = AGENT_DEMO_SERVICES.find(s => s.id === service)!;
  const idx = ORDER.indexOf(phase === 'error' ? 'wallet' : phase);

  const loadRecent = () => { fetchVendorPayments(5).then(setRecent).catch(() => setRecent([])); };
  useEffect(loadRecent, []);

  const addLog = (m: string) => setLog(l => [...l, '[' + new Date().toISOString().slice(11, 19) + '] ' + m]);

  async function run() {
    setLog([]); setResult(null); setError(null); setPhase('wallet');
    addLog('Service: ' + service + ' · price ' + selected.price + ' XLM');
    try {
      const r = await runAgentPayment(service, (step, msg) => { setPhase(step); addLog(msg); });
      addLog('Confirmed in ledger ' + r.ledger + ' · tx ' + r.txHash);
      setResult(r);
      setPhase('done');
      setCooldownUntil(Date.now() + 15000);
      loadRecent();
    } catch (e: any) {
      const msg = e?.message || 'Unexpected error';
      addLog('Error: ' + msg);
      setError(msg);
      setPhase('error');
    }
  }

  function reset() { setPhase('idle'); setLog([]); setResult(null); setError(null); }

  return (
    <Layout>
      <section className="ab-page-head ab-center">
        <span className="ab-eyebrow"><Bot size={14} /> Live demo · Stellar testnet</span>
        <h1>Watch an AI agent <span className="ab-pill">pay</span></h1>
        <p className="ab-lead">Pick a service, press run, see the confirmed transaction.</p>
      </section>

      <section style={{ padding: '0 0 8px' }}>
        <div className="ab-container">
          <div className="ab-alert ab-alert-warn" style={{ justifyContent: 'center', fontSize: 13 }}>
            <AlertCircle size={15} style={{ flexShrink: 0 }} />
            <span>
              <strong>Testnet demo</strong> — Friendbot funds the wallet with fake XLM. No real funds are used.
              This browser simulation shows how an AI agent invokes the Stellar SDK; it does not run the production agent CLI.
            </span>
          </div>
        </div>
      </section>

      <section style={{ padding: '8px 0 40px' }}>
        <div className="ab-container">
          <Reveal>
            <div className="ab-flowstrip ab-demo-flow">
              <div className="ab-flow-end">
                <span className="ab-chip ab-chip-sm ab-chip-orange"><Bot size={20} /></span>
                <span>AI agent<small>{result ? shortAddr(result.agentPublic, 6) : 'Temporary wallet'}</small></span>
              </div>
              <FlowLine speed={phase === 'done' ? 2.2 : 3.2} />
              <div className="ab-flow-end">
                <span className={'ab-chip ab-chip-sm ' + (phase === 'done' ? 'ab-chip-cyan' : 'ab-chip-purple')}><Store size={20} /></span>
                <span>Provider<small>{shortAddr(VENDOR_PUBLIC, 6)}</small></span>
              </div>
            </div>
          </Reveal>
        </div>

        <div className="ab-container ab-grid ab-grid-2" style={{ alignItems: 'start' }}>
          <div className="ab-card">
            <h3 className="ab-card-title"><span className="ab-chip ab-chip-sm ab-chip-orange"><Bot size={18} /></span>1. Choose a service</h3>
            <div className="ab-choice" role="radiogroup" aria-label="Service">
              {AGENT_DEMO_SERVICES.map(s => (
                <label key={s.id} className={service === s.id ? 'sel' : ''}>
                  <span className="ab-choice-label">
                    <input type="radio" name="service" value={s.id} checked={service === s.id} disabled={running} onChange={() => setService(s.id)} />
                    <strong>{s.label}</strong>
                  </span>
                  <span className="price">{s.price} XLM</span>
                </label>
              ))}
            </div>
            <div className="ab-kv" style={{ marginTop: 16 }}>
              <span className="k"><Store size={13} style={{ display: 'inline', verticalAlign: 'middle' }} /> Provider</span>
              <span className="v"><a href={EXPLORER_URLS.account(VENDOR_PUBLIC)} target="_blank" rel="noopener noreferrer">{shortAddr(VENDOR_PUBLIC, 8)} <ExternalLink size={12} /></a></span>
            </div>
            <div className="ab-actions">
              <button className="ab-btn ab-btn-primary" onClick={run} disabled={running || onCooldown} style={{ flex: 1 }}>
                {running ? <><Loader2 size={16} className="ab-spin" /> Agent is paying…</> : onCooldown ? <>Wait {cooldownLeft}s…</> : <><Play size={16} /> 2. Run agent payment</>}
              </button>
              {(phase === 'done' || phase === 'error') && (
                <button className="ab-btn ab-btn-ghost" onClick={reset}><RotateCcw size={15} /> Reset</button>
              )}
            </div>
          </div>

          <div className="ab-grid" style={{ gap: 20 }}>
            <div className={'ab-card' + (phase === 'done' ? ' ab-card-cyan' : '')} aria-live="polite">
              <h3 className="ab-card-title">3. Payment progress</h3>
              <ol className="ab-stepper">
                {PROGRESS.map((p, i) => {
                  const done = phase === 'done' || (running && idx > i);
                  const active = running && idx === i;
                  return (
                    <li key={p.id} className={done ? 'done' : active ? 'active' : ''}>
                      <span className="dot">{done ? <CheckCircle2 size={15} /> : active ? <Loader2 size={14} className="ab-spin" /> : i + 1}</span>
                      <span><strong>{p.title}</strong><span className="d">{p.detail}</span></span>
                    </li>
                  );
                })}
              </ol>

              {phase === 'idle' && <div className="ab-alert ab-alert-info" style={{ marginTop: 16 }}>Ready. Pick a service and run the agent.</div>}
              {error && (
                <div className="ab-alert ab-alert-err" style={{ marginTop: 16 }}>
                  <AlertCircle size={18} style={{ flexShrink: 0 }} />
                  <span><strong>Payment not completed.</strong> {error}</span>
                </div>
              )}

              <AnimatePresence>
                {result && phase === 'done' && (
                  <motion.div style={{ marginTop: 18 }} initial={reduce ? false : { opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
                    <div className="ab-confirmed">
                      <AnimatedCheck />
                      <h3>Payment confirmed</h3>
                    </div>
                    <div className="ab-kv"><span className="k">Service</span><span className="v">{selected.label}</span></div>
                    <div className="ab-kv"><span className="k">Amount</span><span className="v">{result.amount} XLM</span></div>
                    <div className="ab-kv"><span className="k">Agent wallet</span><span className="v"><a href={EXPLORER_URLS.account(result.agentPublic)} target="_blank" rel="noopener noreferrer">{shortAddr(result.agentPublic, 8)} <ExternalLink size={12} /></a></span></div>
                    <div className="ab-kv"><span className="k">Ledger</span><span className="v">{result.ledger}</span></div>
                    <div className="ab-kv"><span className="k">Memo</span><span className="v">{result.memoMatches ? <span className="ab-badge ab-badge-ok">hash matches AI-BORA:{service}</span> : <span className="ab-badge ab-badge-warn">memo differs</span>}</span></div>
                    <div className="ab-kv"><span className="k">Transaction</span><span className="v ab-mono" style={{ fontSize: 12 }}>{shortAddr(result.txHash, 10)}</span></div>
                    <a className="ab-btn ab-btn-cyan ab-btn-block" style={{ marginTop: 16 }} href={EXPLORER_URLS.transaction(result.txHash)} target="_blank" rel="noopener noreferrer">
                      View on Stellar Expert <ExternalLink size={15} />
                    </a>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {log.length > 0 && (
              <div className="ab-card" style={{ padding: 16 }}>
                <div className="ab-log-title"><Terminal size={15} /> Agent log</div>
                <pre className="ab-log">{log.join('\n')}</pre>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="ab-section ab-alt">
        <div className="ab-container">
          <Reveal className="ab-section-head"><h2 style={{ fontSize: '1.5rem' }}>Recent payments</h2></Reveal>
          <div className="ab-card ab-table-card">
            {recent === null && <PaymentsTableSkeleton rows={3} />}
            {recent && recent.length === 0 && <p className="ab-muted">No payments to show.</p>}
            {recent && recent.length > 0 && <PaymentsTable payments={recent} />}
          </div>
        </div>
        <div className="ab-container ab-dev">
          <a className="ab-btn ab-btn-ghost ab-btn-sm" href={GITHUB_URL + '/blob/main/ai/agent.ts'} target="_blank" rel="noopener noreferrer">
            CLI agent: ai/agent.ts <ArrowRight size={14} />
          </a>
          <Link href="/" className="ab-muted ab-small">← Back to home</Link>
        </div>
      </section>
    </Layout>
  );
}
