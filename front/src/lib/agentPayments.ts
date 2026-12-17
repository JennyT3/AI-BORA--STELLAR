import type { Horizon } from '@stellar/stellar-sdk';

/**
 * Browser demo payments use the historical hash("AI-BORA:<service>") memo
 * so the demo history can display the associated service.
 * Testnet only. The temporary agent key never leaves the browser.
 */

export const HORIZON_URL = 'https://horizon-testnet.stellar.org';
export const FRIENDBOT_URL = 'https://friendbot.stellar.org';
const configuredVendor = import.meta.env.VITE_VENDOR_PUBLIC?.trim();
export const VENDOR_PUBLIC = configuredVendor && configuredVendor !== 'YOUR_VENDOR_PUBLIC_KEY_HERE'
  ? configuredVendor
  : 'GDQX74MG4TVG7BBZCLDCOEOQX2PADCTRUIDAWG5KLIQ64LYURC5XC7CN';

export const AGENT_DEMO_SERVICES = [
  { id: 'marketing-plan', label: 'Marketing plan', price: '0.05' },
  { id: 'sales-script', label: 'Sales script', price: '0.03' },
  { id: 'contract-draft', label: 'Contract draft', price: '0.10' },
] as const;

export type AgentDemoServiceId = typeof AGENT_DEMO_SERVICES[number]['id'];

function toBase64(bytes: Uint8Array): string {
  let s = '';
  bytes.forEach(b => { s += String.fromCharCode(b); });
  return btoa(s);
}

export interface VendorPayment {
  id: string;
  from: string;
  amount: string;
  asset: string;
  createdAt: string;
  txHash: string;
  serviceId: AgentDemoServiceId | null;
}

export async function fetchVendorPayments(limit = 8): Promise<VendorPayment[]> {
  const url = HORIZON_URL + '/accounts/' + VENDOR_PUBLIC + '/payments?order=desc&limit=' + (limit * 2) + '&join=transactions';
  const res = await fetch(url);
  if (!res.ok) throw new Error('Horizon returned ' + res.status);
  const data = await res.json();
  const records: any[] = data?._embedded?.records ?? [];
  const encoder = new TextEncoder();
  const servicesByMemo = new Map(await Promise.all(AGENT_DEMO_SERVICES.map(async service => {
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode('AI-BORA:' + service.id));
    return [toBase64(new Uint8Array(digest)), service.id] as const;
  })));
  return records
    .filter(r => r.type === 'payment' && r.to === VENDOR_PUBLIC)
    .slice(0, limit)
    .map(r => ({
      id: r.id,
      from: r.from,
      amount: String(parseFloat(r.amount)),
      asset: r.asset_type === 'native' ? 'XLM' : r.asset_code,
      createdAt: r.created_at,
      txHash: r.transaction_hash,
      serviceId: r.transaction?.memo_type === 'hash' ? servicesByMemo.get(r.transaction.memo) ?? null : null,
    }));
}

export interface AgentRunResult {
  agentPublic: string;
  fundedBalance: string;
  txHash: string;
  ledger: number;
  createdAt: string;
  memoBase64: string;
  memoMatches: boolean;
  amount: string;
}

export type ProgressFn = (step: 'wallet' | 'fund' | 'pay' | 'confirm', message: string) => void;

export async function runAgentPayment(serviceId: AgentDemoServiceId, onProgress: ProgressFn): Promise<AgentRunResult> {
  const service = AGENT_DEMO_SERVICES.find(s => s.id === serviceId)!;

  onProgress('wallet', 'Creating a temporary agent wallet in your browser…');
  const { Asset, BASE_FEE, Horizon, Keypair, Memo, Networks, Operation, TransactionBuilder, hash } =
    await import('@stellar/stellar-sdk');
  const horizon = new Horizon.Server(HORIZON_URL);
  const agent = Keypair.random();

  onProgress('fund', 'Funding the agent wallet with Friendbot (testnet XLM)…');
  const fb = await fetch(FRIENDBOT_URL + '?addr=' + agent.publicKey());
  if (!fb.ok) throw new Error('Friendbot could not fund the agent wallet (HTTP ' + fb.status + '). Try again in a minute.');

  const account = await horizon.loadAccount(agent.publicKey());
  const fundedBalance = (account.balances as any[]).find(b => b.asset_type === 'native')?.balance ?? '';

  onProgress('pay', 'Agent signs a ' + service.price + ' XLM payment to the provider with memo hash(AI-BORA:' + service.id + ')…');
  const memoBytes = hash(Buffer.from('AI-BORA:' + service.id));
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.payment({ destination: VENDOR_PUBLIC, asset: Asset.native(), amount: service.price }))
    .addMemo(Memo.hash(memoBytes))
    .setTimeout(60)
    .build();
  tx.sign(agent);

  let submit: Horizon.HorizonApi.SubmitTransactionResponse;
  try {
    submit = await horizon.submitTransaction(tx);
  } catch (err: any) {
    const codes = err?.response?.data?.extras?.result_codes;
    throw new Error('Stellar rejected the payment' + (codes ? ': ' + JSON.stringify(codes) : '') + '.');
  }

  onProgress('confirm', 'Reading the confirmed transaction back from Stellar…');
  const record = await horizon.transactions().transaction(submit.hash).call();
  const expected = toBase64(memoBytes);

  return {
    agentPublic: agent.publicKey(),
    fundedBalance,
    txHash: submit.hash,
    ledger: submit.ledger,
    createdAt: record.created_at,
    memoBase64: record.memo ?? '',
    memoMatches: record.memo_type === 'hash' && record.memo === expected,
    amount: service.price,
  };
}
