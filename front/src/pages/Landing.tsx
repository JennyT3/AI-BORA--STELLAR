import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import {
  ArrowRight, Bot, Store, Wallet, Split, ExternalLink, Play, KeyRound, Send, CheckCircle2, Users, ScrollText, Boxes,
} from 'lucide-react';
import { Layout, shortAddr } from '../components/brand/Layout';
import { Reveal, Stagger, Item, FlowLine, CountUp, motion, useReducedMotion } from '../components/brand/MotionBits';
import { CONTRACT_IDS, EXPLORER_URLS } from '../config/contracts';
import { VENDOR_PUBLIC, fetchVendorPayments, matchService, type VendorPayment } from '../lib/agentPayments';

const STEPS = [
  { icon: KeyRound, title: 'Agent wallet', text: 'The AI agent pays from its own Stellar testnet account.' },
  { icon: Store, title: 'Pick a service', text: 'Marketing plan 0.05, sales script 0.03, contract draft 0.10 XLM.' },
  { icon: Send, title: 'Pay the provider', text: 'Signed XLM payment with a hash memo, AI-BORA:<service>.' },
  { icon: CheckCircle2, title: 'Confirmed', text: 'Settled in seconds and verifiable on Stellar Expert.' },
];

const CONTRACTS = [
  { name: 'PaymentSplitter', id: CONTRACT_IDS.PAYMENT_SPLITTER, icon: Split, text: '70% company · 30% collaborator' },
  { name: 'ProposalRegistry', id: CONTRACT_IDS.PROPOSAL_REGISTRY, icon: ScrollText, text: 'Anchors proposal PDF hashes' },
  { name: 'AgentRegistry', id: CONTRACT_IDS.AGENT_REGISTRY, icon: Boxes, text: 'On-chain AI agent registry' },
];

function FlowStrip() {
  return (
    <div className="ab-flowstrip">
      <div className="ab-flow-end">
        <span className="ab-chip ab-chip-orange"><Bot size={24} /></span>
        <span>AI agent</span>
      </div>
      <FlowLine />
      <div className="ab-flow-end">
        <span className="ab-chip ab-chip-cyan"><Store size={24} /></span>
        <span>Provider</span>
      </div>
    </div>
  );
}

