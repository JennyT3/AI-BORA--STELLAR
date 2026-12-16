import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Bot, Zap, CheckCircle, ArrowRight, ExternalLink, Terminal, AlertCircle, Wallet } from 'lucide-react';
import { Link } from 'wouter';
import {
  Keypair,
  TransactionBuilder,
  Operation,
  Asset,
  Memo,
  Networks,
  Horizon,
} from '@stellar/stellar-sdk';

const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const FRIENDBOT_URL = 'https://friendbot.stellar.org';
const VENDOR_PUBLIC = 'GDQX74MG4TVG7BBZCLDCOEOQX2PADCTRUIDAWG5KLIQ64LYURC5XC7CN';
const API_BASE = import.meta.env.VITE_API_URL || '';

const SERVICE_OPTIONS = [
  { id: 'marketing-plan', label: 'Marketing Plan', price: '0.05 XLM' },
  { id: 'sales-script', label: 'Sales Script', price: '0.03 XLM' },
  { id: 'contract-draft', label: 'Contract Draft', price: '0.10 XLM' },
];

type Step = 'idle' | 'generating' | 'funding' | 'invoicing' | 'paying' | 'verifying' | 'done' | 'error';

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

interface AgentWallet {
  publicKey: string;
  balance?: string;
}

export default function AgentX402Demo() {
  const [step, setStep] = useState<Step>('idle');
  const [selectedService, setSelectedService] = useState('marketing-plan');
  const [agentWallet, setAgentWallet] = useState<AgentWallet | null>(null);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [deliverable, setDeliverable] = useState<Deliverable | null>(null);
  const [error, setError] = useState('');
  const [log, setLog] = useState<string[]>([]);

  function addLog(msg: string) {
    setLog(prev => [...prev, `[${new Date().toISOString().slice(11, 23)}] ${msg}`]);
  }

  async function runFullDemo() {
    setStep('generating');
    setLog([]);
    setError('');
    setInvoice(null);
    setTxHash(null);
    setDeliverable(null);
    setAgentWallet(null);

    try {
      // ── Step 1: Generate real ephemeral AI agent keypair ──────────────────
      const keypair = Keypair.random();
      addLog(`Agent wallet generated`);
      addLog(`  Public: ${keypair.publicKey()}`);
      setAgentWallet({ publicKey: keypair.publicKey() });

      // ── Step 2: Fund via Friendbot (testnet) ──────────────────────────────
      setStep('funding');
      addLog(`\nFunding via Friendbot (Stellar testnet)...`);
      const fbRes = await fetch(`${FRIENDBOT_URL}/?addr=${keypair.publicKey()}`);
      if (!fbRes.ok) {
        const fbData = await fbRes.json().catch(() => ({}));
        if (fbData?.detail?.includes('createAccountAlreadyExist') || fbData?.status === 400) {
          addLog(`  Account already funded (re-using)`);
        } else {
          throw new Error(`Friendbot failed: ${JSON.stringify(fbData)}`);
        }
      } else {
        const fbTx = await fbRes.json();
        addLog(`  Funded ✓ TX: ${fbTx.hash?.slice(0, 20)}...`);
      }

      const horizon = new Horizon.Server(HORIZON_URL);
      const account = await horizon.loadAccount(keypair.publicKey());
      const xlmBalance = (account.balances as any[]).find(b => b.asset_type === 'native')?.balance || '?';
      addLog(`  Balance: ${xlmBalance} XLM`);
      setAgentWallet({ publicKey: keypair.publicKey(), balance: xlmBalance });

      // ── Step 3: Request service → receive HTTP 402 ────────────────────────
      setStep('invoicing');
      addLog(`\nGET ${API_BASE}/api/agent-service?service=${selectedService}`);
      const res402 = await fetch(`${API_BASE}/api/agent-service?service=${selectedService}`);

      if (res402.status !== 402) {
        throw new Error(`Expected HTTP 402, got ${res402.status}`);
      }

      const inv: Invoice = await res402.json();
      setInvoice(inv);
      addLog(`← 402 Payment Required`);
      addLog(`  service: ${inv.service.name}`);
      addLog(`  amount:  ${inv.payment.amount} ${inv.payment.asset}`);
      addLog(`  to:      ${inv.payment.destination.slice(0, 12)}...`);
      addLog(`  memo:    ${inv.payment.memo}`);

      await new Promise(r => setTimeout(r, 600));

      // ── Step 4: Build + sign + submit real Stellar transaction ────────────
      setStep('paying');
      addLog(`\nBuilding Stellar transaction...`);

      const tx = new TransactionBuilder(account, {
        fee: '100',
        networkPassphrase: Networks.TESTNET,
      })
        .addOperation(
          Operation.payment({
            destination: inv.payment.destination,
            asset: Asset.native(),
            amount: inv.payment.amount.toFixed(7),
          })
        )
        .addMemo(Memo.text(inv.payment.memo))
        .setTimeout(30)
        .build();

      tx.sign(keypair);
      addLog(`Transaction signed by agent wallet`);

      const submitResult = await horizon.submitTransaction(tx);
      const hash = submitResult.hash;
      setTxHash(hash);
      addLog(`← Submitted to Stellar testnet`);
      addLog(`  TX: ${hash}`);
      addLog(`  Explorer: https://stellar.expert/explorer/testnet/tx/${hash}`);

      await new Promise(r => setTimeout(r, 1000));

      // ── Step 5: POST proof → receive deliverable ──────────────────────────
      setStep('verifying');
      addLog(`\nPOST /api/agent-service (payment proof)`);
      addLog(`  txHash: ${hash}`);
      addLog(`  payer:  ${keypair.publicKey().slice(0, 12)}...`);

      const res200 = await fetch(`${API_BASE}/api/agent-service`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: inv.sessionId,
          txHash: hash,
          payer: keypair.publicKey(),
        }),
      });

      const result = await res200.json();

      if (res200.ok && result.paid) {
        setDeliverable(result);
        setStep('done');
        addLog(`\n← 200 OK — deliverable unlocked`);
        addLog(`  title: ${result.title}`);
      } else {
        addLog(`\n← ${res200.status}: ${result.error || result.message}`);
        addLog(`  Horizon may need a few seconds to confirm. TX is on-chain:`);
        addLog(`  https://stellar.expert/explorer/testnet/tx/${hash}`);
        setDeliverable({
          title: inv.service.name,
          txHash: hash,
          explorerUrl: `https://stellar.expert/explorer/testnet/tx/${hash}`,
          summary: result.message || 'Payment submitted on-chain. Verification pending — check the TX on stellar.expert.',
        });
        setStep('done');
      }
    } catch (e: any) {
      setError(e.message || 'Error');
      setStep('error');
      addLog(`\nERROR: ${e.message}`);
    }
  }

  function reset() {
    setStep('idle');
    setLog([]);
    setInvoice(null);
    setTxHash(null);
    setDeliverable(null);
    setError('');
    setAgentWallet(null);
  }

  const stepLabels: Record<Step, string> = {
    idle: '',
    generating: 'Generating agent wallet',
    funding: 'Funding via Friendbot',
    invoicing: 'Requesting service (402)',
    paying: 'Signing & submitting TX',
    verifying: 'Verifying on-chain',
    done: 'Done',
    error: 'Error',
  };

  const isRunning = !['idle', 'done', 'error'].includes(step);

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#0a0a0a', fontFamily: 'Montserrat, sans-serif' }}>
      <div style={{ maxWidth: 920, margin: '0 auto', padding: '48px 24px' }}>

        <Link href="/">
          <span style={{ color: 'rgba(255,255,255,0.4)', fontSize: 13, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, marginBottom: 36 }}>
            ← Home
          </span>
        </Link>

        {/* Header */}
        <div style={{ marginBottom: 40 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
            <Bot size={26} color="#F25C05" />
            <h1 style={{ color: '#fff', fontSize: 'clamp(22px, 4vw, 32px)', fontWeight: 900, margin: 0 }}>
              x402 Agent Demo — <span style={{ color: '#F25C05' }}>100% On-Chain</span>
            </h1>
          </div>
          <p style={{ color: 'rgba(255,255,255,0.5)', fontSize: 13, maxWidth: 620 }}>
            A fresh Stellar keypair is generated in your browser, funded on testnet, pays a real XLM transaction, and receives a service deliverable — all verifiable on stellar.expert.
          </p>

          {/* Architecture badge */}
          <div style={{ marginTop: 16, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {[
              { label: 'Vendor', value: VENDOR_PUBLIC.slice(0, 8) + '...' + VENDOR_PUBLIC.slice(-4), color: '#22c55e', href: `https://stellar.expert/explorer/testnet/account/${VENDOR_PUBLIC}` },
              { label: 'Network', value: 'Stellar Testnet', color: '#8b5cf6', href: 'https://stellar.expert/explorer/testnet' },
              { label: 'Protocol', value: 'HTTP 402 / x402', color: '#F25C05', href: null },
            ].map(b => (
              <a key={b.label}
                href={b.href || '#'}
                target={b.href ? '_blank' : undefined}
                rel="noopener noreferrer"
                style={{ textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 6, padding: '5px 12px', borderRadius: 20, border: `1px solid ${b.color}33`, backgroundColor: `${b.color}0d` }}
              >
                <span style={{ fontSize: 10, color: 'rgba(255,255,255,0.4)' }}>{b.label}</span>
                <span style={{ fontSize: 11, color: b.color, fontWeight: 700, fontFamily: 'monospace' }}>{b.value}</span>
                {b.href && <ExternalLink size={9} color={b.color} />}
              </a>
            ))}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.4fr)', gap: 24 }}>

          {/* Left panel */}
          <div>
            {/* Service picker */}
            <div style={{ marginBottom: 20 }}>
              <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 10 }}>
                Service
              </div>
              {SERVICE_OPTIONS.map(opt => (
                <div key={opt.id}
                  onClick={() => !isRunning && setSelectedService(opt.id)}
                  style={{
                    padding: '10px 14px', borderRadius: 10, marginBottom: 6, cursor: isRunning ? 'default' : 'pointer',
                    border: `1px solid ${selectedService === opt.id ? '#F25C05' : 'rgba(255,255,255,0.07)'}`,
                    backgroundColor: selectedService === opt.id ? 'rgba(242,92,5,0.07)' : 'rgba(255,255,255,0.02)',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between'
                  }}
                >
                  <span style={{ fontSize: 13, color: '#fff', fontWeight: 600 }}>{opt.label}</span>
                  <span style={{ fontSize: 11, color: '#F25C05', fontWeight: 700, fontFamily: 'monospace' }}>{opt.price}</span>
                </div>
              ))}
            </div>

            {/* Flow steps */}
            <div style={{ marginBottom: 20 }}>
              {([
                ['generating', 'Create ephemeral keypair'],
                ['funding', 'Fund via Friendbot'],
                ['invoicing', 'GET service → HTTP 402'],
                ['paying', 'Sign & submit Stellar TX'],
                ['verifying', 'POST proof → deliverable'],
              ] as [Step, string][]).map(([s, label], i) => {
                const order: Step[] = ['generating', 'funding', 'invoicing', 'paying', 'verifying', 'done'];
                const currentIdx = order.indexOf(step);
                const thisIdx = i;
                const done = step === 'done' || (currentIdx > thisIdx && step !== 'error');
                const active = currentIdx === thisIdx && !['idle', 'done', 'error'].includes(step);
                return (
                  <div key={s} style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 7, opacity: done || active ? 1 : 0.3 }}>
                    <div style={{
                      width: 18, height: 18, borderRadius: '50%', flexShrink: 0,
                      backgroundColor: done ? '#22c55e' : active ? '#F25C05' : 'rgba(255,255,255,0.1)',
                      display: 'flex', alignItems: 'center', justifyContent: 'center'
                    }}>
                      {done && <CheckCircle size={12} color="#fff" />}
                      {active && <div style={{ width: 7, height: 7, borderRadius: '50%', backgroundColor: '#fff' }} />}
                    </div>
                    <span style={{ fontSize: 12, color: done ? '#22c55e' : active ? '#F25C05' : 'rgba(255,255,255,0.5)', fontWeight: active ? 700 : 400 }}>
                      {label}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* CTA */}
            {step === 'idle' || step === 'error' ? (
              <button onClick={runFullDemo} style={{
                width: '100%', padding: '14px', background: 'linear-gradient(135deg, #F25C05, #F22283)',
                border: 'none', borderRadius: 50, color: '#fff', fontWeight: 700, fontSize: 14,
                cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                boxShadow: '0 4px 20px rgba(242,92,5,0.4)'
              }}>
                <Bot size={16} /> Run Real Demo <Zap size={14} />
              </button>
            ) : step === 'done' ? (
              <button onClick={reset} style={{
                width: '100%', padding: '14px', background: 'rgba(255,255,255,0.05)',
                border: '2px solid rgba(255,255,255,0.15)', borderRadius: 50, color: '#fff',
                fontWeight: 600, fontSize: 13, cursor: 'pointer'
              }}>
                Run Again
              </button>
            ) : (
              <div style={{ padding: '12px', background: 'rgba(242,92,5,0.05)', borderRadius: 50, textAlign: 'center', color: '#F25C05', fontSize: 13, fontWeight: 600 }}>
                {stepLabels[step]}...
              </div>
            )}

            {/* Agent wallet card */}
            <AnimatePresence>
              {agentWallet && (
                <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} style={{
                  marginTop: 16, padding: 14, background: 'rgba(139,92,246,0.07)',
                  borderRadius: 12, border: '1px solid rgba(139,92,246,0.25)'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                    <Wallet size={13} color="#8b5cf6" />
                    <span style={{ fontSize: 11, color: '#8b5cf6', fontWeight: 700 }}>Agent Wallet (ephemeral)</span>
                  </div>
                  <div style={{ fontSize: 10, fontFamily: 'monospace', color: 'rgba(255,255,255,0.5)', wordBreak: 'break-all', marginBottom: 6 }}>
                    {agentWallet.publicKey}
                  </div>
                  {agentWallet.balance && (
                    <div style={{ fontSize: 11, color: '#22c55e' }}>{agentWallet.balance} XLM</div>
                  )}
                  <a href={`https://stellar.expert/explorer/testnet/account/${agentWallet.publicKey}`}
                    target="_blank" rel="noopener noreferrer"
                    style={{ fontSize: 10, color: '#8b5cf6', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4, marginTop: 6 }}>
                    View wallet <ExternalLink size={9} />
                  </a>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Right panel: terminal + results */}
          <div>
            {/* Terminal */}
            <div style={{
              backgroundColor: '#060810', borderRadius: 12, padding: '14px 16px',
              border: '1px solid rgba(255,255,255,0.07)', minHeight: 220, marginBottom: 16,
              fontFamily: 'monospace', fontSize: 11
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
                <Terminal size={12} color="#22c55e" />
                <span style={{ fontSize: 11, color: '#22c55e', fontWeight: 700 }}>x402 Protocol Log</span>
                <span style={{ marginLeft: 'auto', fontSize: 10, color: 'rgba(255,255,255,0.2)' }}>Stellar Testnet</span>
              </div>
              {log.length === 0 && (
                <span style={{ color: 'rgba(255,255,255,0.15)' }}>Waiting for demo start...</span>
              )}
              {log.map((line, i) => (
                <div key={i} style={{
                  lineHeight: 1.65,
                  color: line.startsWith('ERROR') ? '#ef4444'
                    : line.includes('← 200') || line.includes('✓') ? '#22c55e'
                    : line.includes('←') ? '#86efac'
                    : line.includes('ERROR') ? '#ef4444'
                    : 'rgba(255,255,255,0.65)'
                }}>
                  {line}
                </div>
              ))}
              {isRunning && <span style={{ color: '#F25C05' }}>▋</span>}
            </div>

            {/* Invoice card */}
            <AnimatePresence>
              {invoice && step !== 'idle' && (
                <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} style={{
                  padding: 14, background: 'rgba(242,92,5,0.07)', borderRadius: 12,
                  border: '1px solid rgba(242,92,5,0.25)', marginBottom: 12
                }}>
                  <div style={{ fontSize: 11, color: '#F25C05', fontWeight: 700, marginBottom: 8 }}>HTTP 402 · Payment Required</div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                    {[
                      ['Service', invoice.service.name],
                      ['Amount', `${invoice.payment.amount} ${invoice.payment.asset}`],
                      ['Network', invoice.payment.network],
                      ['Memo', invoice.payment.memo],
                    ].map(([k, v]) => (
                      <div key={k}>
                        <div style={{ fontSize: 9, color: 'rgba(255,255,255,0.3)', textTransform: 'uppercase' }}>{k}</div>
                        <div style={{ fontSize: 11, color: '#fff', fontFamily: 'monospace' }}>{v}</div>
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}

              {txHash && (
                <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} style={{
                  padding: 14, background: 'rgba(34,197,94,0.07)', borderRadius: 12,
                  border: '1px solid rgba(34,197,94,0.25)', marginBottom: 12
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                    <CheckCircle size={13} color="#22c55e" />
                    <span style={{ fontSize: 11, color: '#22c55e', fontWeight: 700 }}>Transaction on Stellar</span>
                  </div>
                  <div style={{ fontSize: 10, fontFamily: 'monospace', color: 'rgba(255,255,255,0.5)', wordBreak: 'break-all', marginBottom: 8 }}>
                    {txHash}
                  </div>
                  <a href={`https://stellar.expert/explorer/testnet/tx/${txHash}`}
                    target="_blank" rel="noopener noreferrer"
                    style={{ fontSize: 11, color: '#22c55e', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600 }}>
                    Verify on stellar.expert <ExternalLink size={11} />
                  </a>
                </motion.div>
              )}

              {step === 'done' && deliverable && (
                <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} style={{
                  padding: 14, background: 'rgba(255,255,255,0.03)', borderRadius: 12,
                  border: '1px solid rgba(255,255,255,0.08)'
                }}>
                  <div style={{ fontSize: 12, color: '#fff', fontWeight: 700, marginBottom: 8 }}>{deliverable.title}</div>
                  {deliverable.summary && <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.6)', lineHeight: 1.6, marginBottom: 8 }}>{deliverable.summary}</div>}
                  {deliverable.deliverables && (
                    <ul style={{ margin: 0, paddingLeft: 14 }}>
                      {deliverable.deliverables.map((d, i) => (
                        <li key={i} style={{ fontSize: 11, color: 'rgba(255,255,255,0.5)', marginBottom: 3 }}>{d}</li>
                      ))}
                    </ul>
                  )}
                  {deliverable.script && (
                    <ul style={{ margin: 0, paddingLeft: 14 }}>
                      {deliverable.script.map((d, i) => (
                        <li key={i} style={{ fontSize: 11, color: 'rgba(255,255,255,0.5)', marginBottom: 3 }}>{d}</li>
                      ))}
                    </ul>
                  )}
                </motion.div>
              )}

              {step === 'error' && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} style={{
                  padding: 14, background: 'rgba(239,68,68,0.07)', borderRadius: 12, border: '1px solid rgba(239,68,68,0.25)'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <AlertCircle size={13} color="#ef4444" />
                    <span style={{ fontSize: 12, color: '#ef4444' }}>{error}</span>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Architecture section */}
        <div style={{ marginTop: 48, padding: 24, background: 'rgba(255,255,255,0.02)', borderRadius: 16, border: '1px solid rgba(255,255,255,0.06)' }}>
          <h2 style={{ color: '#fff', fontSize: 16, fontWeight: 900, margin: '0 0 20px' }}>
            Architecture — What just happened
          </h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px,1fr))', gap: 16, marginBottom: 24 }}>
            {[
              { n: '1', t: 'Agent Wallet', d: 'Keypair generated in-browser. Never leaves your tab.', c: '#8b5cf6' },
              { n: '2', t: 'Friendbot', d: 'Stellar testnet faucet funds the agent with 10,000 XLM.', c: '#22c55e' },
              { n: '3', t: 'HTTP 402', d: 'Server returns price invoice. Agent decides to pay.', c: '#F25C05' },
              { n: '4', t: 'Stellar TX', d: 'XLM payment signed and submitted to Horizon testnet.', c: '#22c55e' },
              { n: '5', t: 'On-chain verify', d: 'Server queries Horizon, checks memo + amount + payer.', c: '#F25C05' },
              { n: '6', t: 'Deliverable', d: 'Content unlocked only after on-chain proof verified.', c: '#fff' },
            ].map(item => (
              <div key={item.n} style={{ display: 'flex', gap: 10 }}>
                <div style={{ width: 22, height: 22, borderRadius: '50%', background: `${item.c}22`, border: `1px solid ${item.c}55`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontSize: 10, color: item.c, fontWeight: 900 }}>
                  {item.n}
                </div>
                <div>
                  <div style={{ fontSize: 12, color: '#fff', fontWeight: 700 }}>{item.t}</div>
                  <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.4)', lineHeight: 1.5 }}>{item.d}</div>
                </div>
              </div>
            ))}
          </div>

          <div style={{ padding: 14, background: 'rgba(255,255,255,0.02)', borderRadius: 10, border: '1px solid rgba(255,255,255,0.06)' }}>
            <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)', marginBottom: 8 }}>Contract addresses (Stellar Testnet)</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {[
                { label: 'PaymentSplitter (70/30)', id: 'CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P' },
                { label: 'ProposalRegistry', id: 'CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5' },
                { label: 'Vendor Account', id: VENDOR_PUBLIC },
              ].map(c => (
                <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 10, color: 'rgba(255,255,255,0.3)', minWidth: 160 }}>{c.label}</span>
                  <a href={`https://stellar.expert/explorer/testnet/contract/${c.id}`}
                    target="_blank" rel="noopener noreferrer"
                    style={{ fontSize: 10, fontFamily: 'monospace', color: '#22c55e', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 4 }}>
                    {c.id.slice(0, 16)}... <ExternalLink size={9} />
                  </a>
                </div>
              ))}
            </div>
          </div>

          <div style={{ marginTop: 16, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <a href="https://github.com/JennyT3/AI-BORA--STELLAR" target="_blank" rel="noopener noreferrer"
              style={{ fontSize: 11, color: '#F25C05', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 5, padding: '7px 14px', borderRadius: 20, border: '1px solid rgba(242,92,5,0.3)' }}>
              GitHub <ExternalLink size={10} />
            </a>
            <a href="https://stellar.expert/explorer/testnet" target="_blank" rel="noopener noreferrer"
              style={{ fontSize: 11, color: '#22c55e', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 5, padding: '7px 14px', borderRadius: 20, border: '1px solid rgba(34,197,94,0.3)' }}>
              Stellar Explorer <ExternalLink size={10} />
            </a>
            <Link href="/mpp-demo">
              <span style={{ fontSize: 11, color: '#8b5cf6', display: 'flex', alignItems: 'center', gap: 5, padding: '7px 14px', borderRadius: 20, border: '1px solid rgba(139,92,246,0.3)', cursor: 'pointer' }}>
                MPP Demo <ArrowRight size={10} />
              </span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
