import { CONTRACT_IDS } from '../config/contracts';
import {
  FRIENDBOT_URL,
  HORIZON_URL,
  NETWORK_PASSPHRASE,
  SOROBAN_RPC_URL,
  assertTestnet,
  getFriendbotUrl,
  isMainnet,
} from '../config/network';

export { HORIZON_URL, FRIENDBOT_URL };

/**
 * Browser demo agent payments use the real x402 HTTP 402 flow:
 * GET /api/x402/:service -> 402 requirements -> Stellar XLM payment -> retry
 * with X-Payment proof -> 200 service content.
 *
 * Testnet only: the temporary agent key never leaves the browser and is funded
 * through Friendbot (which throws if STELLAR_NETWORK=mainnet).
 */

const TESTNET_VENDOR_PUBLIC = 'GDQX74MG4TVG7BBZCLDCOEOQX2PADCTRUIDAWG5KLIQ64LYURC5XC7CN';
const configuredVendor = import.meta.env.VITE_VENDOR_PUBLIC?.trim();
export const VENDOR_PUBLIC = configuredVendor && configuredVendor !== 'YOUR_VENDOR_PUBLIC_KEY_HERE'
  ? configuredVendor
  : isMainnet ? '' : TESTNET_VENDOR_PUBLIC;

export const AGENT_DEMO_SERVICES = [
  { id: 'marketing-plan', label: 'Marketing plan', price: '0.05', xlmPrice: '0.05' },
  { id: 'sales-script', label: 'Sales script', price: '0.03', xlmPrice: '0.03' },
  { id: 'contract-draft', label: 'Contract draft', price: '0.10', xlmPrice: '0.10' },
] as const;

export type AgentDemoServiceId = typeof AGENT_DEMO_SERVICES[number]['id'];

export const PAYMENT_OPERATION_TYPES: ReadonlySet<string> = new Set([
  'payment',
  'path_payment_strict_receive',
  'path_payment_strict_send',
]);

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const NETWORK_TIMEOUT_MS = 30_000;
export const DEMO_TIMEOUT_MESSAGE = 'Demo timed out — Stellar testnet may be slow, try again';
export const DEMO_CANCELLED_MESSAGE = 'Demo cancelled.';

type AbortKind = 'timeout' | 'cancelled';

class DemoAbortError extends Error {
  readonly kind: AbortKind;

  constructor(kind: AbortKind) {
    super(kind === 'cancelled' ? DEMO_CANCELLED_MESSAGE : DEMO_TIMEOUT_MESSAGE);
    this.name = kind === 'cancelled' ? 'DemoCancelledError' : 'DemoTimeoutError';
    this.kind = kind;
  }
}

interface NetworkGuard {
  signal: AbortSignal;
  abortError: () => DemoAbortError;
  throwIfAborted: () => void;
  onAbort: (listener: (error: DemoAbortError) => void) => void;
  wait: <T>(promise: Promise<T>) => Promise<T>;
  dispose: () => void;
}

