import { useCallback, useEffect, useState } from 'react';
import { Lock, Unlock, Wallet, ExternalLink, Loader2, CheckCircle2, AlertCircle, LogOut, RefreshCw } from 'lucide-react';
import * as Freighter from '@stellar/freighter-api';
import albedo from '@albedo-link/intent';
import { Account, Address, BASE_FEE, Contract, Keypair, TransactionBuilder, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { GITHUB_URL, Layout, shortAddr } from '../components/brand/Layout';
import { BOVEDA } from '../config/boveda';
import { usePageTitle } from '../hooks/usePageTitle';

type WalletKind = 'freighter' | 'albedo';
type Vault = { balance: bigint; claimed: boolean };
type Step = 'idle' | 'simulating' | 'signing' | 'sending' | 'done';

const LEGACY_TESTNET_V1_CONTRACT = 'CCQPCPWS2QY33QC62XFLIX66ZB24SYG6CQZGDRGDOMNDLRPSBSQOWWKV';
const BOVEDA_DEPLOYMENT_DOCS_URL = `${GITHUB_URL}/blob/main/docs/BOVEDA_DEPLOYMENT.md`;

const server = new rpc.Server(BOVEDA.rpcUrl);
const contract = new Contract(BOVEDA.contractId);
const STROOPS = 10_000_000n;

function fmtXlm(stroops: bigint) {
  const whole = stroops / STROOPS;
  const frac = stroops % STROOPS;
  const w = whole.toLocaleString('en-US');
  return frac === 0n ? w : `${w}.${frac.toString().padStart(7, '0').replace(/0+$/, '')}`;
}

async function readView(method: string): Promise<unknown> {
  const source = new Account(Keypair.random().publicKey(), '0');
  const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: BOVEDA.networkPassphrase })
    .addOperation(contract.call(method))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim) || !sim.result) throw new Error('Could not read the vault.');
  return scValToNative(sim.result.retval);
}

async function fetchVault(): Promise<Vault> {
  const [balance, claimed] = await Promise.all([readView('balance'), readView('is_claimed')]);
  return { balance: BigInt(balance as bigint), claimed: Boolean(claimed) };
}

function errText(e: unknown) {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  try { return JSON.stringify(e); } catch { return String(e); }
}

async function requestVoucher(code: string, recipient: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/boveda-claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, recipient }),
    });
  } catch {
    throw new Error('Could not reach the verification service. Please try again.');
  }
  const data = await response.json().catch(() => null) as {
    voucher?: unknown;
    error?: unknown;
    message?: unknown;
  } | null;
  if (!response.ok) {
    if (response.status === 401) throw new Error('Incorrect code. Check the code and try again.');
    if (response.status === 429) throw new Error('Too many attempts. Wait a few minutes before trying again.');
    if (response.status === 503) throw new Error('The verification service is unavailable right now. Please try again later.');
    const detail = typeof data?.error === 'string' ? data.error : typeof data?.message === 'string' ? data.message : '';
    throw new Error(detail || 'Could not verify the code. Please try again.');
  }
  if (!data || typeof data.voucher !== 'string' || !data.voucher) {
    throw new Error('The verification service returned an invalid response.');
  }
  return data.voucher;
}

