import { motion } from 'framer-motion';
import { ExternalLink } from 'lucide-react';

// Real transactions from AI BORA Agent v3.0 (verified on Stellar testnet)
const transactions = [
  {
    tx: '3a31b5c770f70a60dfe8f81296fd3a68d4d2512c39845543e67cf96ac84e9eaf',
    type: 'Service Payment',
    amount: '0.05 XLM',
    service: 'marketing-plan',
    memo: 'AI-BORA:marketing-plan',
    time: '2026-09-27',
    status: 'Confirmed'
  },
  {
    tx: '9273147efc90d4e104c91ef72cf3cb5a4c5aa26ee75e30231677a0bd1d744b3a',
    type: 'Service Payment',
    amount: '0.03 XLM',
    service: 'sales-script',
    memo: 'AI-BORA:sales-script',
    time: '2026-09-27',
    status: 'Confirmed'
  },
  {
    tx: '8793987d314d3b7089c3777145ec6aee3f6be5894343bbf442a49712a51b3fac',
    type: 'Service Payment',
    amount: '0.10 XLM',
    service: 'contract-draft',
    memo: 'AI-BORA:contract-draft',
    time: '2026-09-27',
    status: 'Confirmed'
  }
];

export function StellarTransactionMarquee() {
  return (
    <div style={{
      overflow: 'hidden',
      backgroundColor: '#0a0a0a',
      padding: '32px 0',
      borderBottom: '1px solid rgba(34, 197, 94, 0.2)'
    }}>
      <div style={{ textAlign: 'center', marginBottom: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 8 }}>
          <div style={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: '#22c55e', boxShadow: '0 0 12px #22c55e' }} />
          <span style={{ fontFamily: 'Montserrat, sans-serif', fontSize: 12, fontWeight: 700, color: '#22c55e', letterSpacing: '0.1em', textTransform: 'uppercase' }}>
            Real Transactions on Stellar Testnet
          </span>
        </div>
        <p style={{ fontFamily: 'monospace', fontSize: 11, color: 'rgba(255,255,255,0.5)', margin: 0, marginBottom: 8 }}>
          Autonomous AI Agent Payments (verified, Sep 27, 2026)
        </p>
        <a
          href="https://stellar.expert/explorer/testnet"
          target="_blank"
          rel="noopener noreferrer"
          style={{
            fontFamily: 'monospace',
            fontSize: 11,
            color: 'rgba(255,255,255,0.5)',
            textDecoration: 'none',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6
          }}
        >
          View all transactions →
          <ExternalLink size={12} color="rgba(255,255,255,0.5)" />
        </a>
      </div>

      <motion.div
        style={{ display: 'flex', gap: 24 }}
        animate={{ x: [0, -1500] }}
        transition={{ x: { repeat: Infinity, repeatType: 'loop', duration: 30, ease: 'linear' } }}
      >
        {[...transactions, ...transactions, ...transactions].map((tx, i) => (
          <div
            key={i}
            style={{
              flexShrink: 0,
              width: 320,
              backgroundColor: 'rgba(34, 197, 94, 0.08)',
              borderRadius: 12,
              padding: '16px 20px',
              border: '1px solid rgba(34, 197, 94, 0.2)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <span style={{
                padding: '4px 10px',
                backgroundColor: 'rgba(34, 197, 94, 0.2)',
                color: '#22c55e',
                fontSize: 11,
                fontWeight: 700,
                borderRadius: 20,
                fontFamily: 'Montserrat, sans-serif'
              }}>
                {tx.type}
              </span>
              <span style={{ color: '#22c55e', fontSize: 12, fontWeight: 500 }}>
                ✓ {tx.status}
              </span>
            </div>

            <div style={{ color: '#ffffff', fontFamily: 'monospace', fontSize: 14, fontWeight: 600, marginBottom: 8 }}>
              {tx.amount}
            </div>

            {(tx as any).service && (
              <div style={{ color: 'rgba(255,255,255,0.7)', fontSize: 11, marginBottom: 4 }}>
                Service: <span style={{ fontFamily: 'monospace' }}>{(tx as any).service}</span>
              </div>
            )}

            <div style={{ color: 'rgba(255,255,255,0.5)', fontSize: 11, fontFamily: 'monospace', marginBottom: 8, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              TX: {tx.tx.slice(0, 28)}...
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ color: 'rgba(255,255,255,0.4)', fontSize: 11 }}>{tx.time}</span>
              <a
                href={`https://stellar.expert/explorer/testnet/tx/${tx.tx}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: '#22c55e', fontSize: 11, textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 4 }}
              >
                Explorer <ExternalLink size={10} />
              </a>
            </div>
          </div>
        ))}
      </motion.div>
    </div>
  );
}
