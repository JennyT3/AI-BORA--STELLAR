import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ExternalLink, Loader2 } from 'lucide-react';

const VENDOR_PUBLIC = 'GDQX74MG4TVG7BBZCLDCOEOQX2PADCTRUIDAWG5KLIQ64LYURC5XC7CN';
const HORIZON = 'https://horizon-testnet.stellar.org';

interface LiveTx {
  tx: string;
  type: string;
  amount: string;
  from: string;
  to: string;
  time: string;
  status: string;
}

function timeAgo(isoDate: string): string {
  const diff = Math.floor((Date.now() - new Date(isoDate).getTime()) / 1000);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

function shortKey(key: string): string {
  if (!key) return '???';
  return key.slice(0, 4) + '...' + key.slice(-4);
}

async function fetchLiveTxs(): Promise<LiveTx[]> {
  const urls = [
    `${HORIZON}/accounts/${VENDOR_PUBLIC}/payments?order=desc&limit=20&include_failed=false`,
    `${HORIZON}/payments?order=desc&limit=20&include_failed=false`,
  ];

  for (const url of urls) {
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const data = await res.json();
      const records: any[] = data._embedded?.records || [];
      const txs: LiveTx[] = records
        .filter((r: any) => r.transaction_hash && (r.type === 'payment' || r.type === 'create_account'))
        .slice(0, 10)
        .map((r: any) => ({
          tx: r.transaction_hash,
          type: r.type === 'create_account' ? 'Account' : 'Payment',
          amount: r.amount ? `${parseFloat(r.amount).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${r.asset_type === 'native' ? 'XLM' : r.asset_code || 'TOKEN'}` : '—',
          from: shortKey(r.source_account || r.from || ''),
          to: shortKey(r.to || r.account || ''),
          time: r.created_at ? timeAgo(r.created_at) : '?',
          status: 'Confirmed',
        }));
      if (txs.length >= 3) return txs;
    } catch {
      continue;
    }
  }
  return [];
}

export function StellarTransactionMarquee() {
  const [txs, setTxs] = useState<LiveTx[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchLiveTxs().then((data) => {
      setTxs(data);
      setLoading(false);
    });
    const interval = setInterval(() => {
      fetchLiveTxs().then(setTxs);
    }, 30_000);
    return () => clearInterval(interval);
  }, []);

  const displayTxs = txs.length > 0 ? [...txs, ...txs, ...txs] : [];

  return (
    <div style={{
      overflow: 'hidden',
      backgroundColor: '#0a0a0a',
      padding: '32px 0',
      borderBottom: '1px solid rgba(34, 197, 94, 0.2)'
    }}>
      <div style={{ textAlign: 'center', marginBottom: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 8 }}>
          <div style={{
            width: 8, height: 8, borderRadius: '50%', backgroundColor: '#22c55e',
            boxShadow: '0 0 12px #22c55e',
            animation: 'pulse 2s infinite'
          }} />
          <span style={{ fontFamily: 'Montserrat, sans-serif', fontSize: 12, fontWeight: 700, color: '#22c55e', letterSpacing: '0.1em', textTransform: 'uppercase' }}>
            Live on Stellar Testnet
          </span>
        </div>
        <a
          href={`https://stellar.expert/explorer/testnet/account/${VENDOR_PUBLIC}`}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            fontFamily: 'monospace', fontSize: 11,
            color: 'rgba(255,255,255,0.5)', textDecoration: 'none',
            display: 'inline-flex', alignItems: 'center', gap: 6
          }}
        >
          {VENDOR_PUBLIC.slice(0, 12)}... · View on Explorer
          <ExternalLink size={12} color="rgba(255,255,255,0.5)" />
        </a>
      </div>

      {loading && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, color: 'rgba(255,255,255,0.4)', fontFamily: 'Montserrat, sans-serif', fontSize: 12 }}>
          <Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} />
          Fetching Stellar transactions...
        </div>
      )}

      {!loading && txs.length === 0 && (
        <div style={{ textAlign: 'center', color: 'rgba(255,255,255,0.3)', fontFamily: 'Montserrat, sans-serif', fontSize: 12 }}>
          No transactions yet. Run the agent: <code style={{ color: '#F25C05' }}>npm --prefix ai start</code>
        </div>
      )}

      {displayTxs.length > 0 && (
        <motion.div
          style={{ display: 'flex', gap: 24 }}
          animate={{ x: [0, -360 * txs.length] }}
          transition={{ x: { repeat: Infinity, repeatType: 'loop', duration: txs.length * 6, ease: 'linear' } }}
        >
          {displayTxs.map((tx, i) => (
            <div
              key={i}
              style={{
                flexShrink: 0, width: 320,
                backgroundColor: 'rgba(34, 197, 94, 0.08)',
                borderRadius: 12, padding: '16px 20px',
                border: '1px solid rgba(34, 197, 94, 0.2)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <span style={{
                  padding: '4px 10px', backgroundColor: 'rgba(34, 197, 94, 0.2)',
                  color: '#22c55e', fontSize: 11, fontWeight: 700, borderRadius: 20,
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

              <div style={{ color: 'rgba(255,255,255,0.5)', fontSize: 11, fontFamily: 'monospace', marginBottom: 4 }}>
                {tx.from} → {tx.to}
              </div>

              <div style={{ color: 'rgba(255,255,255,0.3)', fontSize: 10, fontFamily: 'monospace', marginBottom: 8, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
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
      )}
    </div>
  );
}