function createNetworkGuard(externalSignal?: AbortSignal, timeoutMs = NETWORK_TIMEOUT_MS): NetworkGuard {
  const controller = new AbortController();
  let disposed = false;
  let timedOut = false;
  let cancelled = Boolean(externalSignal?.aborted);
  let timer: ReturnType<typeof setTimeout> | null = null;
  const abortListeners = new Set<(error: DemoAbortError) => void>();

  const abortError = () => new DemoAbortError(
    cancelled || externalSignal?.aborted ? 'cancelled' : timedOut ? 'timeout' : 'cancelled',
  );

  const fail = (kind: AbortKind) => {
    if (disposed || controller.signal.aborted) return;
    if (kind === 'timeout') timedOut = true;
    else cancelled = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    externalSignal?.removeEventListener('abort', onExternalAbort);
    const error = new DemoAbortError(kind);
    controller.abort(error);
    const listeners = [...abortListeners];
    abortListeners.clear();
    for (const listener of listeners) {
      try {
        listener(error);
      } catch {
        // A listener must not prevent the remaining cancellation cleanup.
      }
    }
  };

  const onExternalAbort = () => fail('cancelled');

  if (externalSignal) {
    if (externalSignal.aborted) fail('cancelled');
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  if (!controller.signal.aborted) {
    timer = setTimeout(() => fail('timeout'), timeoutMs);
  }

  return {
    signal: controller.signal,
    abortError,
    throwIfAborted() {
      if (controller.signal.aborted || externalSignal?.aborted) throw abortError();
    },
    onAbort(listener) {
      if (controller.signal.aborted) {
        try {
          listener(abortError());
        } catch {
          // Ignore listener failures on an already-aborted guard.
        }
      } else {
        abortListeners.add(listener);
      }
    },
    wait<T>(promise: Promise<T>): Promise<T> {
      if (controller.signal.aborted) {
        promise.catch(() => {
          // The operation was cancelled; its eventual rejection is expected.
        });
        return Promise.reject(abortError());
      }
      return new Promise<T>((resolve, reject) => {
        let settled = false;
        const onAbort = (error: DemoAbortError) => {
          if (settled) return;
          settled = true;
          reject(error);
        };
        abortListeners.add(onAbort);
        promise.then(
          value => {
            if (settled) return;
            settled = true;
            abortListeners.delete(onAbort);
            resolve(value);
          },
          error => {
            if (settled) return;
            settled = true;
            abortListeners.delete(onAbort);
            reject(controller.signal.aborted ? abortError() : error);
          },
        );
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      externalSignal?.removeEventListener('abort', onExternalAbort);
      abortListeners.clear();
    },
  };
}

interface CancellableHttpClient {
  CancelToken: new (executor: (cancel: (reason?: string) => void) => void) => unknown;
  defaults: {
    cancelToken?: unknown;
    timeout?: number;
  };
}

function isTimeoutLikeError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const candidate = error as Error & { code?: unknown };
  if (candidate.name === 'TimeoutError' || candidate.code === 'ECONNABORTED') return true;
  return /timeout|timed out/i.test(candidate.message);
}

async function guardedSdkCall<T>(
  externalSignal: AbortSignal | undefined,
  httpClient: CancellableHttpClient,
  operation: () => Promise<T>,
): Promise<T> {
  const guard = createNetworkGuard(externalSignal);
  let cancel: ((reason?: string) => void) | null = null;
  const cancelToken = new httpClient.CancelToken(cancelFn => {
    cancel = cancelFn;
  });
  httpClient.defaults.cancelToken = cancelToken;
  guard.onAbort(error => {
    cancel?.(error.message);
  });
  try {
    guard.throwIfAborted();
    return await guard.wait(operation());
  } catch (error) {
    if (error instanceof DemoAbortError) throw error;
    if (externalSignal?.aborted) throw new DemoAbortError('cancelled');
    if (guard.signal.aborted) throw guard.abortError();
    if (isTimeoutLikeError(error)) throw new DemoAbortError('timeout');
    throw error;
  } finally {
    guard.dispose();
    if (httpClient.defaults.cancelToken === cancelToken) {
      delete httpClient.defaults.cancelToken;
    }
  }
}

function abortableDelay(ms: number, externalSignal?: AbortSignal): Promise<void> {
  if (externalSignal?.aborted) return Promise.reject(new DemoAbortError('cancelled'));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new DemoAbortError('cancelled'));
    };
    const cleanup = () => externalSignal?.removeEventListener('abort', onAbort);
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    externalSignal?.addEventListener('abort', onAbort, { once: true });
  });
}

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

export interface AgentServiceMatchers {
  byMemo: Map<string, AgentDemoServiceId>;
  byPrice: Map<number, AgentDemoServiceId>;
}

export async function createAgentServiceMatchers(): Promise<AgentServiceMatchers> {
  const encoder = new TextEncoder();
  const byMemo = new Map(await Promise.all(AGENT_DEMO_SERVICES.map(async service => {
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode('AI-BORA:' + service.id));
    return [toBase64(new Uint8Array(digest)), service.id] as const;
  })));
  // x402 memos include the order id, so their hash cannot be matched without
  // the preimage. Match native XLM payment amounts against the explicit
  // on-chain `xlmPrice`, never a display-only fiat/USDC equivalent.
  const byPrice = new Map<number, AgentDemoServiceId>(
    AGENT_DEMO_SERVICES.map(service => [Number(service.xlmPrice), service.id] as [number, AgentDemoServiceId]),
  );
  return { byMemo, byPrice };
}

