import { Bot, ExternalLink, Terminal, ArrowRight } from 'lucide-react';

/**
 * (Bloque 3 fix) This route was linked 5 times across the app but never
 * existed (404). This page explains the autonomous agent flow honestly:
 * how ai/agent.ts pays services on Stellar testnet and how to run it.
 * No fabricated transactions or fake live data.
 */

const SERVICES = [
  { id: 'marketing-plan', price: '0.05 XLM' },
  { id: 'sales-script', price: '0.03 XLM' },
  { id: 'contract-draft', price: '0.10 XLM' },
];

export default function AgentDemo() {
  return (
    <div style={{ minHeight: '100vh', background: '#0f172a', color: '#fff', fontFamily: 'Montserrat, sans-serif', padding: '48px 24px' }}>
      <div style={{ maxWidth: 760, margin: '0 auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
          <Bot size={28} color="#F25C05" />
          <h1 style={{ fontSize: 28, fontWeight: 900, margin: 0 }}>
            AI BORA <span style={{ color: '#F25C05' }}>Autonomous Agent</span>
          </h1>
        </div>
        <p style={{ color: '#94a3b8', fontSize: 15, lineHeight: 1.7, marginBottom: 32 }}>
          An autonomous AI agent that pays for services directly on Stellar at fixed prices.
          Payments are native XLM transfers with a security memo hash (<code style={{ color: '#F25C05' }}>hash(AI-BORA:&lt;service&gt;)</code>)
          to prevent replay attacks. Price negotiation is not yet implemented.
        </p>

        <div style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(242,92,5,0.3)', borderRadius: 16, padding: 24, marginBottom: 24 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Terminal size={16} color="#F25C05" /> How the agent pays
          </h2>
          {[
            { step: '1', text: 'Loads the funded agent account from CLIENT_SECRET (env, never committed).' },
            { step: '2', text: 'Builds a payment: destination = vendor, asset = XLM, memo = hash(AI-BORA:<service>).' },
            { step: '3', text: 'Signs locally and submits to Horizon testnet. Memo is 32-byte hash (no overflow).' },
            { step: '4', text: 'Payment is on-ledger and verified. Memo prevents this exact service from being paid twice.' },
          ].map((s) => (
            <div key={s.step} style={{ display: 'flex', gap: 12, marginBottom: 12, alignItems: 'flex-start' }}>
              <span style={{ minWidth: 24, height: 24, borderRadius: '50%', background: 'linear-gradient(135deg,#F25C05,#F22283)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700 }}>{s.step}</span>
              <p style={{ margin: 0, fontSize: 14, color: '#cbd5e1', lineHeight: 1.6 }}>{s.text}</p>
            </div>
          ))}
        </div>

        <div style={{ background: 'rgba(255,255,255,0.05)', borderRadius: 16, padding: 24, marginBottom: 24 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 16 }}>Services & maximum prices</h2>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
            <tbody>
              {SERVICES.map((s) => (
                <tr key={s.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
                  <td style={{ padding: '10px 0', color: '#cbd5e1' }}><code style={{ color: '#F25C05' }}>{s.id}</code></td>
                  <td style={{ padding: '10px 0', textAlign: 'right', fontWeight: 700 }}>{s.price}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div style={{ background: 'rgba(255,255,255,0.05)', borderRadius: 16, padding: 24, marginBottom: 32 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 12 }}>Run it yourself</h2>
          <pre style={{ background: '#020617', borderRadius: 12, padding: 16, fontSize: 13, overflowX: 'auto', color: '#94a3b8', margin: 0 }}>
{`# 1. Configure the agent
cp ai/.env.example ai/.env
#    CLIENT_SECRET=S...   (testnet account, fund via friendbot)
#    VENDOR_PUBLIC=G...   (vendor that receives payments)

# 2. Run
npm --prefix ai install
npm --prefix ai start`}
          </pre>
        </div>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <a
            href="https://stellar.expert/explorer/testnet"
            target="_blank"
            rel="noopener noreferrer"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '12px 20px', background: '#F25C05', color: '#fff', borderRadius: 10, textDecoration: 'none', fontSize: 14, fontWeight: 700 }}
          >
            <ExternalLink size={15} /> View payments on Stellar Expert
          </a>
          <a
            href="https://github.com/JennyT3/AI-BORA--STELLAR/blob/main/ai/agent.ts"
            target="_blank"
            rel="noopener noreferrer"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '12px 20px', background: 'rgba(255,255,255,0.1)', color: '#fff', borderRadius: 10, textDecoration: 'none', fontSize: 14, fontWeight: 600 }}
          >
            Source: ai/agent.ts <ArrowRight size={14} />
          </a>
          <a
            href="/"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '12px 20px', background: 'transparent', color: '#94a3b8', borderRadius: 10, textDecoration: 'none', fontSize: 14, fontWeight: 600, border: '1px solid rgba(255,255,255,0.15)' }}
          >
            Back to home
          </a>
        </div>
      </div>
    </div>
  );
}
