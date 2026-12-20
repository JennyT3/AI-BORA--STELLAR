import { Link } from 'wouter';
import {
  ArrowRight, Bot, Store, Wallet, Split, ExternalLink, Play, Send, CheckCircle2, Users, ScrollText, Boxes,
} from 'lucide-react';
import { Layout, shortAddr } from '../components/brand/Layout';
import { Reveal, Stagger, Item, FlowLine, motion, useReducedMotion } from '../components/brand/MotionBits';
import { PaymentsTable, PaymentsTableSkeleton } from '../components/PaymentsTable';
import { ActivityOnchainMetrics, HeroOnchainMetrics, useOnchainMetrics } from '../components/OnchainMetrics';
import { CONTRACT_IDS, EXPLORER_URLS } from '../config/contracts';
import { VENDOR_PUBLIC } from '../lib/agentPayments';
import { usePageTitle } from '../hooks/usePageTitle';

const integerFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

const STEPS = [
  { icon: Store, title: 'Client selects a service', text: 'The client reviews a proposal and selects a service from the catalog, priced in USDC.' },
  { icon: Send, title: 'Pay in USDC', text: 'One click with Freighter wallet. The USDC payment goes directly to the PaymentSplitter contract on Stellar.' },
  { icon: Split, title: '70/30 split on-chain', text: '70% goes instantly to the collaborator\'s wallet. 30% to the company. No manual transfers.' },
  { icon: CheckCircle2, title: 'Verified on Stellar', text: 'Every payment has an on-chain transaction hash. No trust required.' },
];

const CONTRACTS = [
  { name: 'PaymentSplitter', id: CONTRACT_IDS.PAYMENT_SPLITTER, icon: Split, text: '70% collaborator · 30% company' },
  { name: 'ProposalRegistry', id: CONTRACT_IDS.PROPOSAL_REGISTRY, icon: ScrollText, text: 'Anchors proposal PDF hashes' },
  { name: 'AgentRegistry', id: CONTRACT_IDS.AGENT_REGISTRY, icon: Boxes, text: 'On-chain AI agent registry' },
];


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
        <span><i style={{ background: 'var(--ab-orange)' }} />70% Collaborator</span>
        <span><i style={{ background: 'var(--ab-cyan)' }} />30% Company</span>
      </div>
    </>
  );
}

export default function Landing() {
  const reduce = useReducedMotion();
  const metrics = useOnchainMetrics();

  usePageTitle(
    'AI BORA · x402 Agent Payments on Stellar',
    'AI agents pay service providers in XLM via x402 on Stellar testnet.',
  );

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
          <motion.div {...heroIn(0.4)}>
            <HeroOnchainMetrics state={metrics} />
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
                <div className="ab-badges">
                  <span className="ab-badge ab-badge-brand"><Bot size={12} /> AI agent → provider</span>
                  <span className="ab-badge ab-badge-ok">Live on testnet</span>
                </div>
                <h3>Agent payments · XLM</h3>
                <FlowLine coins={3} speed={3} />
                <div className="ab-kv">
                  <span className="k">Provider</span>
                  <span className="v"><a href={EXPLORER_URLS.account(VENDOR_PUBLIC)} target="_blank" rel="noopener noreferrer">{shortAddr(VENDOR_PUBLIC, 8)} <ExternalLink size={12} /></a></span>
                </div>
                <p className="ab-muted ab-small">
                  No wallet extension needed — the demo creates a temporary in-browser testnet wallet funded by Friendbot and pays real testnet XLM via x402.
                </p>
              </div>
            </Item>
            <Item>
              <div className="ab-card ab-flow-card">
                <div className="ab-badges">
                  <span className="ab-badge"><Users size={12} /> Client → company</span>
                  <span className="ab-badge ab-badge-warn">Coming soon</span>
                </div>
                <h3>Client invoices · USDC</h3>
                <div className="ab-badges">
                  <span className="ab-badge"><Wallet size={12} /> Freighter</span>
                  <ArrowRight size={14} />
                  <span className="ab-badge">USDC</span>
                  <ArrowRight size={14} />
                  <span className="ab-badge"><Split size={12} /> PaymentSplitter</span>
                </div>
                <SplitBar />
                <p className="ab-muted ab-small">
                  Requires Freighter wallet. PaymentSplitter redeploy pending.
                </p>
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
          <Reveal>
            <ActivityOnchainMetrics state={metrics} />
          </Reveal>
          <Reveal className="ab-card ab-table-card">
            {metrics.status === 'loading' && <PaymentsTableSkeleton rows={5} />}
            {metrics.status === 'error' && (
              <p className="ab-muted">Payment history is unavailable while Horizon cannot be reached.</p>
            )}
            {metrics.status === 'ready' && metrics.data && metrics.data.recentPayments.length === 0 && (
              <p className="ab-muted">No confirmed incoming payments yet.</p>
            )}
            {metrics.status === 'ready' && metrics.data && metrics.data.recentPayments.length > 0 && (
              <>
                <p className="ab-muted ab-small">
                  {metrics.data.confirmedPayments > metrics.data.recentPayments.length
                    ? `Latest ${integerFormat.format(metrics.data.recentPayments.length)} shown of ${integerFormat.format(metrics.data.confirmedPayments)} confirmed incoming payments`
                    : `Showing all ${integerFormat.format(metrics.data.confirmedPayments)} confirmed incoming payment${metrics.data.confirmedPayments === 1 ? '' : 's'}`}
                  {metrics.data.truncated
                    ? ` (latest ${integerFormat.format(metrics.data.scannedOperations)} Horizon operations scanned).`
                    : '.'}
                </p>
                <PaymentsTable payments={metrics.data.recentPayments} />
              </>
            )}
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
              <h2>Try it now — <span className="ab-pill">live on testnet</span></h2>
              <Link href="/agent-x402-demo" className="ab-btn ab-btn-primary"><Play size={16} /> Run the demo</Link>
            </div>
          </Reveal>
        </div>
      </section>
    </Layout>
  );
}