export function resolveAgentServiceId(
  amount: string,
  assetType: string | null | undefined,
  memoType: string | null | undefined,
  memo: string | null | undefined,
  matchers: AgentServiceMatchers,
): AgentDemoServiceId | null {
  if (memoType === 'hash' && memo) {
    const legacyServiceId = matchers.byMemo.get(memo);
    if (legacyServiceId) return legacyServiceId;
  }
  if (assetType !== 'native') return null;
  const numericAmount = Number.parseFloat(amount);
  if (!Number.isFinite(numericAmount)) return null;
  return matchers.byPrice.get(numericAmount) ?? null;
}

export async function fetchVendorPayments(limit = 8, externalSignal?: AbortSignal): Promise<VendorPayment[]> {
  if (!VENDOR_PUBLIC) throw new Error('Set VITE_VENDOR_PUBLIC to load vendor payments.');
  const guard = createNetworkGuard(externalSignal);
  try {
    guard.throwIfAborted();
    const url = HORIZON_URL + '/accounts/' + VENDOR_PUBLIC + '/payments?order=desc&limit=' + (limit * 2) + '&join=transactions';
    const res = await guard.wait(fetch(url, { signal: guard.signal }));
    if (!res.ok) throw new Error('Horizon returned ' + res.status);
    const data = await guard.wait(res.json());
    const records: any[] = data?._embedded?.records ?? [];
    const matchers = await guard.wait(createAgentServiceMatchers());
    return records
      .filter(r =>
        PAYMENT_OPERATION_TYPES.has(r.type)
        && r.to === VENDOR_PUBLIC
        && r.transaction_successful !== false,
      )
      .slice(0, limit)
      .map(r => {
        const amount = String(parseFloat(r.amount));
        return {
          id: r.id,
          from: r.from,
          amount,
          asset: r.asset_type === 'native' ? 'XLM' : r.asset_code,
          createdAt: r.created_at,
          txHash: r.transaction_hash,
          serviceId: resolveAgentServiceId(
            String(r.amount),
            r.asset_type,
            r.transaction?.memo_type,
            r.transaction?.memo,
            matchers,
          ),
        };
      });
  } catch (error) {
    if (error instanceof DemoAbortError) throw error;
    if (guard.signal.aborted) throw guard.abortError();
    throw error;
  } finally {
    guard.dispose();
  }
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
  asset: string;
  destination: string;
  orderId: string;
  serviceId: AgentDemoServiceId;
  serviceLabel: string;
  serviceOutput: string;
  exchangeLog: string[];
  serviceResponse: unknown;
}

export type ProgressStep = 'request' | 'wallet' | 'fund' | 'pay' | 'confirm';
export type ProgressFn = (step: ProgressStep, message: string, exchangeLog?: string[]) => void;

export interface RunAgentPaymentOptions {
  signal?: AbortSignal;
}

function apiBase(): string {
  return (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
}

function x402Url(serviceId: string): string {
  return `${apiBase()}/api/x402/${encodeURIComponent(serviceId)}`;
}

async function responseError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string') {
      return (body as { error: string }).error;
    }
  } catch {
    // Non-JSON error body; fall back to the status text.
  }
  return res.statusText || 'Request failed';
}

