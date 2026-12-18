import {
  Bot, Building2, Check, Clock, Coins, ExternalLink, Globe, Landmark, ShieldCheck, Sparkles, Split, Zap,
} from 'lucide-react';
import { CONTRACT_IDS, EXPLORER_URLS } from '../config/contracts';
import { VENDOR_PUBLIC } from '../lib/agentPayments';
import { Item, Reveal, Stagger } from './brand/MotionBits';

interface ComparePoint {
  label: string;
  text: string;
}

const COLUMNS: Array<{
  key: 'banks' | 'crypto' | 'stellar';
  title: string;
  kicker: string;
  icon: typeof Landmark;
  points: ComparePoint[];
}> = [
  {
    key: 'banks',
    title: 'Banks',
    kicker: 'Traditional rails',
    icon: Landmark,
    points: [
      { label: 'Settlement', text: '3–5 business days for international wires' },
      { label: 'Cost', text: '2–8% in fees and FX spread' },
      { label: 'Access', text: 'No programmatic access; a human must approve transfers' },
      { label: 'Accounts', text: 'AI agents cannot open or hold bank accounts' },
      { label: 'Cross-border', text: 'Correspondent banks, manual compliance and FX conversion' },
    ],
  },
  {
    key: 'crypto',
    title: 'Crypto (generic)',
    kicker: 'Chain-agnostic',
    icon: Globe,
    points: [
      { label: 'Settlement', text: 'Minutes to hours — varies by network and confirmation rules' },
      { label: 'Cost', text: 'Gas and network fees can spike; bridging adds cost' },
      { label: 'Access', text: 'Wallets are programmable, but APIs and standards vary by chain' },
      { label: 'Accounts', text: 'Agents can hold keys, but custody and cross-chain UX add complexity' },
      { label: 'Stablecoins', text: 'USDC is issued per chain; using it elsewhere often requires bridges or wrapped assets' },
    ],
  },
  {
    key: 'stellar',
    title: 'Stellar',
    kicker: 'Built for payments & agents',
    icon: Sparkles,
    points: [
      { label: 'Settlement', text: '~5 seconds to final settlement' },
      { label: 'Cost', text: 'Near-zero fees: ~$0.0001 per transaction (100 stroops base fee)' },
      { label: 'Access', text: 'Horizon REST API + signed transactions — no human approval in the loop' },
      { label: 'AI agents', text: 'Agents can hold wallets, send payments and verify them autonomously' },
      { label: 'Stablecoins', text: 'Native USDC from Circle via trustline — no wrapping' },
      { label: 'Escrow', text: 'Programmable escrow and atomic splits with Soroban smart contracts' },
      { label: 'Off-ramps', text: 'Global SEP-24 off-ramps via Pollar in 30+ countries' },
    ],
  },
];

const AGENT_REASONS = [
  {
    icon: Bot,
    title: 'Agents need accounts they can own',
    text: 'An AI agent can generate a Stellar keypair and hold a wallet entirely in software. Banks require legal identity, KYC and human sign-off, so an agent cannot be a bank customer.',
  },
  {
    icon: Clock,
    title: 'Machine-speed settlement',
    text: 'Stellar closes ledgers about every 5 seconds with immediate finality. An agent can pay and verify inside a single API request instead of waiting 3–5 business days for a wire.',
  },
  {
    icon: ShieldCheck,
    title: 'Verifiable by code, not by a human',
    text: 'Every payment carries a transaction hash and a signed memo, and Horizon returns the confirmed result. Agents verify payments themselves — no human approving or chasing a transfer.',
  },
  {
    icon: Split,
    title: 'Programmable money meets local cash-out',
    text: 'Soroban escrow and splits enforce payout rules in code (like our 70/30 PaymentSplitter), native USDC keeps prices stable, and Pollar SEP-24 ramps let human collaborators cash out locally in 30+ countries.',
  },
];

export default function WhyStellar() {
  const accountUrl = EXPLORER_URLS.account(VENDOR_PUBLIC);
  const splitterUrl = EXPLORER_URLS.contract(CONTRACT_IDS.PAYMENT_SPLITTER);

  return (
    <section className="ab-section ab-alt" id="why-stellar">
      <div className="ab-container">
        <Reveal className="ab-section-head ab-center">
          <h2>Why Stellar for AI agents?</h2>
          <p className="ab-lead ab-mx-auto">
            Agents need money that moves at software speed, settles in stable value and can be
            verified without a human. Here is how the rails compare.
          </p>
        </Reveal>

        <Stagger className="ab-grid ab-grid-3 ab-compare-grid">
          {COLUMNS.map(col => {
            const Icon = col.icon;
            const featured = col.key === 'stellar';
            return (
              <Item key={col.key}>
                <div className={'ab-card ab-compare-card' + (featured ? ' ab-compare-featured' : '')}>
                  <div className="ab-compare-head">
                    <span className={'ab-chip ab-chip-sm ' + (featured ? 'ab-chip-orange' : 'ab-chip-muted')}>
                      <Icon size={20} aria-hidden="true" />
                    </span>
                    <div>
                      <h3>{col.title}</h3>
                      <p className="ab-compare-kicker">{col.kicker}</p>
                    </div>
                  </div>
                  <ul className="ab-compare-list">
                    {col.points.map(point => (
                      <li key={point.label}>
                        <span className="ab-compare-label">
                          {featured && <Check size={12} aria-hidden="true" />}
                          {point.label}
                        </span>
                        <span className="ab-compare-text">{point.text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </Item>
            );
          })}
        </Stagger>

        <Reveal className="ab-card ab-agent-need">
          <div className="ab-agent-need-head">
            <span className="ab-eyebrow"><Zap size={13} aria-hidden="true" /> Why AI agents specifically need this</span>
            <h3>Software needs a bank account it can actually use</h3>
            <p className="ab-muted">
              AI agents are becoming buyers of APIs, data and creative work, but they cannot walk into
              a bank. Stellar gives them a wallet, instant final settlement, native stablecoins and
              programmable payout logic — with verifiable transactions on a public ledger.
            </p>
          </div>
          <div className="ab-agent-reasons">
            {AGENT_REASONS.map(reason => {
              const Icon = reason.icon;
              return (
                <div key={reason.title} className="ab-agent-reason">
                  <span className="ab-agent-reason-icon"><Icon size={18} aria-hidden="true" /></span>
                  <div>
                    <h4>{reason.title}</h4>
                    <p className="ab-muted">{reason.text}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </Reveal>

        <Reveal className="ab-why-verify">
          <div className="ab-why-verify-links">
            <a className="ab-btn ab-btn-cyan ab-btn-sm" href={accountUrl} target="_blank" rel="noopener noreferrer">
              <Coins size={14} aria-hidden="true" /> See real transactions on Stellar Expert <ExternalLink size={12} aria-hidden="true" />
            </a>
            <a className="ab-btn ab-btn-ghost ab-btn-sm" href={splitterUrl} target="_blank" rel="noopener noreferrer">
              <Building2 size={14} aria-hidden="true" /> PaymentSplitter contract <ExternalLink size={12} aria-hidden="true" />
            </a>
          </div>
          <p className="ab-muted ab-small">
            This demo runs on Stellar testnet; bank, generic crypto and Stellar mainnet figures above
            refer to each network&apos;s public parameters. Verify live x402 activity on the vendor account
            and deployed Soroban contracts on Stellar Expert. Client USDC invoice flows are pending a
            hardened PaymentSplitter redeploy.
          </p>
        </Reveal>
      </div>
    </section>
  );
}
