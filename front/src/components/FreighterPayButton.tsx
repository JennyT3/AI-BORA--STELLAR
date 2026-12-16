import { useState } from 'react';
import { Wallet, ExternalLink, CheckCircle, AlertCircle } from 'lucide-react';
import {
  TransactionBuilder,
  Operation,
  Asset,
  Memo,
  Networks,
  Horizon,
  Transaction,
} from '@stellar/stellar-sdk';

const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const NETWORK_PASSPHRASE = Networks.TESTNET;

interface Props {
  invoiceId: string;
  amountUsdc: number;
  vendorPublic: string;
  memo?: string;
  onSuccess?: (txHash: string) => void;
  onError?: (msg: string) => void;
}

type State = 'idle' | 'connecting' | 'building' | 'signing' | 'submitting' | 'done' | 'error';

export function FreighterPayButton({ invoiceId, amountUsdc, vendorPublic, memo, onSuccess, onError }: Props) {
  const [state, setState] = useState<State>('idle');
  const [txHash, setTxHash] = useState<string | null>(null);
  const [pubKey, setPubKey] = useState<string | null>(null);
  const [err, setErr] = useState('');

  async function pay() {
    setState('connecting');
    setErr('');
    setTxHash(null);

    try {
      if (!window.freighter) {
        throw new Error('Freighter not installed. Get it at freighter.app');
      }

      const connected = await window.freighter.isConnected();
      if (!connected) throw new Error('Freighter not connected. Open the extension and unlock it.');

      const publicKey = await window.freighter.getPublicKey();
      setPubKey(publicKey);

      setState('building');
      const horizon = new Horizon.Server(HORIZON_URL);
      const account = await horizon.loadAccount(publicKey);

      const tx = new TransactionBuilder(account, { fee: '100', networkPassphrase: NETWORK_PASSPHRASE })
        .addOperation(
          Operation.payment({
            destination: vendorPublic,
            asset: Asset.native(),
            amount: amountUsdc.toFixed(7),
          })
        )
        .addMemo(Memo.text(memo || `AIBORA:${invoiceId}`))
        .setTimeout(30)
        .build();

      setState('signing');
      const signedXdr = await window.freighter.signTransaction(tx.toXDR(), {
        networkPassphrase: NETWORK_PASSPHRASE,
      });

      setState('submitting');
      const signedTx = new Transaction(signedXdr, NETWORK_PASSPHRASE);
      const result = await horizon.submitTransaction(signedTx);

      setTxHash(result.hash);
      setState('done');
      onSuccess?.(result.hash);
    } catch (e: any) {
      setErr(e.message || 'Payment failed');
      setState('error');
      onError?.(e.message);
    }
  }

  const labels: Record<State, string> = {
    idle: 'Pay with Freighter',
    connecting: 'Connecting...',
    building: 'Building TX...',
    signing: 'Sign in Freighter...',
    submitting: 'Submitting...',
    done: 'Paid!',
    error: 'Try again',
  };

  if (state === 'done' && txHash) {
    return (
      <div style={{ padding: '12px 16px', background: 'rgba(34,197,94,0.08)', borderRadius: 12, border: '1px solid rgba(34,197,94,0.3)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <CheckCircle size={14} color="#22c55e" />
          <span style={{ fontSize: 13, color: '#22c55e', fontWeight: 700 }}>Payment confirmed on Stellar</span>
        </div>
        <div style={{ fontSize: 10, fontFamily: 'monospace', color: 'rgba(255,255,255,0.4)', marginBottom: 6, wordBreak: 'break-all' }}>{txHash}</div>
        <a href={`https://stellar.expert/explorer/testnet/tx/${txHash}`} target="_blank" rel="noopener noreferrer"
          style={{ fontSize: 11, color: '#22c55e', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          Verify on stellar.expert <ExternalLink size={10} />
        </a>
      </div>
    );
  }

  return (
    <div>
      {pubKey && state !== 'idle' && (
        <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.3)', fontFamily: 'monospace', marginBottom: 8 }}>
          Wallet: {pubKey.slice(0, 8)}...{pubKey.slice(-4)}
        </div>
      )}
      <button
        onClick={pay}
        disabled={['connecting', 'building', 'signing', 'submitting'].includes(state)}
        style={{
          width: '100%', padding: '13px 20px',
          background: state === 'error' ? 'rgba(239,68,68,0.1)' : 'linear-gradient(135deg, #1a1a2e, #0f172a)',
          border: `2px solid ${state === 'error' ? 'rgba(239,68,68,0.5)' : 'rgba(34,197,94,0.4)'}`,
          borderRadius: 50, color: state === 'error' ? '#ef4444' : '#22c55e',
          fontWeight: 700, fontSize: 14, cursor: ['connecting', 'building', 'signing', 'submitting'].includes(state) ? 'wait' : 'pointer',
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
          fontFamily: 'Montserrat, sans-serif'
        }}
      >
        {state === 'error' ? <AlertCircle size={16} /> : <Wallet size={16} />}
        {labels[state]}
      </button>
      {err && (
        <div style={{ marginTop: 8, fontSize: 11, color: '#ef4444', textAlign: 'center' }}>{err}</div>
      )}
      <div style={{ marginTop: 6, fontSize: 10, color: 'rgba(255,255,255,0.3)', textAlign: 'center' }}>
        Uses your own Stellar wallet · Testnet · Real on-chain
      </div>
    </div>
  );
}