async function x402Fetch<T>(
  url: string,
  init: RequestInit,
  externalSignal: AbortSignal | undefined,
  handle: (res: Response, guard: NetworkGuard) => Promise<T> | T,
): Promise<T> {
  const guard = createNetworkGuard(externalSignal);
  try {
    let res: Response;
    try {
      res = await guard.wait(fetch(url, { ...init, signal: guard.signal }));
    } catch (error) {
      if (error instanceof DemoAbortError) throw error;
      if (guard.signal.aborted) throw guard.abortError();
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Could not reach the x402 API at ${url}. Make sure the backend is running ` +
        `(npm --prefix back run dev) and VITE_API_URL points to the right origin. (${detail})`,
      );
    }
    const result = await guard.wait(Promise.resolve().then(() => handle(res, guard)));
    guard.throwIfAborted();
    return result;
  } finally {
    guard.dispose();
  }
}

function requiredHeader(res: Response, name: string): string {
  const value = res.headers.get(name)?.trim();
  if (!value) throw new Error(`x402 402 response is missing the ${name} header.`);
  return value;
}

function extractServiceOutput(data: unknown): string {
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>;
    if (typeof record.output === 'string' && record.output.trim()) return record.output;
    for (const key of ['brief', 'script', 'agreement'] as const) {
      const value = record[key];
      if (typeof value === 'string' && value.trim()) return value;
    }
    if (record.content && typeof record.content === 'object') {
      const content = record.content as Record<string, unknown>;
      for (const key of ['brief', 'script', 'agreement', 'output', 'body']) {
        const value = content[key];
        if (typeof value === 'string' && value.trim()) return value;
      }
    }
  }
  throw new Error('x402 service response did not include delivered service content.');
}

export async function runAgentPayment(
  serviceId: AgentDemoServiceId,
  onProgress: ProgressFn,
  options: RunAgentPaymentOptions = {},
): Promise<AgentRunResult> {
  const externalSignal = options.signal;
  const throwIfCancelled = () => {
    if (externalSignal?.aborted) throw new DemoAbortError('cancelled');
  };
  throwIfCancelled();
  assertTestnet('The browser x402 agent demo');
  const service = AGENT_DEMO_SERVICES.find(s => s.id === serviceId)!;
  const requestUrl = x402Url(serviceId);
  const exchangeLog: string[] = [];
  const snapshot = () => [...exchangeLog];

  onProgress('request', 'Requesting ' + requestUrl + ' to discover x402 payment requirements…');
  exchangeLog.push(`→ GET ${requestUrl}`);
  onProgress('request', `→ GET ${requestUrl}`, snapshot());

  const challengeHeaders = await x402Fetch(
    requestUrl,
    { method: 'GET', headers: { Accept: 'application/json' } },
    externalSignal,
    async (res, guard) => {
      if (res.status !== 402) {
        const detail = await responseError(res);
        guard.throwIfAborted();
        throw new Error(`Expected HTTP 402 Payment Required from the x402 service, got HTTP ${res.status}: ${detail}`);
      }
      return {
        amount: requiredHeader(res, 'X-Payment-Amount'),
        asset: requiredHeader(res, 'X-Payment-Asset'),
        destination: requiredHeader(res, 'X-Payment-Destination'),
        memoHashHex: requiredHeader(res, 'X-Payment-Memo-Hash').toLowerCase(),
        orderId: requiredHeader(res, 'X-Payment-Order-Id'),
      };
    },
  );
  const { amount, asset, destination, memoHashHex, orderId } = challengeHeaders;

  if (asset.toUpperCase() !== 'XLM') {
    throw new Error(`Unsupported x402 payment asset "${asset}". This agent only pays XLM.`);
  }
  if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) {
    throw new Error(`The x402 service returned an invalid X-Payment-Amount header: "${amount}".`);
  }
  if (!/^[0-9a-f]{64}$/.test(memoHashHex)) {
    throw new Error(`The x402 service returned an invalid X-Payment-Memo-Hash header: "${memoHashHex}".`);
  }
  if (!UUID_V4.test(orderId)) {
    throw new Error(`The x402 service returned an invalid X-Payment-Order-Id header: "${orderId}".`);
  }

  exchangeLog.push('← 402 Payment Required');
  exchangeLog.push(`   X-Payment-Amount: ${amount}`);
  exchangeLog.push(`   X-Payment-Asset: ${asset}`);
  exchangeLog.push(`   X-Payment-Destination: ${destination}`);
  exchangeLog.push(`   X-Payment-Memo-Hash: ${memoHashHex}`);
  exchangeLog.push(`   X-Payment-Order-Id: ${orderId}`);
  onProgress('request', '← 402 Payment Required — payment requirements received.', snapshot());
  throwIfCancelled();

  const {
    Address, Asset, BASE_FEE, Contract, Horizon, Keypair, Memo, Operation, StrKey,
    TransactionBuilder, nativeToScVal, rpc,
  } = await import('@stellar/stellar-sdk');
  throwIfCancelled();
  if (!StrKey.isValidEd25519PublicKey(destination)) {
    throw new Error(`The x402 service returned an invalid payment destination: "${destination}".`);
  }
  const memoBytes = Buffer.from(memoHashHex, 'hex');
  const horizon = new Horizon.Server(HORIZON_URL);
  horizon.httpClient.defaults.timeout = NETWORK_TIMEOUT_MS;
  const horizonCall = <T,>(operation: () => Promise<T>) =>
    guardedSdkCall(externalSignal, horizon.httpClient, operation);

  onProgress('wallet', 'Creating a temporary agent wallet in your browser…', snapshot());
  const agent = Keypair.random();
  onProgress('wallet', 'Agent wallet created: ' + agent.publicKey(), snapshot());

  const friendbotUrl = getFriendbotUrl(agent.publicKey());
  onProgress('fund', 'Funding the agent wallet with Friendbot (testnet XLM)…', snapshot());
  const friendbotGuard = createNetworkGuard(externalSignal);
  let fb: Response;
  try {
    fb = await friendbotGuard.wait(fetch(friendbotUrl, { signal: friendbotGuard.signal }));
  } catch (error) {
    if (error instanceof DemoAbortError) throw error;
    if (friendbotGuard.signal.aborted) throw friendbotGuard.abortError();
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not reach Friendbot to fund the agent wallet. (${detail})`);
  } finally {
    friendbotGuard.dispose();
  }
  throwIfCancelled();
  if (!fb.ok) {
    throw new Error('Friendbot could not fund the agent wallet (HTTP ' + fb.status + '). Try again in a minute.');
  }
  let account = await horizonCall(() => horizon.loadAccount(agent.publicKey()));
  throwIfCancelled();
  const fundedBalance = (account.balances as any[]).find(b => b.asset_type === 'native')?.balance ?? '';
  onProgress('fund', `Wallet funded with ${fundedBalance || amount} XLM via Friendbot.`, snapshot());

  // Register the temporary agent in AgentRegistry before paying. If the
  // deployed contract predates the ID-based registry ABI, continue with the
  // payment and surface the registration result in the exchange log.
  try {
    const registryServer = new rpc.Server(SOROBAN_RPC_URL, { timeout: NETWORK_TIMEOUT_MS });
    registryServer.httpClient.defaults.timeout = NETWORK_TIMEOUT_MS;
    const registryCall = <T,>(operation: () => Promise<T>) =>
      guardedSdkCall(externalSignal, registryServer.httpClient, operation);
    const registrySource = await registryCall(() => registryServer.getAccount(agent.publicKey()));
    throwIfCancelled();
    const metadataDigest = await crypto.subtle.digest(
      'SHA-256', new TextEncoder().encode(`AI-BORA:agent:${agent.publicKey()}`),
    );
    throwIfCancelled();
    const agentId = `demo-${agent.publicKey().slice(1, 13)}`;
    const registry = new Contract(CONTRACT_IDS.AGENT_REGISTRY);
    const registryTx = new TransactionBuilder(registrySource, {
      fee: '1000000', networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(registry.call(
        'register_agent',
        new Address(agent.publicKey()).toScVal(),
        nativeToScVal(agentId, { type: 'string' }),
        nativeToScVal(Buffer.from(metadataDigest), { type: 'bytes' }),
      ))
      .setTimeout(60)
      .build();
    const preparedRegistration = await registryCall(() => registryServer.prepareTransaction(registryTx));
    throwIfCancelled();
    preparedRegistration.sign(agent);
    const submittedRegistration = await registryCall(() => registryServer.sendTransaction(preparedRegistration));
    throwIfCancelled();
    if (submittedRegistration.status === 'ERROR') throw new Error('RPC rejected registration');
    exchangeLog.push(`→ AgentRegistry.register_agent(owner=${agent.publicKey().slice(0, 8)}…, id=${agentId})`);
    exchangeLog.push(`   TX: ${submittedRegistration.hash}`);
    let registered = false;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await abortableDelay(1200, externalSignal);
      const status = await registryCall(() => registryServer.getTransaction(submittedRegistration.hash));
      if (status.status === 'SUCCESS') { registered = true; break; }
      if (status.status === 'FAILED') throw new Error('Registration failed on-chain');
    }
    exchangeLog.push(registered ? '   AgentRegistry: registered' : '   AgentRegistry: registration pending');
    onProgress('fund', registered
      ? `Agent registered in AgentRegistry (${agentId}).`
      : 'Agent registration submitted to AgentRegistry.', snapshot());
    // Registration consumed the account sequence number; reload before paying.
    account = await horizonCall(() => horizon.loadAccount(agent.publicKey()));
    throwIfCancelled();
  } catch (error) {
    if (error instanceof DemoAbortError) throw error;
    if (externalSignal?.aborted) throw new DemoAbortError('cancelled');
    const detail = error instanceof Error ? error.message : String(error);
    exchangeLog.push(`   AgentRegistry registration skipped: ${detail}`);
  }

  onProgress(
    'pay',
    `Signing ${amount} XLM payment to ${destination} with memo hash ${memoHashHex}…`,
    snapshot(),
  );
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(Operation.payment({ destination, asset: Asset.native(), amount }))
    .addMemo(Memo.hash(memoBytes))
    .setTimeout(120)
    .build();
  tx.sign(agent);

  let submit;
  try {
    submit = await horizonCall(() => horizon.submitTransaction(tx));
  } catch (err: any) {
    if (err instanceof DemoAbortError) throw err;
    if (externalSignal?.aborted) throw new DemoAbortError('cancelled');
    const codes = err?.response?.data?.extras?.result_codes;
    throw new Error('Stellar rejected the payment' + (codes ? ': ' + JSON.stringify(codes) : '') + '.');
  }

  exchangeLog.push('→ [Stellar payment submitted]');
  exchangeLog.push(`   TX: ${submit.hash}`);
  exchangeLog.push(`   Ledger: ${submit.ledger}`);
  throwIfCancelled();

  onProgress('confirm', 'Reading the confirmed transaction back from Stellar…', snapshot());
  const record = await horizonCall(() => horizon.transactions().transaction(submit.hash).call());
  throwIfCancelled();
  const expectedMemoBase64 = toBase64(new Uint8Array(memoBytes));

  exchangeLog.push(`→ GET ${requestUrl}`);
  exchangeLog.push(`   X-Payment: ${submit.hash}`);
  exchangeLog.push(`   X-Payment-Order-Id: ${orderId}`);
  onProgress('confirm', 'Payment confirmed; retrying the x402 request with X-Payment proof…', snapshot());

  const delivered = await x402Fetch(
    requestUrl,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Payment': submit.hash,
        'X-Payment-Order-Id': orderId,
      },
    },
    externalSignal,
    async (res, guard) => {
      if (!res.ok) {
        exchangeLog.push(`← ${res.status} ${res.statusText || 'Error'}`);
        onProgress('confirm', `← ${res.status} ${res.statusText || 'Error'} — service not delivered.`, snapshot());
        const detail = await responseError(res);
        guard.throwIfAborted();
        throw new Error(`x402 service rejected the payment proof (HTTP ${res.status}): ${detail}`);
      }
      exchangeLog.push(`← ${res.status} ${res.statusText || 'OK'}`);
      exchangeLog.push('   Content-Type: application/json');
      let serviceResponse: unknown;
      try {
        serviceResponse = await res.json();
      } catch {
        if (guard.signal.aborted) throw guard.abortError();
        serviceResponse = null;
      }
      if (!serviceResponse) {
        throw new Error('The x402 service returned an invalid JSON response.');
      }
      const serviceOutput = extractServiceOutput(serviceResponse);
      guard.throwIfAborted();
      return { serviceResponse, serviceOutput };
    },
  );
  const { serviceResponse, serviceOutput } = delivered;
  throwIfCancelled();
  onProgress('confirm', '← 200 OK — service content delivered.', snapshot());

  return {
    agentPublic: agent.publicKey(),
    fundedBalance,
    txHash: submit.hash,
    ledger: submit.ledger,
    createdAt: record.created_at,
    memoBase64: record.memo ?? '',
    memoMatches: record.memo_type === 'hash' && record.memo === expectedMemoBase64,
    amount,
    asset: asset.toUpperCase(),
    destination,
    orderId,
    serviceId: service.id,
    serviceLabel: service.label,
    serviceOutput,
    exchangeLog: snapshot(),
    serviceResponse,
  };
}