export default function BovedaPage() {
  usePageTitle(
    'AI BORA Vault · Claim Voucher on Stellar',
    'Connect Freighter or Albedo to check the AI BORA Vault balance and claim locked XLM with a voucher code. A fresh hardened vault deployment is required before new claims work.',
  );
  const [vault, setVault] = useState<Vault | null>(null);
  const [vaultErr, setVaultErr] = useState<string | null>(null);
  const [wallet, setWallet] = useState<{ kind: WalletKind; address: string } | null>(null);
  const [code, setCode] = useState('');
  const [step, setStep] = useState<Step>('idle');
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<WalletKind | null>(null);

  const refresh = useCallback(async () => {
    try { setVault(await fetchVault()); setVaultErr(null); }
    catch (e) { setVaultErr(errText(e)); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function connect(kind: WalletKind) {
    setError(null); setConnecting(kind);
    try {
      if (kind === 'freighter') {
        const c = await Freighter.isConnected();
        if (!c.isConnected) throw new Error('Freighter was not found. Install the extension or use Albedo.');
        const r = await Freighter.requestAccess();
        if (r.error || !r.address) throw new Error(r.error?.message || 'Access denied in Freighter.');
        const net = await Freighter.getNetworkDetails();
        if (!net.error && net.networkPassphrase && net.networkPassphrase !== BOVEDA.networkPassphrase) {
          throw new Error(`Freighter is not on ${BOVEDA.networkLabel}. Switch networks and connect again.`);
        }
        setWallet({ kind, address: r.address });
      } else {
        const r = await albedo.publicKey({});
        setWallet({ kind, address: r.pubkey });
      }
    } catch (e) {
      setError(errText(e));
    } finally { setConnecting(null); }
  }

  async function sign(xdrStr: string): Promise<string> {
    if (!wallet) throw new Error('Connect a wallet.');
    if (wallet.kind === 'freighter') {
      const r = await Freighter.signTransaction(xdrStr, { networkPassphrase: BOVEDA.networkPassphrase, address: wallet.address });
      if (r.error || !r.signedTxXdr) throw new Error(r.error?.message || 'Signature rejected.');
      return r.signedTxXdr;
    }
    const r = await albedo.tx({ xdr: xdrStr, network: BOVEDA.albedoNetwork });
    return r.signed_envelope_xdr;
  }

  async function claim() {
    if (!wallet) return;
    setError(null); setTxHash(null);
    try {
      setStep('simulating');
      const voucher = await requestVoucher(code.trim(), wallet.address);
      let source: Account;
      try { source = await server.getAccount(wallet.address); }
      catch {
        throw new Error(BOVEDA.albedoNetwork === 'testnet'
          ? 'Your account does not exist on Testnet. Fund it with Friendbot and try again.'
          : 'Your account does not exist on Mainnet. Fund it and try again.');
      }
      const voucherBytes = xdr.ScVal.scvBytes(new TextEncoder().encode(voucher) as unknown as Buffer);
      const tx = new TransactionBuilder(source, { fee: '1000000', networkPassphrase: BOVEDA.networkPassphrase })
        .addOperation(contract.call('claim', new Address(wallet.address).toScVal(), voucherBytes))
        .setTimeout(180)
        .build();
      let prepared;
      try { prepared = await server.prepareTransaction(tx); }
      catch (e) {
        const d = errText(e);
        const why = d.includes('#5') ? 'Incorrect code.' : d.includes('#4') ? 'The vault has already been claimed.' : 'Incorrect code or the vault has already been claimed.';
        throw new Error(why);
      }
      setStep('signing');
      const signed = await sign(prepared.toXDR());
      setStep('sending');
      const sent = await server.sendTransaction(TransactionBuilder.fromXDR(signed, BOVEDA.networkPassphrase));
      if (sent.status === 'ERROR') throw new Error('The network rejected the transaction.');
      const hash = sent.hash;
      for (let i = 0; i < 40; i++) {
        await new Promise(r => setTimeout(r, 1500));
        const res = await server.getTransaction(hash);
        if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) { setTxHash(hash); setStep('done'); await refresh(); return; }
        if (res.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error('The transaction failed on the network.');
      }
      throw new Error('The transaction was not confirmed in time. Check Stellar Expert: ' + hash);
    } catch (e) {
      setError(errText(e)); setStep('idle');
    }
  }

  const busy = step === 'simulating' || step === 'signing' || step === 'sending';
  const label = step === 'simulating' ? 'Verifying…' : step === 'signing' ? 'Sign in your wallet…' : step === 'sending' ? 'Sending…' : 'Claim 5,555 XLM';
  const contractUrl = `${BOVEDA.explorer}/contract/${BOVEDA.contractId}`;
  const isLegacyVault = BOVEDA.contractId === LEGACY_TESTNET_V1_CONTRACT;

  return (
    <Layout>
      <section className="ab-section">
        <div className="ab-container" style={{ maxWidth: 640 }}>
          <div className="ab-page-head" style={{ textAlign: 'center', marginBottom: 28 }}>
            <span className="ab-net">{BOVEDA.networkLabel}</span>
            <h1 style={{ marginTop: 14 }}>AI BORA <span className="ab-grad-text">Vault</span></h1>
            <p className="ab-muted">Connect your wallet, enter the code, and unlock the XLM.</p>
          </div>

          {isLegacyVault && (
            <div className="ab-alert ab-alert-warn" role="note" style={{ flexDirection: 'column', gap: 6, marginBottom: 20, fontSize: 13 }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <AlertCircle size={15} style={{ flexShrink: 0 }} aria-hidden="true" />
                Legacy testnet v1 vault — not the hardened contract
              </strong>
              <span>
                This page points to the legacy testnet v1 vault{' '}
                <code style={{ wordBreak: 'break-all' }}>{BOVEDA.contractId}</code>, which predates the
                current hardened source (≥32-byte voucher preimage and off-chain scrypt verification).
                It has already been claimed, with 0 XLM remaining.
              </span>
              <span>
                A fresh hardened v2 vault deployment and funding is still required before claims can
                work; v2 is not live yet. See{' '}
                <a href={BOVEDA_DEPLOYMENT_DOCS_URL} target="_blank" rel="noopener noreferrer">
                  docs/BOVEDA_DEPLOYMENT.md
                </a>{' '}
                and <a href={`${GITHUB_URL}/blob/main/docs/BOVEDA_MIGRATION.md`} target="_blank" rel="noopener noreferrer">docs/BOVEDA_MIGRATION.md</a>.
              </span>
            </div>
          )}

          <div className="ab-card ab-card-glow" style={{ padding: 28 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                {vault?.claimed ? <Unlock size={28} color="#22d3ee" /> : <Lock size={28} color="#E0287A" />}
                <div>
                  <div className="ab-small ab-muted">Locked balance</div>
                  <div style={{ fontSize: 32, fontWeight: 800 }}>{vault ? `${fmtXlm(vault.balance)} XLM` : vaultErr ? '—' : <Loader2 size={22} className="ab-spin" />}</div>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {vault && <span className={vault.claimed ? 'ab-badge ab-badge-warn' : 'ab-badge ab-badge-ok'}>{vault.claimed ? 'Claimed' : 'Available'}</span>}
                <button className="ab-btn ab-btn-ghost ab-btn-sm" onClick={() => void refresh()} aria-label="Refresh"><RefreshCw size={14} /></button>
              </div>
            </div>
            {vaultErr && <p className="ab-small" style={{ color: '#f87171', marginTop: 8 }}>{vaultErr}</p>}
            <p className="ab-small ab-muted" style={{ marginTop: 12 }}>
              Contract{' '}
              <a href={contractUrl} target="_blank" rel="noopener noreferrer" className="ab-mono">
                {shortAddr(BOVEDA.contractId, 8)} <ExternalLink size={11} style={{ display: 'inline', verticalAlign: 'middle' }} />
              </a>
            </p>

            <hr style={{ border: 0, borderTop: '1px solid rgba(255,255,255,.08)', margin: '22px 0' }} />

            {!wallet ? (
              <div style={{ display: 'grid', gap: 10 }}>
                <button className="ab-btn ab-btn-primary ab-btn-block" disabled={!!connecting} onClick={() => void connect('freighter')}>
                  {connecting === 'freighter' ? <Loader2 size={16} className="ab-spin" /> : <Wallet size={16} />} Connect Freighter
                </button>
                <button className="ab-btn ab-btn-ghost ab-btn-block" disabled={!!connecting} onClick={() => void connect('albedo')}>
                  {connecting === 'albedo' ? <Loader2 size={16} className="ab-spin" /> : <Wallet size={16} />} Connect Albedo
                </button>
                <p className="ab-small ab-muted" style={{ textAlign: 'center' }}>
                  Use a funded {BOVEDA.networkLabel} account
                  {BOVEDA.albedoNetwork === 'testnet' ? ' (Friendbot)' : ''}.
                </p>
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span className="ab-chip ab-chip-cyan ab-mono" title={wallet.address}>{shortAddr(wallet.address, 6)}</span>
                  <button className="ab-btn ab-btn-ghost ab-btn-sm" onClick={() => { setWallet(null); setStep('idle'); setTxHash(null); }}>
                    <LogOut size={14} /> Disconnect
                  </button>
                </div>
                <label className="ab-small ab-muted" htmlFor="boveda-code">Enter code</label>
                <input
                  id="boveda-code"
                  value={code}
                  onChange={e => setCode(e.target.value)}
                  placeholder="Code"
                  autoComplete="off"
                  spellCheck={false}
                  style={{ width: '100%', padding: '12px 14px', borderRadius: 12, border: '1px solid rgba(255,255,255,.15)', background: 'rgba(255,255,255,.04)', color: 'inherit', fontSize: 16 }}
                  onKeyDown={e => { if (e.key === 'Enter' && code.trim() && !busy && !vault?.claimed) void claim(); }}
                />
                <p className="ab-small ab-muted" style={{ margin: 0 }}>
                  Your code is verified securely on the server and is never sent to the blockchain.
                </p>
                <button className="ab-btn ab-btn-primary ab-btn-block" disabled={!code.trim() || busy || vault?.claimed} onClick={() => void claim()}>
                  {busy ? <Loader2 size={16} className="ab-spin" /> : <Unlock size={16} />} {label}
                </button>
              </div>
            )}

            {error && (
              <div className="ab-alert ab-alert-err" style={{ marginTop: 16, display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} /> <span>{error}</span>
              </div>
            )}
            {txHash && (
              <div className="ab-alert ab-alert-ok" style={{ marginTop: 16, display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>
                  Vault opened! The XLM is now in your wallet.{' '}
                  <a href={`${BOVEDA.explorer}/tx/${txHash}`} target="_blank" rel="noopener noreferrer">View transaction <ExternalLink size={11} style={{ display: 'inline', verticalAlign: 'middle' }} /></a>
                </span>
              </div>
            )}
          </div>
        </div>
      </section>
    </Layout>
  );
}