export function PaymentsTable({ payments }: { payments: VendorPayment[] }) {
  const reduce = useReducedMotion();
  return (
    <div className="ab-table-wrap">
      <table className="ab-table">
        <thead>
          <tr><th>Date (UTC)</th><th>From agent</th><th>Amount</th><th>Service</th><th>Status</th><th>Transaction</th></tr>
        </thead>
        <tbody>
          {payments.map((p, i) => {
            const svc = matchService(p.memo);
            return (
              <motion.tr
                key={p.id}
                initial={reduce ? false : { opacity: 0, x: -12 }}
                whileInView={{ opacity: 1, x: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.4, delay: Math.min(i * 0.06, 0.5) }}
              >
                <td className="ab-muted">{p.createdAt.replace('T', ' ').slice(0, 16)}</td>
                <td className="ab-mono">{shortAddr(p.from, 6)}</td>
                <td><span className="ab-amount">{p.amount} {p.asset}</span></td>
                <td>{svc ? <span className={'ab-badge ab-svc-' + svc}>{svc}</span> : <span className="ab-faint">—</span>}</td>
                <td><span className="ab-status-ok">Confirmed</span></td>
                <td><a href={EXPLORER_URLS.transaction(p.txHash)} target="_blank" rel="noopener noreferrer">{shortAddr(p.txHash, 8)} ↗</a></td>
              </motion.tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function SplitBar() {
  const reduce = useReducedMotion();
  const grow = (w: string, delay: number) => ({
    initial: reduce ? false : { width: 0 },
    whileInView: { width: w },
    viewport: { once: true },
    transition: { duration: 0.9, delay, ease: 'easeOut' as const },
  });
  return (
    <>
      <div className="ab-split" aria-label="70/30 split">
        <motion.div style={{ background: 'var(--ab-grad)' }} {...grow('70%', 0)} />
        <motion.div style={{ background: 'var(--ab-cyan)' }} {...grow('30%', 0.2)} />
      </div>
      <div className="ab-split-legend">
        <span><i style={{ background: 'var(--ab-orange)' }} />70% Company</span>
        <span><i style={{ background: 'var(--ab-cyan)' }} />30% Collaborator</span>
      </div>
    </>
  );
}

export default function Landing() {
  const [payments, setPayments] = useState<VendorPayment[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const reduce = useReducedMotion();

  useEffect(() => {
    let alive = true;
    fetchVendorPayments(8)
      .then(p => { if (alive) setPayments(p); })
      .catch(() => { if (alive) setLoadError(true); });
    return () => { alive = false; };
  }, []);

  const heroIn = (delay: number) => ({
    initial: reduce ? false : { opacity: 0, y: 24 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.7, delay, ease: [0.22, 1, 0.36, 1] as const },
  });

  return (
    <Layout>
      {/* HERO */}
      <section className="ab-hero">
        <div className="ab-container ab-center">
          <motion.h1 {...heroIn(0)}>
            <span className="ab-grad-text">x402:</span>
            <span className="line2">Automatic <span className="ab-pill">Agent-to-Agent</span> Payments</span>
          </motion.h1>
          <motion.p className="ab-lead" {...heroIn(0.15)}>AI agents pay service providers on Stellar, automatically.</motion.p>
          <motion.div className="ab-hero-actions" {...heroIn(0.3)}>
            <Link href="/agent-x402-demo" className="ab-btn ab-btn-primary"><Play size={16} /> Run the live demo</Link>
            <a href="#how-it-works" className="ab-btn ab-btn-ghost">How it works <ArrowRight size={16} /></a>
          </motion.div>
        </div>
        <motion.div
          className="ab-container"
          initial={reduce ? false : { opacity: 0, scale: 0.96, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.9, delay: 0.25, ease: [0.22, 1, 0.36, 1] }}
        >
          <img className="ab-hero-art" src="/x402-illustration.jpg" width={1430} height={606}
            alt="Two AI robots exchanging coins, with a payment confirmed screen on Stellar" />
        </motion.div>
      </section>

      {/* HOW IT WORKS */}
      <section className="ab-section ab-alt" id="how-it-works">
        <div className="ab-container">
          <Reveal className="ab-section-head ab-center"><h2>How it works</h2></Reveal>
          <Reveal><FlowStrip /></Reveal>
          <Stagger className="ab-grid ab-grid-4">
            {STEPS.map((s, i) => (
              <Item key={s.title}>
                <div className="ab-card ab-step">
                  <div className="ab-step-num">{i + 1}</div>
                  <s.icon size={20} className="ab-step-icon" />
                  <h3>{s.title}</h3>
                  <p>{s.text}</p>
                </div>
              </Item>
            ))}
          </Stagger>
        </div>
      </section>

      {/* PAYMENT FLOWS */}
      <section className="ab-section" id="payments">
        <div className="ab-container">
          <Reveal className="ab-section-head ab-center"><h2>Two payment flows</h2></Reveal>
          <Stagger className="ab-grid ab-grid-2">
            <Item>
              <div className="ab-card ab-flow-card">
                <span className="ab-badge ab-badge-brand"><Bot size={12} /> AI agent → provider</span>
                <h3>Agent payments · XLM</h3>
                <FlowLine coins={3} speed={3} />
                <div className="ab-kv">
                  <span className="k">Provider</span>
                  <span className="v"><a href={EXPLORER_URLS.account(VENDOR_PUBLIC)} target="_blank" rel="noopener noreferrer">{shortAddr(VENDOR_PUBLIC, 8)} <ExternalLink size={12} /></a></span>
                </div>
                <Link href="/agent-x402-demo" className="ab-btn ab-btn-ghost ab-btn-sm">Open live demo <ArrowRight size={14} /></Link>
              </div>
            </Item>
            <Item>
              <div className="ab-card ab-flow-card">
                <span className="ab-badge"><Users size={12} /> Client → company</span>
                <h3>Client invoices · USDC</h3>
                <div className="ab-badges">
                  <span className="ab-badge"><Wallet size={12} /> Freighter</span>
                  <ArrowRight size={14} />
                  <span className="ab-badge">USDC</span>
                  <ArrowRight size={14} />
                  <span className="ab-badge"><Split size={12} /> PaymentSplitter</span>
                </div>
                <SplitBar />
              </div>
            </Item>
          </Stagger>
        </div>
      </section>

      {/* LIVE ACTIVITY */}
      <section className="ab-section ab-alt" id="activity">
        <div className="ab-container">
          <Reveal className="ab-section-head ab-row">
            <h2>Live on-chain activity</h2>
            <a className="ab-btn ab-btn-ghost ab-btn-sm" href={EXPLORER_URLS.account(VENDOR_PUBLIC)} target="_blank" rel="noopener noreferrer">
              Stellar Expert <ExternalLink size={13} />
            </a>
          </Reveal>
          {payments && payments.length > 0 && (
            <Reveal className="ab-stats">
              <div className="ab-stat"><div className="n"><CountUp to={payments.length} /></div><div className="l">Latest payments</div></div>
              <div className="ab-stat"><div className="n"><CountUp to={payments.reduce((a, p) => a + parseFloat(p.amount), 0)} decimals={2} suffix=" XLM" /></div><div className="l">Total paid</div></div>
              <div className="ab-stat"><div className="n"><CountUp to={new Set(payments.map(p => p.from)).size} /></div><div className="l">Paying agents</div></div>
            </Reveal>
          )}
          <Reveal className="ab-card ab-table-card">
            {loadError && <div className="ab-alert ab-alert-warn">Could not load payments from Horizon. <a href={EXPLORER_URLS.account(VENDOR_PUBLIC)} target="_blank" rel="noopener noreferrer">Open Stellar Expert</a></div>}
            {!loadError && payments === null && <p className="ab-muted">Loading from Stellar testnet…</p>}
            {payments && payments.length === 0 && <p className="ab-muted">No payments yet.</p>}
            {payments && payments.length > 0 && <PaymentsTable payments={payments} />}
          </Reveal>
        </div>
      </section>

      {/* CONTRACTS */}
      <section className="ab-section" id="contracts">
        <div className="ab-container">
          <Reveal className="ab-section-head ab-center"><h2>Soroban contracts</h2></Reveal>
          <Stagger className="ab-grid ab-grid-3">
            {CONTRACTS.map(c => (
              <Item key={c.name}>
                <div className="ab-card ab-contract">
                  <span className="ab-chip ab-chip-orange"><c.icon size={22} /></span>
                  <h3>{c.name}</h3>
                  <p className="ab-muted ab-small">{c.text}</p>
                  <a href={EXPLORER_URLS.contract(c.id)} target="_blank" rel="noopener noreferrer">
                    <code>{shortAddr(c.id, 8)}</code> <ExternalLink size={12} />
                  </a>
                </div>
              </Item>
            ))}
          </Stagger>
        </div>
      </section>

      {/* CTA */}
      <section className="ab-section ab-alt">
        <div className="ab-container">
          <Reveal>
            <div className="ab-cta">
              <h2>See an agent <span className="ab-pill">pay</span> in real time</h2>
              <Link href="/agent-x402-demo" className="ab-btn ab-btn-primary"><Play size={16} /> Run the live demo</Link>
            </div>
          </Reveal>
        </div>
      </section>
    </Layout>
  );
}
