import {
  ArrowRight, Bot, Boxes, Briefcase, CircleDollarSign, ExternalLink, Globe, RefreshCw,
  ShieldCheck, Smartphone, Terminal, Wallet, Zap,
} from 'lucide-react';
import {
  CONTRACT_IDS, EXPLORER_URLS, USDC_ASSET,
} from '../config/contracts';
import { EXPLORER_BASE, HORIZON_URL, networkLabel } from '../config/network';
import { VENDOR_PUBLIC } from '../lib/agentPayments';
import { GITHUB_URL, shortAddr } from './brand/Layout';
import { Item, Reveal, Stagger } from './brand/MotionBits';
import type { OnchainMetricsState } from './OnchainMetrics';

interface Persona {
  key: string;
  icon: typeof Briefcase;
  tag: string;
  region: string;
  status: 'live' | 'planned';
  statusLabel: string;
  title: string;
  highlight: string;
  steps: string[];
  body: string;
}

const PERSONAS: Persona[] = [
  {
    key: 'agency',
    icon: Briefcase,
    tag: 'Freelance agency',
    region: 'Argentina → Spain',
    status: 'planned',
    statusLabel: 'Planned · USDC invoices pending redeploy',
    title: 'A Buenos Aires design agency bills a client in Madrid',
    highlight: '299 USDC',
    steps: [
      'Client in Spain will pay 299 USDC from Freighter once the hardened PaymentSplitter is deployed.',
      'PaymentSplitter will route 209.30 USDC to the agency and 89.70 USDC to the designer.',
      'Target: ~5 second settlement — no Spanish bank account, no international wire.',
    ],
    body: 'Planned 70/30 on-chain split: 209.30 USDC (70%) for the agency, 89.70 USDC (30%) for the designer, in one atomic settlement. Not available on testnet yet.',
  },
  {
    key: 'x402',
    icon: Bot,
    tag: 'Autonomous AI agent',
    region: 'x402 · machine-to-machine',
    status: 'live',
    statusLabel: 'Live · XLM demo on testnet',
    title: 'An AI pipeline buys a marketing brief mid-task',
    highlight: '0.05 XLM',
    steps: [
      'Pipeline calls GET /api/x402/marketing-brief.',
      'Receives HTTP 402 Payment Required with the price and memo requirements.',
      'Pays 0.05 XLM on Stellar and gets the brief back in the same request.',
    ],
    body: 'Zero human involvement. The live browser demo runs this x402 pattern in XLM with an autonomous temporary wallet funded by Friendbot and no browser wallet extension.',
  },
  {
    key: 'pollar',
    icon: Smartphone,
    tag: 'LatAm / Africa freelancer',
    region: 'Nigeria collaborator',
    status: 'planned',
    statusLabel: 'Planned · payout flow pending',
    title: 'A Nigerian collaborator takes their 30% share locally',
    highlight: '30% split',
    steps: [
      'Invoice will settle in USDC on Stellar once the hardened splitter is live.',
      'PaymentSplitter will send the collaborator 30% directly in USDC.',
      'Pollar SEP-24 off-ramp will cash out to Mobile Money NGN — no bank account needed.',
    ],
    body: 'Planned: global work paid in stablecoins, local cash-out via Pollar SEP-24 in 30+ countries for collaborators without a bank account.',
  },
];

