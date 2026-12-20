import { createHash } from 'node:crypto';
import 'dotenv/config';
import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Memo,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
} from '@stellar/stellar-sdk';

type StellarNetwork = 'testnet' | 'mainnet';

const DEFAULT_SERVICE = 'marketing-plan';
const FRIENDBOT_URL = 'https://friendbot.stellar.org';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const USAGE = [
  'Usage: npm --prefix ai start -- <service-id>',
  '',
  'Services: marketing-plan (alias: marketing-brief), sales-script, contract-draft',
  `Default service: ${DEFAULT_SERVICE}`,
  '',
  'Environment:',
  '  STELLAR_NETWORK   testnet (default) or mainnet',
  '  CLIENT_SECRET     required on mainnet; optional funded signer on testnet',
  '  VENDOR_PUBLIC     optional expected vendor address (checked against X-Payment-Destination)',
  '  API_URL           AI BORA backend origin (default http://localhost:3001)',
].join('\n');

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPlaceholder(value: string | undefined): boolean {
  return !value || value.startsWith('YOUR_');
}

function parseNetwork(): StellarNetwork {
  const raw = (process.env.STELLAR_NETWORK ?? '').trim().toLowerCase();
  if (!raw || raw === 'testnet') return 'testnet';
  if (raw === 'mainnet') return 'mainnet';
  throw new Error(`Invalid STELLAR_NETWORK "${process.env.STELLAR_NETWORK}". Expected "testnet" or "mainnet".`);
}

function assertTestnet(network: StellarNetwork, action: string): void {
  if (network === 'mainnet') {
    throw new Error(`${action} is only available on Stellar testnet (STELLAR_NETWORK=mainnet).`);
  }
}

function friendbotUrl(network: StellarNetwork, publicKey: string): string {
  assertTestnet(network, 'Friendbot funding');
  return `${FRIENDBOT_URL}?addr=${encodeURIComponent(publicKey)}`;
}

interface AgentConfig {
  network: StellarNetwork;
  horizon: Horizon.Server;
  networkPassphrase: string;
  apiUrl: URL;
  payer: Keypair;
  ephemeral: boolean;
  expectedVendor?: string;
}

function readConfiguration(serviceId: string): AgentConfig {
  const network = parseNetwork();
  const isMainnet = network === 'mainnet';

  const configuredSecret = process.env.CLIENT_SECRET?.trim();
  let payer: Keypair;
  let ephemeral = false;
  if (!isPlaceholder(configuredSecret)) {
    if (!StrKey.isValidEd25519SecretSeed(configuredSecret!)) {
      throw new Error('CLIENT_SECRET must be a valid Stellar secret seed.');
    }
    payer = Keypair.fromSecret(configuredSecret!);
  } else if (isMainnet) {
    throw new Error('CLIENT_SECRET is required on Stellar mainnet (STELLAR_NETWORK=mainnet).');
  } else {
    payer = Keypair.random();
    ephemeral = true;
  }

  const vendorRaw = process.env.VENDOR_PUBLIC?.trim();
  let expectedVendor: string | undefined;
  if (!isPlaceholder(vendorRaw)) {
    if (!StrKey.isValidEd25519PublicKey(vendorRaw!)) {
      throw new Error('VENDOR_PUBLIC must be a valid Stellar public key.');
    }
    expectedVendor = vendorRaw;
  }

  const apiUrlRaw = process.env.API_URL?.trim() || 'http://localhost:3001';
  let apiUrl: URL;
  try {
    apiUrl = new URL(apiUrlRaw);
  } catch {
    throw new Error(`API_URL must be a valid URL (received "${apiUrlRaw}").`);
  }
  if (apiUrl.protocol !== 'https:' && apiUrl.protocol !== 'http:') {
    throw new Error('API_URL must use HTTP or HTTPS.');
  }

  const horizon = new Horizon.Server(
    isMainnet ? 'https://horizon.stellar.org' : 'https://horizon-testnet.stellar.org',
  );
  const networkPassphrase = isMainnet ? Networks.PUBLIC : Networks.TESTNET;
  if (!serviceId) throw new Error('A service id is required.');
  return { network, horizon, networkPassphrase, apiUrl, payer, ephemeral, expectedVendor };
}