const INTEGRATIONS = [
  {
    icon: Boxes,
    title: 'Soroban smart contracts',
    text: '3 contracts on Stellar testnet: PaymentSplitter, ProposalRegistry and AgentRegistry. These are last-deployed IDs; the hardened PaymentSplitter ABI is pending redeploy.',
    href: EXPLORER_URLS.contract(CONTRACT_IDS.PAYMENT_SPLITTER),
    linkLabel: 'PaymentSplitter on Stellar Expert',
  },
  {
    icon: CircleDollarSign,
    title: 'Native USDC via Circle trustline',
    text: 'USDC issued by Circle on Stellar through a trustline — no wrapped token or bridge. Client USDC invoice payments are pending the hardened PaymentSplitter redeploy.',
    href: `${EXPLORER_BASE}/asset/USDC-${USDC_ASSET.issuer}`,
    linkLabel: 'USDC asset on Stellar Expert',
  },
  {
    icon: Globe,
    title: 'SEP-24 off-ramps via Pollar',
    text: 'Planned for collaborators: cash out USDC to Mobile Money, PIX, SPEI, PSE, ACH or bank accounts in 30+ countries.',
    href: 'https://www.pollar.xyz/',
    linkLabel: 'pollar.xyz',
  },
  {
    icon: Terminal,
    title: 'Horizon REST API',
    text: `Live metrics and payment history on this page are fetched from ${networkLabel} Horizon at load time.`,
    href: HORIZON_URL,
    linkLabel: `${networkLabel} Horizon API`,
  },
  {
    icon: Zap,
    title: 'x402 payment protocol',
    text: 'Agents receive HTTP 402 Payment Required, pay XLM on Stellar, and get the service response in the same request.',
    href: 'https://www.x402.org/',
    linkLabel: 'x402.org',
  },
  {
    icon: Wallet,
    title: 'Freighter wallet SDK',
    text: 'Freighter is required for client USDC invoice payments once live — not for the XLM agent demo, which uses a temporary in-browser wallet.',
    href: 'https://www.freighter.app/',
    linkLabel: 'freighter.app',
  },
];

const integerFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const usdcFormat = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const xlmFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });

export default function ProductMarketFit({ metrics }: { metrics: OnchainMetricsState }) {
  const accountUrl = EXPLORER_URLS.account(VENDOR_PUBLIC);
  const accountLabel = shortAddr(VENDOR_PUBLIC, 6);
  const data = metrics.status === 'ready' ? metrics.data : null;
  const paymentCount = data ? integerFormat.format(data.confirmedPayments) : '—';

  return (
    <>
      <section className="ab-section" id="who-is-this-for">
        <div className="ab-container">
          <Reveal className="ab-section-head ab-center">
            <h2>Who is this for?</h2>
            <p className="ab-lead ab-mx-auto">
              Cross-border teams, autonomous agents and global freelancers can settle in stablecoins on
              Stellar — with on-chain splits and local cash-out.
            </p>
            <p className="ab-alert ab-alert-warn ab-small" style={{ maxWidth: 780, margin: '16px auto 0', justifyContent: 'center', textAlign: 'center' }}>
              <span>
                <strong>Live today:</strong> the XLM agent payment demo on Stellar testnet.{' '}
                <strong>Not yet live:</strong> client USDC invoice payments — <code>/api/stellar-pay</code>{' '}
                returns <code>503 split_unavailable</code> until the hardened PaymentSplitter
                (<code>record_received_and_split</code>) is redeployed.
              </span>
            </p>
          </Reveal>

          <Stagger className="ab-grid ab-grid-3">
            {PERSONAS.map(persona => {
              const Icon = persona.icon;
              return (
                <Item key={persona.key}>
                  <article className="ab-card ab-persona">
                    <div className="ab-persona-top">
                      <span className="ab-chip ab-chip-sm ab-chip-orange">
                        <Icon size={19} aria-hidden="true" />
                      </span>
                      <span className="ab-badge">{persona.tag}</span>
                    </div>
                    <span className={'ab-badge ' + (persona.status === 'live' ? 'ab-badge-ok' : 'ab-badge-warn')}>
                      {persona.statusLabel}
                    </span>
                    <p className="ab-persona-region">{persona.region}</p>
                    <h3>{persona.title}</h3>
                    <div className="ab-persona-highlight">{persona.highlight}</div>
                    <ol className="ab-persona-steps">
                      {persona.steps.map(step => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                    <p className="ab-muted ab-small">{persona.body}</p>
                  </article>
                </Item>
              );
            })}
          </Stagger>

          <div className="ab-pmf-proof-grid">
            <Reveal className="ab-card ab-proof-card">
              <div className="ab-metrics-head">
                <span className="ab-metrics-title">
                  <span
                    className={'ab-live-dot' + (metrics.status === 'error' ? ' err' : '')}
                    aria-hidden="true"
                  />
                  Live on-chain activity · {networkLabel}
                </span>
                {metrics.status === 'loading' && (
                  <span className="ab-metrics-status" role="status">Loading from Horizon…</span>
                )}
                {metrics.status === 'error' && (
                  <span className="ab-metrics-status ab-metrics-error" role="alert">
                    Horizon unavailable
                    <button type="button" className="ab-metrics-retry" onClick={metrics.retry}>
                      <RefreshCw size={11} aria-hidden="true" /> Retry
                    </button>
                  </span>
                )}
              </div>
              <div className="ab-social-count" aria-label="Confirmed incoming testnet payments">{paymentCount}</div>
              <p className="ab-social-label">confirmed incoming testnet payments</p>
              {data && (
                <p className="ab-muted ab-small">
                  Incoming payments to vendor account <code>{accountLabel}</code>:{' '}
                  {integerFormat.format(data.confirmedPayments)} confirmed payment
                  {data.confirmedPayments === 1 ? '' : 's'} across{' '}
                  {integerFormat.format(data.confirmedTransactions)} transaction hash
                  {data.confirmedTransactions === 1 ? '' : 'es'} from{' '}
                  {integerFormat.format(data.uniquePayingWallets)} unique paying wallet
                  {data.uniquePayingWallets === 1 ? '' : 's'} (includes temporary demo wallets) ·{' '}
                  {usdcFormat.format(data.usdcProcessed)} USDC and{' '}
                  {xlmFormat.format(data.xlmVolume)} XLM received.
                  {data.truncated && ' Latest Horizon operations scanned.'}
                </p>
              )}
              {metrics.status === 'loading' && (
                <p className="ab-muted ab-small">Fetching live payment counts from Stellar Horizon…</p>
              )}
              {metrics.status === 'error' && (
                <p className="ab-muted ab-small">
                  Could not load Horizon right now — no fallback numbers are shown. Verify the account
                  directly on Stellar Expert.
                </p>
              )}
              <a className="ab-text-link" href={accountUrl} target="_blank" rel="noopener noreferrer">
                View real transactions on Stellar Expert <ExternalLink size={12} aria-hidden="true" />
              </a>
            </Reveal>

            <Reveal className="ab-card ab-proof-card ab-early-card" delay={0.1}>
              <span className="ab-badge ab-badge-warn">
                <ShieldCheck size={12} aria-hidden="true" /> Early adopters · transparent
              </span>
              <h3>Built with early users — no public testimonials yet</h3>
              <p className="ab-muted">
                We do not publish invented quotes or logos. AI BORA is in active testnet development
                and is being evaluated with early collaborators: freelance agencies, AI-agent
                builders and LatAm/Africa freelancers. Real, attributed stories will go here when
                they are ready — until then, the live on-chain activity and open-source contracts
                are the proof.
              </p>
              <div className="ab-early-actions">
                <a className="ab-btn ab-btn-ghost ab-btn-sm" href="#activity">
                  See live activity <ArrowRight size={13} aria-hidden="true" />
                </a>
                <a className="ab-text-link" href={GITHUB_URL} target="_blank" rel="noopener noreferrer">
                  Review the code <ExternalLink size={12} aria-hidden="true" />
                </a>
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      <section className="ab-section ab-built-section" id="built-on-stellar">
        <div className="ab-container">
          <Reveal className="ab-section-head ab-center">
            <h2>Built on Stellar</h2>
            <p className="ab-lead ab-mx-auto">
              Real integrations behind AI BORA — each one linked to its on-chain or public source.
            </p>
          </Reveal>
          <Stagger className="ab-grid ab-grid-3">
            {INTEGRATIONS.map(item => {
              const Icon = item.icon;
              return (
                <Item key={item.title}>
                  <article className="ab-card ab-integration">
                    <span className="ab-chip ab-chip-sm ab-chip-cyan">
                      <Icon size={19} aria-hidden="true" />
                    </span>
                    <h3>{item.title}</h3>
                    <p className="ab-muted ab-small">{item.text}</p>
                    <a
                      className="ab-text-link"
                      href={item.href}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {item.linkLabel} <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  </article>
                </Item>
              );
            })}
          </Stagger>
        </div>
      </section>
    </>
  );
}