async function readError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string') {
      return (body as { error: string }).error;
    }
  } catch {
    // Ignore non-JSON error bodies.
  }
  return res.statusText || 'Request failed';
}

async function apiFetch(url: URL, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  } catch (error) {
    throw new Error(
      `Could not reach the AI BORA API at ${url.origin}. Start the backend ` +
      `(npm --prefix back run dev) or check API_URL. (${errorMessage(error)})`,
    );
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
  throw new Error('The x402 service response did not include delivered service content.');
}

type HorizonAccount = Awaited<ReturnType<Horizon.Server['loadAccount']>>;

async function loadAccountWithRetry(config: AgentConfig): Promise<HorizonAccount> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 15; attempt++) {
    try {
      return await config.horizon.loadAccount(config.payer.publicKey());
    } catch (error) {
      lastError = error;
      await sleep(1000);
    }
  }
  throw new Error(`Could not load the funded agent account: ${errorMessage(lastError)}`);
}

async function fundViaFriendbot(config: AgentConfig): Promise<void> {
  const url = friendbotUrl(config.network, config.payer.publicKey());
  const response = await fetch(url);
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Friendbot could not fund the agent wallet (HTTP ${response.status}). ${detail.slice(0, 200)}`.trim());
  }
}

async function ensureAccount(config: AgentConfig): Promise<HorizonAccount> {
  if (config.ephemeral) {
    console.log('💰 Funding via Friendbot...');
    await fundViaFriendbot(config);
    console.log('💰 Funded via Friendbot');
    return loadAccountWithRetry(config);
  }

  try {
    return await config.horizon.loadAccount(config.payer.publicKey());
  } catch (error) {
    if (config.network === 'mainnet') {
      throw new Error(`Account ${config.payer.publicKey()} is not funded on Stellar mainnet: ${errorMessage(error)}`);
    }
    console.log('💰 Funding via Friendbot...');
    await fundViaFriendbot(config);
    console.log('💰 Funded via Friendbot');
    return loadAccountWithRetry(config);
  }
}

async function runAgent(serviceId: string, config: AgentConfig): Promise<void> {
  const url = new URL('/api/x402/' + encodeURIComponent(serviceId), config.apiUrl);
  console.log('🤖 AI BORA Agent starting...');
  console.log(`🌐 Network: ${config.network === 'mainnet' ? 'Stellar Mainnet' : 'Stellar Testnet'}`);
  console.log(`→ GET ${url.toString()}`);

  const challenge = await apiFetch(url, { method: 'GET', headers: { Accept: 'application/json' } });
  if (challenge.status !== 402) {
    const detail = await readError(challenge);
    throw new Error(`Expected HTTP 402 Payment Required from ${url}, got HTTP ${challenge.status}: ${detail}`);
  }

  const challengeBody = await challenge.json().catch(() => null) as Record<string, unknown> | null;
  const amount = requiredHeader(challenge, 'X-Payment-Amount');
  const asset = requiredHeader(challenge, 'X-Payment-Asset');
  const destination = requiredHeader(challenge, 'X-Payment-Destination');
  const memoHash = requiredHeader(challenge, 'X-Payment-Memo-Hash').toLowerCase();
  const orderId = requiredHeader(challenge, 'X-Payment-Order-Id');

  if (asset.toUpperCase() !== 'XLM') {
    throw new Error(`Unsupported x402 payment asset "${asset}". This agent only pays XLM.`);
  }
  if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) {
    throw new Error(`Invalid X-Payment-Amount header: "${amount}".`);
  }
  if (!StrKey.isValidEd25519PublicKey(destination)) {
    throw new Error(`Invalid X-Payment-Destination header: "${destination}".`);
  }
  if (!UUID_V4.test(orderId)) {
    throw new Error(`Invalid X-Payment-Order-Id header: "${orderId}".`);
  }
  if (!/^[0-9a-f]{64}$/.test(memoHash)) {
    throw new Error(`Invalid X-Payment-Memo-Hash header: "${memoHash}".`);
  }
  if (config.expectedVendor && destination !== config.expectedVendor) {
    throw new Error('X-Payment-Destination does not match VENDOR_PUBLIC.');
  }

  const canonicalService = typeof challengeBody?.service === 'string'
    ? challengeBody.service
    : typeof challengeBody?.serviceId === 'string'
      ? challengeBody.serviceId
      : serviceId;
  const expectedMemoHash = createHash('sha256')
    .update(`AI-BORA:${canonicalService}:${orderId}`)
    .digest('hex');
  if (memoHash !== expectedMemoHash) {
    throw new Error(`X-Payment-Memo-Hash does not match AI-BORA:${canonicalService}:${orderId}.`);
  }
  const memoBytes = Buffer.from(memoHash, 'hex');

  console.log('← 402 Payment Required');
  console.log(`   X-Payment-Amount: ${amount}`);
  console.log(`   X-Payment-Asset: ${asset}`);
  console.log(`   X-Payment-Destination: ${destination}`);
  console.log(`   X-Payment-Memo-Hash: ${memoHash}`);
  console.log(`   X-Payment-Order-Id: ${orderId}`);
  console.log(`📝 Service: ${canonicalService} (${amount} ${asset.toUpperCase()})`);

  console.log(`🔑 Agent wallet: ${config.payer.publicKey()}${config.ephemeral ? ' (temporary keypair)' : ''}`);
  const account = await ensureAccount(config);

  console.log('📤 Sending payment...');
  const transaction = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(Operation.payment({ destination, asset: Asset.native(), amount }))
    .addMemo(Memo.hash(memoBytes))
    .setTimeout(120)
    .build();
  transaction.sign(config.payer);

  let submitted;
  try {
    submitted = await config.horizon.submitTransaction(transaction);
  } catch (error: any) {
    const codes = error?.response?.data?.extras?.result_codes;
    throw new Error(`Stellar rejected the payment${codes ? ': ' + JSON.stringify(codes) : ''}.`);
  }

  console.log(`   TX: ${submitted.hash}`);
  const record = await config.horizon.transactions().transaction(submitted.hash).call();
  if (record.successful === false) {
    throw new Error(`Transaction ${submitted.hash} was not successful on Stellar.`);
  }
  const expectedMemoBase64 = memoBytes.toString('base64');
  if (record.memo_type !== 'hash' || record.memo !== expectedMemoBase64) {
    throw new Error('Confirmed transaction memo does not match the order.');
  }
  const ledger = submitted.ledger;
  console.log(`   Confirmed in ledger ${ledger ?? 'unknown'}`);

  console.log(`→ GET ${url.toString()}`);
  console.log(`   X-Payment: ${submitted.hash}`);
  console.log(`   X-Payment-Order-Id: ${orderId}`);
  const delivered = await apiFetch(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'X-Payment': submitted.hash,
      'X-Payment-Order-Id': orderId,
    },
  });
  if (!delivered.ok) {
    const detail = await readError(delivered);
    throw new Error(`x402 service rejected the payment proof (HTTP ${delivered.status}): ${detail}`);
  }
  console.log('← 200 OK');
  const body = await delivered.json().catch(() => null);
  const output = extractServiceOutput(body);
  console.log('\n✅ Service delivered:\n');
  console.log(output);
}

async function main(): Promise<void> {
  const arg = process.argv[2]?.trim();
  if (arg === '--help' || arg === '-h') {
    console.log(USAGE);
    return;
  }
  const serviceId = arg || DEFAULT_SERVICE;
  const config = readConfiguration(serviceId);
  await runAgent(serviceId, config);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Agent payment failed.');
  process.exitCode = 1;
});
