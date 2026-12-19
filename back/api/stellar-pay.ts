import { randomUUID } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import type * as StellarSdk from '@stellar/stellar-sdk';
import { FieldValue, type DocumentData, type DocumentSnapshot } from 'firebase-admin/firestore';
import { getFirebaseAdminDb } from './_lib/firebaseAdmin.js';
import { memoDocumentId, paymentMemo } from './_lib/memoVerification.js';
import { verifySplitDeployment } from './_lib/splitDeployment.js';
import { registerPollarUser, isPollarConfigured } from '../services/pollar.js';
import { applyCors, checkRateLimit, checkSharedRateLimit, requireJsonBody, verifyFirebaseIdToken, type VerifiedSession } from './_lib/security.js';
import {
  convertEurToUsdcStroops,
  EXCHANGE_RATE_MAX_DRIFT,
  fetchEurUsdRate,
  type ExchangeRateQuote,
} from './_lib/exchangeRate.js';
import {
  NETWORK,
  NETWORK_PASSPHRASE,
  HORIZON_URL,
  SOROBAN_RPC_URL as RPC_URL,
  USDC_ISSUER,
  explorerTxUrl,
  resolveStellarConfig,
  validateStellarNetworkConfig,
} from './_lib/stellarNetwork.js';

// Rate limit: payments move real funds. 10/min per IP is generous for
// legitimate clients and caps abuse of the endpoint.
const RATE_LIMIT = { name: 'stellar-pay', limit: 10, windowMs: 60_000 } as const;

const VENDOR_SECRET = process.env.VENDOR_SECRET;
const VENDOR_PUBLIC = process.env.VENDOR_PUBLIC;
// Read contract IDs through the shared resolver so malformed environment
// overrides fail before any RPC/Horizon call (and so tests can swap env before
// importing a fresh handler instance).
const STELLAR_CONFIG = resolveStellarConfig(process.env, { requireMainnetReady: false });
const PAYMENT_SPLITTER_CONTRACT = STELLAR_CONFIG.paymentSplitterContract;
const USDC_CONTRACT_ID = STELLAR_CONFIG.usdcContractId;

const SPLIT_JOBS = 'invoice_split_jobs';
const SPLIT_LEASE_MS = 30_000;
const SPLIT_RESUBMIT_MS = 10_000;
const MAX_SPLIT_ATTEMPTS = 3;
const SPLIT_MAX_LEDGERS = 24;
const SPLIT_TIMEOUT_SECONDS = 120;

type SplitAttempt = {
  txHash: string;
  envelope: string;
  minLedger: number;
  maxLedger: number;
  expiresAt: number;
  nextSubmissionAt: number;
};

type SplitJob = {
  depositHash: string;
  vendor: string;
  contractId: string;
  tokenContractId: string;
  amountStroops: number;
  collaboratorAddress: string | null;
  collaboratorExternalId: string;
  collaboratorEmail: string | null;
  payerAddress?: string;
  attempts: number;
  destination?: { address: string; pollar: boolean };
  attempt?: SplitAttempt;
  lease?: { id: string; expiresAt: number };
};

function isContractId(value: string | undefined | null): value is string {
  return !!value && /^C[A-Z2-7]{55}$/.test(value);
}

function isAccountId(value: unknown): value is string {
  return typeof value === 'string' && /^G[A-Z2-7]{55}$/.test(value);
}

type PreparedContractCall = {
  transaction: StellarSdk.Transaction;
  txHash: string;
  expiresAt: number;
  minLedger: number;
  maxLedger: number;
};

async function prepareSignedContractCall(
  server: StellarSdk.rpc.Server,
  signer: StellarSdk.Keypair,
  vendor: string,
  operation: StellarSdk.xdr.Operation,
  label: string,
): Promise<PreparedContractCall> {
  const StellarSdk = await import('@stellar/stellar-sdk');
  const [account, ledger] = await Promise.all([server.getAccount(vendor), server.getLatestLedger()]);
  const minLedger = ledger.sequence;
  const maxLedger = minLedger + SPLIT_MAX_LEDGERS;
  if (!Number.isSafeInteger(minLedger) || minLedger <= 0 || maxLedger > 0xffffffff) {
    throw new Error('RPC returned an invalid ledger');
  }
  const tx = new StellarSdk.TransactionBuilder(account, {
    fee: '1000000',
    networkPassphrase: NETWORK_PASSPHRASE,
  }).addOperation(operation)
    .setLedgerbounds(minLedger, maxLedger)
    .setTimeout(SPLIT_TIMEOUT_SECONDS)
    .build();

  const prepared = await server.prepareTransaction(tx);
  if (!(prepared instanceof StellarSdk.Transaction)) {
    throw new Error(`Prepared ${label} is not a standard transaction`);
  }
  const expiresAt = Number(prepared.timeBounds?.maxTime);
  if (prepared.ledgerBounds?.minLedger !== minLedger ||
      prepared.ledgerBounds?.maxLedger !== maxLedger ||
      !Number.isSafeInteger(expiresAt) || expiresAt <= 0) {
    throw new Error(`Prepared ${label} lost its expiration bounds`);
  }
  prepared.sign(signer);
  return {
    transaction: prepared,
    txHash: Buffer.from(prepared.hash()).toString('hex'),
    expiresAt,
    minLedger,
    maxLedger,
  };
}

async function prepareSplit(
  server: StellarSdk.rpc.Server,
  job: SplitJob,
  invoiceId: string,
  destination: NonNullable<SplitJob['destination']>,
): Promise<SplitAttempt> {
  if (!VENDOR_SECRET) throw new Error('Split signer is not configured');
  const StellarSdk = await import('@stellar/stellar-sdk');
  const signer = StellarSdk.Keypair.fromSecret(VENDOR_SECRET);
  if (signer.publicKey() !== job.vendor) throw new Error('Split signer differs from the recorded vendor');

  const contract = new StellarSdk.Contract(job.contractId);
  let operation: StellarSdk.xdr.Operation;
  if (job.payerAddress !== undefined) {
    if (!isAccountId(job.payerAddress)) throw new Error('Stored escrow payer address is invalid');
    operation = contract.call(
      'record_received_and_split',
      new StellarSdk.Address(job.vendor).toScVal(),
      StellarSdk.nativeToScVal(invoiceId, { type: 'string' }),
      StellarSdk.nativeToScVal(BigInt(job.amountStroops), { type: 'i128' }),
      new StellarSdk.Address(job.tokenContractId).toScVal(),
      new StellarSdk.Address(job.vendor).toScVal(),
      new StellarSdk.Address(destination.address).toScVal(),
      new StellarSdk.Address(job.payerAddress).toScVal(),
    );
  } else {
    // Legacy jobs created before escrow deposits were sent to the contract.
    operation = contract.call(
      'create_and_execute_split',
      new StellarSdk.Address(job.vendor).toScVal(),
      StellarSdk.nativeToScVal(invoiceId, { type: 'string' }),
      StellarSdk.nativeToScVal(BigInt(job.amountStroops), { type: 'i128' }),
      new StellarSdk.Address(job.tokenContractId).toScVal(),
      new StellarSdk.Address(job.vendor).toScVal(),
      new StellarSdk.Address(destination.address).toScVal(),
    );
  }
  const prepared = await prepareSignedContractCall(server, signer, job.vendor, operation, 'split');
  return {
    txHash: prepared.txHash,
    envelope: prepared.transaction.toXDR(),
    minLedger: prepared.minLedger,
    maxLedger: prepared.maxLedger,
    expiresAt: prepared.expiresAt,
    nextSubmissionAt: 0,
  };
}

async function invokeAdminContract(
  server: StellarSdk.rpc.Server,
  signer: StellarSdk.Keypair,
  vendor: string,
  contractId: string,
  functionName: string,
  args: StellarSdk.xdr.ScVal[],
  label: string,
): Promise<string> {
  const StellarSdk = await import('@stellar/stellar-sdk');
  const contract = new StellarSdk.Contract(contractId);
  const operation = contract.call(functionName, ...args);
  const prepared = await prepareSignedContractCall(server, signer, vendor, operation, label);
  const sent = await server.sendTransaction(prepared.transaction);
  if (sent.status === 'ERROR') throw new Error(`RPC rejected the ${label} transaction`);
  for (let poll = 0; poll < 8; poll += 1) {
    const result = await server.getTransaction(prepared.txHash);
    if (result.status === 'SUCCESS') return prepared.txHash;
    if (result.status === 'FAILED') throw new Error(`The ${label} transaction failed on-chain`);
    if (poll < 7) await new Promise(resolve => setTimeout(resolve, 1500));
  }
  throw new Error(`The ${label} transaction is still pending; check its status before retrying`);
}

async function optionStringFromScVal(value: StellarSdk.xdr.ScVal | undefined): Promise<string | null> {
  if (!value) return null;
  if ((value as { switch?: () => { name?: string } }).switch?.().name === 'scvVoid') return null;
  const sdk = await import('@stellar/stellar-sdk');
  const native = sdk.scValToNative(value);
  if (native == null) return null;
  if (typeof native === 'string') return native;
  if (Array.isArray(native)) return native.length ? String(native[0]) : null;
  return String(native);
}

async function readContractPaymentStatus(
  server: StellarSdk.rpc.Server,
  vendor: string,
  contractId: string,
  invoiceId: string,
): Promise<string | null> {
  const StellarSdk = await import('@stellar/stellar-sdk');
  const account = await server.getAccount(vendor);
  const contract = new StellarSdk.Contract(contractId);
  const tx = new StellarSdk.TransactionBuilder(account, {
    fee: '100',
    networkPassphrase: NETWORK_PASSPHRASE,
  }).addOperation(contract.call('get_status', StellarSdk.nativeToScVal(invoiceId, { type: 'string' })))
    .setTimeout(30)
    .build();
  const simulation = await server.simulateTransaction(tx) as {
    error?: unknown;
    result?: { retval?: StellarSdk.xdr.ScVal };
  };
  if (simulation.error) throw new Error(`Contract status simulation failed: ${String(simulation.error)}`);
  return await optionStringFromScVal(simulation.result?.retval);
}

// Lazily initialized to avoid loading stellar-sdk at module level (CJS→ESM conflict).
let _horizon: StellarSdk.Horizon.Server | undefined;
async function getHorizon(): Promise<StellarSdk.Horizon.Server> {
  if (!_horizon) {
    const { Horizon } = await import('@stellar/stellar-sdk');
    _horizon = new Horizon.Server(HORIZON_URL);
  }
  return _horizon;
}
const STROOPS = 10_000_000;

type Database = ReturnType<typeof getFirebaseAdminDb>;
type PaymentAttempt = {
  txHash: string;
  expiresAt: number;
  paymentLinkId: string | null;
  amountStroops: number;
  payerAddress?: string;
  splitConfig?: { vendor: string; contractId: string | null; tokenContractId: string | null };
};

async function checkoutSplitConfig(invoice: DocumentData, vendor: string): Promise<NonNullable<PaymentAttempt['splitConfig']> | null> {
  const contractId = PAYMENT_SPLITTER_CONTRACT;
  const tokenContractId = USDC_CONTRACT_ID;
  if (!VENDOR_SECRET || !isContractId(contractId) || !isContractId(tokenContractId) || !isAccountId(USDC_ISSUER)) {
    return null;
  }

  // A recorded wallet or configured Pollar account is needed before a split can be prepared.
  const hasCollaborator = !!(invoice.collaboratorAddress || invoice.collaboratorExternalId);
  if (hasCollaborator &&
      !isAccountId(invoice.collaboratorAddress) &&
      !(typeof invoice.collaboratorExternalId === 'string' && invoice.collaboratorExternalId && isPollarConfigured())) {
    return null;
  }
  const StellarSdk = await import('@stellar/stellar-sdk');
  try {
    if (StellarSdk.Keypair.fromSecret(VENDOR_SECRET).publicKey() !== vendor) return null;
  } catch {
    return null;
  }

  return await verifySplitDeployment({ vendor, contractId, tokenContractId, issuer: USDC_ISSUER })
    ? { vendor, contractId, tokenContractId }
    : null;
}

const SPLIT_UNAVAILABLE = {
  error: 'Escrow payments are temporarily unavailable. Try again later.',
  code: 'split_unavailable',
};

function isDocumentId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}

function ownsInvoice(session: VerifiedSession, invoice: DocumentData): boolean {
  return session.role === 'admin' ||
    (isDocumentId(invoice.clientId) &&
      (session.uid === invoice.clientId || session.uid === `client:${invoice.clientId}`));
}

function dateMillis(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') return Date.parse(value);
  if (value && typeof value === 'object' && 'toMillis' in value && typeof value.toMillis === 'function') {
    return value.toMillis();
  }
  return NaN;
}

class InvoicePaymentError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, message: string, code: string) {
    super(message);
    this.name = 'InvoicePaymentError';
    this.status = status;
    this.code = code;
  }
}

function hasValidServices(invoice: DocumentData): boolean {
  // Some invoices predate itemized services. Validate line items when present.
  return invoice.services === undefined ||
    (Array.isArray(invoice.services) && invoice.services.length > 0 &&
      invoice.services.every(service => service && typeof service.name === 'string' && service.name.trim() &&
        typeof service.price === 'number' && Number.isFinite(service.price) && service.price > 0));
}

function amountValueToStroops(value: unknown): number {
  const amount = typeof value === 'number' || typeof value === 'string'
    ? Math.round(Number(value) * STROOPS) : NaN;
  return Number.isSafeInteger(amount) && amount > 0 ? amount : NaN;
}

function amountInStroops(invoice: DocumentData): number {
  const amount = amountValueToStroops(invoice.totalAmount);
  if (!Number.isFinite(amount)) return NaN;
  if (!hasValidServices(invoice)) return NaN;
  return amount;
}

function positiveAmount(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function invoiceCurrency(invoice: DocumentData): 'EUR' | 'USD' {
  const raw = invoice.currency;
  if (raw === undefined || raw === null || raw === '') return 'USD';
  if (typeof raw === 'string') {
    const normalized = raw.trim().toUpperCase();
    if (normalized === 'EUR' || normalized === 'USD') return normalized;
  }
  throw new InvoicePaymentError(422, 'Invoice has an unsupported billing currency', 'invalid_currency');
}

type ResolvedInvoicePayment = {
  currency: 'EUR' | 'USD';
  billingAmount: number;
  amountUSDC: number;
  amountStroops: number;
  exchangeRate: number;
  rateTimestamp: string | null;
  rateSource: string | null;
};

async function resolveInvoicePayment(
  invoice: DocumentData,
  options: { verifyLiveRate: boolean },
): Promise<ResolvedInvoicePayment> {
  const currency = invoiceCurrency(invoice);

  if (currency === 'USD') {
    const amountStroops = amountInStroops(invoice);
    if (!Number.isFinite(amountStroops)) {
      throw new InvoicePaymentError(422, 'Invoice has invalid services or amount', 'invalid_amount');
    }
    const billingAmount = Number(invoice.totalAmount);
    const rateMillis = dateMillis(invoice.rateTimestamp);
    return {
      currency,
      billingAmount: Number.isFinite(billingAmount) ? billingAmount : amountStroops / STROOPS,
      amountUSDC: amountStroops / STROOPS,
      amountStroops,
      exchangeRate: 1,
      rateTimestamp: Number.isFinite(rateMillis) ? new Date(rateMillis).toISOString() : null,
      rateSource: typeof invoice.rateSource === 'string' && invoice.rateSource ? invoice.rateSource : null,
    };
  }

  if (!hasValidServices(invoice)) {
    throw new InvoicePaymentError(422, 'Invoice has invalid services or amount', 'invalid_amount');
  }
  const totalAmount = positiveAmount(invoice.totalAmount);
  const amountEUR = positiveAmount(invoice.amountEUR ?? invoice.totalAmount);
  if (!amountEUR || (totalAmount !== null && Math.abs(totalAmount - amountEUR) > 1e-9)) {
    throw new InvoicePaymentError(422, 'Invoice has an invalid EUR amount', 'invalid_amount');
  }
  const storedRate = positiveAmount(invoice.exchangeRate);
  const storedRateTimestamp = dateMillis(invoice.rateTimestamp);
  const storedAmountUSDC = positiveAmount(invoice.amountUSDC);
  if (!storedRate || !Number.isFinite(storedRateTimestamp) || !storedAmountUSDC) {
    throw new InvoicePaymentError(
      422,
      'Invoice is missing valid EUR/USD exchange rate data',
      'invalid_exchange_rate',
    );
  }
  let expectedStroops: number;
  try {
    expectedStroops = convertEurToUsdcStroops(amountEUR, storedRate);
  } catch {
    throw new InvoicePaymentError(422, 'Invoice has an invalid EUR/USD exchange rate', 'invalid_exchange_rate');
  }
  const storedStroops = Math.round(storedAmountUSDC * STROOPS);
  if (!Number.isSafeInteger(storedStroops) || storedStroops <= 0 ||
      Math.abs(storedStroops - expectedStroops) > 1) {
    throw new InvoicePaymentError(
      422,
      'Invoice stored USDC amount does not match its exchange rate',
      'invalid_exchange_rate',
    );
  }

  let rateSource = typeof invoice.rateSource === 'string' && invoice.rateSource
    ? invoice.rateSource : 'coinbase';
  if (options.verifyLiveRate) {
    let live: ExchangeRateQuote;
    try {
      live = await fetchEurUsdRate();
    } catch (error) {
      console.error('[StellarPay] Could not fetch live EUR/USD exchange rate', error);
      throw new InvoicePaymentError(
        503,
        'Could not verify the current EUR/USD exchange rate. Try again shortly.',
        'exchange_rate_unavailable',
      );
    }
    if (!Number.isFinite(live.rate) || live.rate <= 0) {
      throw new InvoicePaymentError(503, 'Exchange rate provider returned an invalid quote', 'exchange_rate_unavailable');
    }
    const drift = Math.abs(live.rate - storedRate) / storedRate;
    if (drift > EXCHANGE_RATE_MAX_DRIFT + 1e-9) {
      const percent = (drift * 100).toFixed(2);
      throw new InvoicePaymentError(
        409,
        `EUR/USD exchange rate moved ${percent}% since this invoice was created ` +
          `(invoice rate ${storedRate}, current rate ${live.rate}). Please request a new invoice.`,
        'exchange_rate_changed',
      );
    }
    if (typeof live.source === 'string' && live.source) rateSource = live.source;
  }

  return {
    currency,
    billingAmount: amountEUR,
    amountUSDC: storedStroops / STROOPS,
    amountStroops: storedStroops,
    exchangeRate: storedRate,
    rateTimestamp: new Date(storedRateTimestamp).toISOString(),
    rateSource,
  };
}

function paymentStatus(invoice: DocumentData) {
  const paid = invoice.status === 'paid';
  return {
    status: paid ? 'paid' : invoice.paymentAttempt ? 'confirming' : 'unpaid',
    success: paid,
    txHash: invoice.paymentTxHash ?? invoice.paymentAttempt?.txHash ?? null,
    splitTxHash: invoice.splitTxHash ?? null,
    splitStatus: invoice.splitStatus ?? null,
  };
}

async function releaseFailedAttempt(db: Database, invoiceId: string, attempt: PaymentAttempt) {
  const invoice = db.collection('invoices').doc(invoiceId);
  const memo = db.collection('used_memos').doc(memoDocumentId(paymentMemo(`AI-BORA:invoice:${invoiceId}`)));
  const txClaim = db.collection('used_payment_txs').doc(attempt.txHash);
  await db.runTransaction(async transaction => {
    const current = await transaction.get(invoice);
    const txClaimDoc = await transaction.get(txClaim);
    if (current.get('paymentAttempt.txHash') === attempt.txHash && current.get('status') !== 'paid') {
      transaction.update(invoice, { paymentAttempt: FieldValue.delete() });
      transaction.delete(memo);
      if (txClaimDoc.exists) transaction.delete(txClaim);
    }
  });
}

async function settlePayment(db: Database, invoiceId: string, attempt: PaymentAttempt, vendor: string | null) {
  const invoice = db.collection('invoices').doc(invoiceId);
  const memo = db.collection('used_memos').doc(memoDocumentId(paymentMemo(`AI-BORA:invoice:${invoiceId}`)));
  return db.runTransaction(async transaction => {
    const current = await transaction.get(invoice);
    if (current.get('status') === 'paid' || current.get('paymentAttempt.txHash') !== attempt.txHash) return;

    const link = attempt.paymentLinkId
      ? await transaction.get(db.collection('payment_links').doc(attempt.paymentLinkId)) : null;
    const taskId = current.get('taskId');
    const task = isDocumentId(taskId) ? await transaction.get(db.collection('tasks').doc(taskId)) : null;

    const collaboratorExternalId = current.get('collaboratorExternalId') ?? '';
    const collaboratorAddress = current.get('collaboratorAddress');
    const collaboratorEmail = current.get('collaboratorEmail');
    const needsSplit = !!(collaboratorExternalId || collaboratorAddress);
    const storedConfig = attempt.splitConfig ?? {
      vendor, contractId: PAYMENT_SPLITTER_CONTRACT, tokenContractId: USDC_CONTRACT_ID,
    };
    const configVendor = isAccountId(storedConfig.vendor) ? storedConfig.vendor : null;
    const configContract = isContractId(storedConfig.contractId) ? storedConfig.contractId : null;
    const configToken = isContractId(storedConfig.tokenContractId) ? storedConfig.tokenContractId : null;
    const validConfig = !!(configVendor && configContract && configToken);
    const escrowPayment = validConfig && isAccountId(attempt.payerAddress);
    const legacySplit = validConfig && needsSplit;
    let splitStatus = needsSplit ? 'failed' : 'not_required';
    let splitContractId: string | null = null;
    if (validConfig && (escrowPayment || legacySplit)) {
      const job: SplitJob = {
        depositHash: attempt.txHash,
        vendor: configVendor!,
        contractId: configContract!,
        tokenContractId: configToken!,
        amountStroops: attempt.amountStroops,
        collaboratorAddress: isAccountId(collaboratorAddress) ? collaboratorAddress : null,
        collaboratorExternalId: typeof collaboratorExternalId === 'string' ? collaboratorExternalId : '',
        collaboratorEmail: typeof collaboratorEmail === 'string' ? collaboratorEmail : null,
        ...(escrowPayment ? { payerAddress: attempt.payerAddress } : {}),
        attempts: 0,
      };
      transaction.create(db.collection(SPLIT_JOBS).doc(invoiceId), job);
      splitStatus = 'pending';
      splitContractId = configContract!;
    }
    const paidAt = new Date();
    transaction.update(invoice, {
      status: 'paid',
      paidAt,
      paymentDate: paidAt,
      paymentMethod: 'stellar',
      paymentTxHash: attempt.txHash,
      paymentAttempt: FieldValue.delete(),
      splitStatus,
      ...(splitStatus === 'pending' ? { splitContractId } : {}),
      ...(escrowPayment ? {
        paymentEscrow: true,
        payerAddress: attempt.payerAddress,
        ...(isDocumentId(attempt.paymentLinkId) ? { paymentLinkId: attempt.paymentLinkId } : {}),
      } : {}),
    });
    transaction.update(memo, { status: 'paid', paidAt });
    if (link?.get('invoiceId') === invoiceId) transaction.update(link.ref, { status: 'paid', paidAt });
    if (task && task.get('clientId') === current.get('clientId')) {
      transaction.update(task.ref, { status: 'paid', paymentDate: paidAt.toISOString() });
    }
    return splitStatus;
  });
}

async function splitDestination(job: SplitJob): Promise<NonNullable<SplitJob['destination']>> {
  if (job.destination) return job.destination;
  const hasCollaborator = !!(job.collaboratorExternalId || job.collaboratorAddress);
  if (!hasCollaborator) return { address: job.vendor, pollar: false };
  if (job.collaboratorExternalId && isPollarConfigured()) {
    try {
      const user = await registerPollarUser({
        externalId: job.collaboratorExternalId,
        email: job.collaboratorEmail ?? undefined,
      });
      if (isAccountId(user.walletAddress)) return { address: user.walletAddress, pollar: true };
    } catch (error) {
      console.error('[StellarPay] Could not provision collaborator wallet', error);
    }
  }
  if (job.collaboratorAddress) return { address: job.collaboratorAddress, pollar: false };
  throw new Error('Collaborator wallet is unavailable');
}

async function reconcileLegacySplit(db: Database, snapshot: DocumentSnapshot, server: StellarSdk.rpc.Server) {
  const hash = snapshot.get('splitAttemptTxHash');
  // A legacy attempt does not have a signed envelope or an expiration bound.
  // Only a positive ledger lookup can resolve it automatically.
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/i.test(hash)) return;
  const result = await server.getTransaction(hash);
  if (result.status === 'NOT_FOUND') return;
  await db.runTransaction(async transaction => {
    const current = await transaction.get(snapshot.ref);
    if (current.get('status') !== 'paid' || current.get('splitStatus') !== 'pending' ||
        current.get('splitAttemptTxHash') !== hash) return;
    transaction.update(snapshot.ref, result.status === 'SUCCESS'
      ? { splitStatus: 'succeeded', splitTxHash: hash }
      : { splitStatus: 'failed' });
  });
}

export async function reconcileSplit(db: Database, snapshot: DocumentSnapshot) {
  const jobRef = db.collection(SPLIT_JOBS).doc(snapshot.id);
  const leaseId = randomUUID();
  const job = await db.runTransaction(async transaction => {
    const [current, jobDoc] = await Promise.all([transaction.get(snapshot.ref), transaction.get(jobRef)]);
    const state = jobDoc.data() as SplitJob | undefined;
    if (!state) return null;
    if (current.get('status') !== 'paid' || current.get('splitStatus') !== 'pending' ||
        current.get('paymentTxHash') !== state.depositHash ||
        (state.lease?.expiresAt ?? 0) > Date.now()) return undefined;
    if (!state.attempt && state.attempts >= MAX_SPLIT_ATTEMPTS) {
      transaction.update(snapshot.ref, { splitStatus: 'failed' });
      return undefined;
    }
    const attemptCount = state.attempt ? state.attempts : state.attempts + 1;
    transaction.update(jobRef, { lease: { id: leaseId, expiresAt: Date.now() + SPLIT_LEASE_MS }, attempts: attemptCount });
    return state;
  });

  const StellarSdk = await import('@stellar/stellar-sdk');
  const server = new StellarSdk.rpc.Server(RPC_URL, { timeout: 6_000 });
  if (job === null) {
    await reconcileLegacySplit(db, snapshot, server);
    return null;
  }
  if (!job) return null;

  async function save(jobPatch: DocumentData, invoicePatch?: DocumentData) {
    return db.runTransaction(async transaction => {
      const current = await transaction.get(jobRef);
      if (current.get('lease.id') !== leaseId) return false;
      transaction.update(jobRef, jobPatch);
      if (invoicePatch) transaction.update(snapshot.ref, invoicePatch);
      return true;
    });
  }

  try {
    const destination = job.destination ?? await splitDestination(job);
    let attempt = job.attempt;
    let result: StellarSdk.rpc.Api.GetTransactionResponse | undefined;
    if (attempt) {
      result = await server.getTransaction(attempt.txHash);
      if (result.status === 'NOT_FOUND') {
        const expired = result.latestLedger >= attempt.maxLedger ||
          Number(result.latestLedgerCloseTime) > attempt.expiresAt;
        if (expired) {
          // A missing hash is conclusive only while RPC covers every ledger
          // where the signed envelope could have executed.
          const historyCoversAttempt = Number.isSafeInteger(result.oldestLedger) &&
            Number.isSafeInteger(result.latestLedger) && result.latestLedger >= attempt.minLedger &&
            result.oldestLedger > 0 && result.oldestLedger <= attempt.minLedger;
          if (!historyCoversAttempt) {
            await save({ lease: FieldValue.delete() }, { splitStatus: 'failed' });
          } else {
            await save({ attempt: FieldValue.delete(), lease: FieldValue.delete() });
          }
          return null;
        }
        if (Date.now() < attempt.nextSubmissionAt) return null;
      }
    } else {
      attempt = await prepareSplit(server, job, snapshot.id, destination);
    }

    if (!result || result.status === 'NOT_FOUND') {
      const envelope = StellarSdk.TransactionBuilder.fromXDR(attempt.envelope, NETWORK_PASSPHRASE);
      if (!(envelope instanceof StellarSdk.Transaction) ||
          Buffer.from(envelope.hash()).toString('hex') !== attempt.txHash) {
        throw new Error('Stored split envelope failed its transaction hash check');
      }
      // Persist the exact signed payload before the first RPC submission.
      attempt = { ...attempt, nextSubmissionAt: Date.now() + SPLIT_RESUBMIT_MS };
      if (!await save({ attempt, destination }, { splitAttemptTxHash: attempt.txHash })) return null;
      await server.sendTransaction(envelope);
      result = await server.getTransaction(attempt.txHash);
    }

    if (result.status === 'FAILED') {
      await save({ lease: FieldValue.delete() }, { splitStatus: 'failed' });
      return null;
    }
    if (result.status !== 'SUCCESS') return null;
    const saved = await save({ lease: FieldValue.delete() }, {
      splitStatus: 'succeeded',
      splitTxHash: attempt.txHash,
      ...(destination.pollar ? {
        pollarWalletAddress: destination.address,
        pollarSplitTxHash: attempt.txHash,
        pollarSplitExecutedAt: new Date().toISOString(),
      } : {}),
    });
    if (!saved) return null;

    const amount = BigInt(job.amountStroops);
    const adminAmount = amount * 70n / 100n;
    return {
      txHash: attempt.txHash,
      explorerUrl: explorerTxUrl(attempt.txHash),
      contractId: job.contractId,
      adminAmount: adminAmount.toString(),
      collaboratorAmount: (amount - adminAmount).toString(),
      collaboratorAddress: destination.address,
      status: 'succeeded',
    };
  } catch (error) {
    console.error('[StellarPay] Split requires reconciliation', { invoiceId: snapshot.id, error });
    return null;
  } finally {
    await save({ lease: FieldValue.delete() }).catch(error => {
      console.error('[StellarPay] Split lease will expire without release', { invoiceId: snapshot.id, error });
    });
  }
}

export interface ReconcileInvoiceOutcome {
  invoiceId: string;
  attempted: boolean;
  splitStatus: string | null;
  txHash: string | null;
  error: string | null;
}

function safeErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 200);
  try {
    return String(error).slice(0, 200);
  } catch {
    return 'unknown error';
  }
}

function snapshotString(snapshot: DocumentSnapshot, key: string): string | null {
  const value = snapshot.get(key);
  return typeof value === 'string' ? value : null;
}

/**
 * Reconcile one invoice by ID using the same persisted-envelope, lease and
 * contract-status guards as the interactive payment flow. Safe to call from
 * scheduled jobs: when the invoice is already terminal, no RPC call is made.
 */
export async function reconcileInvoiceById(
  db: Database,
  invoiceId: string,
): Promise<ReconcileInvoiceOutcome> {
  let snapshot: DocumentSnapshot;
  try {
    snapshot = await db.collection('invoices').doc(invoiceId).get();
  } catch (error) {
    return {
      invoiceId,
      attempted: false,
      splitStatus: null,
      txHash: null,
      error: safeErrorMessage(error),
    };
  }
  if (!snapshot.exists) {
    return { invoiceId, attempted: false, splitStatus: null, txHash: null, error: null };
  }

  const initialSplitStatus = snapshotString(snapshot, 'splitStatus');
  if (snapshot.get('status') !== 'paid' || initialSplitStatus !== 'pending') {
    return {
      invoiceId,
      attempted: false,
      splitStatus: initialSplitStatus,
      txHash: snapshotString(snapshot, 'splitTxHash'),
      error: null,
    };
  }

  let result: Awaited<ReturnType<typeof reconcileSplit>> = null;
  let error: string | null = null;
  try {
    result = await reconcileSplit(db, snapshot);
  } catch (caught) {
    error = safeErrorMessage(caught);
    console.error('[StellarPay] Split reconciliation failed', { invoiceId, error });
  }

  let splitStatus = initialSplitStatus;
  let splitTxHash = snapshotString(snapshot, 'splitTxHash');
  try {
    const latest = await snapshot.ref.get();
    if (latest?.exists) {
      const latestStatus = latest.get('splitStatus');
      if (typeof latestStatus === 'string') splitStatus = latestStatus;
      const latestHash = latest.get('splitTxHash') ?? latest.get('splitAttemptTxHash');
      if (typeof latestHash === 'string') splitTxHash = latestHash;
    }
  } catch (caught) {
    if (!error) error = safeErrorMessage(caught);
  }

  return {
    invoiceId,
    attempted: true,
    splitStatus,
    txHash: typeof result?.txHash === 'string' ? result.txHash : splitTxHash,
    error,
  };
}

/**
 * Explicit admin/cron opt-in retry for a failed split. Only transitions
 * `failed -> pending` when the matching split job still exists, its deposit
 * hash matches the invoice payment and no active lease is held. The contract's
 * create-only payment ID guard (plus persisted-envelope reconciliation) still
 * prevents any double payout if a retry races with an earlier transaction.
 */
export async function retryFailedSplit(
  db: Database,
  invoiceId: string,
): Promise<ReconcileInvoiceOutcome> {
  let snapshot: DocumentSnapshot;
  try {
    snapshot = await db.collection('invoices').doc(invoiceId).get();
  } catch (error) {
    return {
      invoiceId,
      attempted: false,
      splitStatus: null,
      txHash: null,
      error: safeErrorMessage(error),
    };
  }
  if (!snapshot.exists) {
    return { invoiceId, attempted: false, splitStatus: null, txHash: null, error: null };
  }

  const initialSplitStatus = snapshotString(snapshot, 'splitStatus');
  if (snapshot.get('status') !== 'paid' || initialSplitStatus !== 'failed') {
    return {
      invoiceId,
      attempted: false,
      splitStatus: initialSplitStatus,
      txHash: snapshotString(snapshot, 'splitTxHash'),
      error: null,
    };
  }

  const jobRef = db.collection(SPLIT_JOBS).doc(invoiceId);
  let reset = false;
  try {
    reset = await db.runTransaction(async transaction => {
      const [current, jobDoc] = await Promise.all([
        transaction.get(snapshot.ref),
        transaction.get(jobRef),
      ]);
      if (current.get('status') !== 'paid' || current.get('splitStatus') !== 'failed') return false;
      const job = jobDoc.data() as SplitJob | undefined;
      if (!job || typeof job.depositHash !== 'string' ||
          current.get('paymentTxHash') !== job.depositHash) return false;
      if (!isContractId(job.contractId) || !isContractId(job.tokenContractId) ||
          !isAccountId(job.vendor)) return false;
      if (job.lease && job.lease.expiresAt > Date.now()) return false;
      transaction.update(snapshot.ref, { splitStatus: 'pending' });
      // Clear the failed/expired attempt so reconciliation builds a fresh
      // signed envelope; attempts are reset only for this explicit manual path.
      transaction.update(jobRef, {
        lease: FieldValue.delete(),
        attempt: FieldValue.delete(),
        attempts: 0,
      });
      return true;
    });
  } catch (error) {
    return {
      invoiceId,
      attempted: false,
      splitStatus: initialSplitStatus,
      txHash: snapshotString(snapshot, 'splitTxHash'),
      error: safeErrorMessage(error),
    };
  }

  if (!reset) {
    return {
      invoiceId,
      attempted: false,
      splitStatus: initialSplitStatus,
      txHash: snapshotString(snapshot, 'splitTxHash'),
      error: null,
    };
  }

  return reconcileInvoiceById(db, invoiceId);
}

async function finishPayment(
  db: Database,
  snapshot: DocumentSnapshot,
  attempt: PaymentAttempt,
  vendor: string | null,
) {
  const settled = await settlePayment(db, snapshot.id, attempt, vendor);
  if (settled === 'not_required') {
    console.warn('[StellarPay] Legacy direct payment settled without an escrow split job', { invoiceId: snapshot.id });
  }
  const paid = await snapshot.ref.get();
  const split = paid.get('splitStatus') === 'pending' ? await reconcileSplit(db, paid) : null;
  const status = paymentStatus((await snapshot.ref.get()).data() ?? {});
  return {
    ...status,
    network: NETWORK,
    explorerUrl: explorerTxUrl(attempt.txHash),
    split,
    splitError: status.splitStatus === 'failed' ? 'The collaborator split requires review' : null,
  };
}

async function confirmedAttempt(attempt: PaymentAttempt): Promise<'success' | 'failed' | 'pending'> {
  // Wait for Horizon to ingest a ledger beyond the envelope's upper time bound
  // before treating an absent transaction as expired.
  const StellarSdk = await import('@stellar/stellar-sdk');
  const horizon = await getHorizon();
  let expired = false;
  if (Date.now() / 1000 > attempt.expiresAt) {
    const latest = (await horizon.ledgers().order('desc').limit(1).call()).records[0];
    expired = !!latest && Date.parse(latest.closed_at) / 1000 > attempt.expiresAt;
  }
  try {
    const record = await horizon.transactions().transaction(attempt.txHash).call();
    return record.successful ? 'success' : 'failed';
  } catch (error) {
    if (!(error instanceof StellarSdk.NotFoundError)) throw error;
    return expired ? 'failed' : 'pending';
  }
}

function isTransactionHash(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
}

function isoString(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'toDate' in value && typeof (value as { toDate?: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return null;
}

async function handleRefund(
  req: VercelRequest,
  res: VercelResponse,
  db: Database,
  session: VerifiedSession,
) {
  if (session.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access is required to refund escrowed payments' });
  }
  const invoiceId = req.body?.invoiceId;
  if (!isDocumentId(invoiceId)) return res.status(400).json({ error: 'A valid invoiceId is required' });
  const snapshot = await db.collection('invoices').doc(invoiceId).get();
  const invoice = snapshot.data();
  if (!invoice) return res.status(404).json({ error: 'Invoice not found' });

  const existingRefundHash = isTransactionHash(invoice.refundTxHash) ? invoice.refundTxHash : null;
  if (invoice.status === 'cancelled' && invoice.splitStatus === 'refunded') {
    return res.status(200).json({
      success: true,
      status: 'cancelled',
      splitStatus: 'refunded',
      invoiceId,
      refundTxHash: existingRefundHash,
      refundedAt: isoString(invoice.refundedAt),
      explorerUrl: existingRefundHash ? explorerTxUrl(existingRefundHash) : null,
      alreadyRefunded: true,
    });
  }
  if (invoice.status !== 'paid') {
    return res.status(409).json({ error: 'Only paid escrowed invoices can be refunded' });
  }
  if (invoice.splitStatus === 'succeeded') {
    return res.status(409).json({ error: 'Split already executed; the payment is no longer refundable' });
  }
  if (invoice.paymentEscrow !== true || !isAccountId(invoice.payerAddress)) {
    return res.status(409).json({ error: 'Invoice was not paid into escrow and cannot be refunded' });
  }

  const vendor = isAccountId(VENDOR_PUBLIC) ? VENDOR_PUBLIC : null;
  if (!vendor || !isAccountId(USDC_ISSUER)) return res.status(503).json({ error: 'Server configuration error' });
  const contractId = isContractId(invoice.splitContractId)
    ? invoice.splitContractId
    : isContractId(PAYMENT_SPLITTER_CONTRACT) ? PAYMENT_SPLITTER_CONTRACT : null;
  if (!contractId || !isContractId(USDC_CONTRACT_ID) || !VENDOR_SECRET) {
    return res.status(503).json(SPLIT_UNAVAILABLE);
  }
  const StellarSdk = await import('@stellar/stellar-sdk');
  let signer: StellarSdk.Keypair;
  try {
    signer = StellarSdk.Keypair.fromSecret(VENDOR_SECRET);
  } catch {
    return res.status(503).json(SPLIT_UNAVAILABLE);
  }
  if (signer.publicKey() !== vendor) return res.status(503).json(SPLIT_UNAVAILABLE);
  const tokenContractId = USDC_CONTRACT_ID;
  if (!await verifySplitDeployment({ vendor, contractId, tokenContractId, issuer: USDC_ISSUER })) {
    return res.status(503).json(SPLIT_UNAVAILABLE);
  }

  const server = new StellarSdk.rpc.Server(RPC_URL, { timeout: 6_000 });
  let status = await readContractPaymentStatus(server, vendor, contractId, invoiceId);
  if (status === 'completed') {
    return res.status(409).json({ error: 'Split already executed; the payment is no longer refundable' });
  }
  if (status === null) {
    const amountStroops = amountInStroops(invoice);
    if (!Number.isFinite(amountStroops)) {
      return res.status(422).json({ error: 'Invoice has an invalid amount' });
    }
    const collaboratorAddress = isAccountId(invoice.collaboratorAddress) ? invoice.collaboratorAddress : vendor;
    await invokeAdminContract(server, signer, vendor, contractId, 'record_received_payment', [
      new StellarSdk.Address(vendor).toScVal(),
      StellarSdk.nativeToScVal(invoiceId, { type: 'string' }),
      StellarSdk.nativeToScVal(BigInt(amountStroops), { type: 'i128' }),
      new StellarSdk.Address(tokenContractId).toScVal(),
      new StellarSdk.Address(vendor).toScVal(),
      new StellarSdk.Address(collaboratorAddress).toScVal(),
      new StellarSdk.Address(invoice.payerAddress).toScVal(),
    ], 'escrow record');
    status = await readContractPaymentStatus(server, vendor, contractId, invoiceId);
    if (status === 'completed') {
      return res.status(409).json({ error: 'Split already executed; the payment is no longer refundable' });
    }
    if (status !== 'pending' && status !== 'cancelled') {
      throw new Error(`Unexpected contract payment status: ${String(status)}`);
    }
  }

  let refundTxHash = existingRefundHash;
  if (status === 'pending') {
    try {
      refundTxHash = await invokeAdminContract(server, signer, vendor, contractId, 'cancel_payment', [
        new StellarSdk.Address(vendor).toScVal(),
        StellarSdk.nativeToScVal(invoiceId, { type: 'string' }),
      ], 'escrow refund');
    } catch (error) {
      const latest = await readContractPaymentStatus(server, vendor, contractId, invoiceId).catch(() => null);
      if (latest === 'completed') {
        return res.status(409).json({ error: 'Split already executed; the payment is no longer refundable' });
      }
      throw error;
    }
  }

  const refundedAt = new Date();
  const auditRef = db.collection('audit_logs').doc(`refund-${invoiceId}`);
  await db.runTransaction(async transaction => {
    const current = await transaction.get(snapshot.ref);
    if (current.get('status') === 'cancelled' && current.get('splitStatus') === 'refunded') return;
    transaction.update(snapshot.ref, {
      status: 'cancelled',
      splitStatus: 'refunded',
      ...(refundTxHash ? { refundTxHash } : {}),
      refundedAt,
    });
    const jobRef = db.collection(SPLIT_JOBS).doc(invoiceId);
    const jobDoc = await transaction.get(jobRef);
    if (jobDoc.exists) transaction.delete(jobRef);
    const linkId = current.get('paymentLinkId');
    if (isDocumentId(linkId)) {
      const linkRef = db.collection('payment_links').doc(linkId);
      const linkDoc = await transaction.get(linkRef);
      if (linkDoc.exists && linkDoc.get('invoiceId') === invoiceId) {
        transaction.update(linkRef, { status: 'cancelled', cancelledAt: refundedAt });
      }
    }
    const taskId = current.get('taskId');
    if (isDocumentId(taskId)) {
      const taskRef = db.collection('tasks').doc(taskId);
      const taskDoc = await transaction.get(taskRef);
      if (taskDoc.exists && taskDoc.get('clientId') === current.get('clientId') && taskDoc.get('status') === 'paid') {
        transaction.update(taskRef, { status: 'approved', paymentDate: FieldValue.delete() });
      }
    }
    const auditDoc = await transaction.get(auditRef);
    if (!auditDoc.exists) {
      transaction.create(auditRef, {
        action: 'invoice_refund',
        invoiceId,
        adminUid: session.uid,
        refundTxHash: refundTxHash ?? null,
        amountStroops: amountInStroops(invoice),
        createdAt: refundedAt,
      });
    }
  });

  return res.status(200).json({
    success: true,
    status: 'cancelled',
    splitStatus: 'refunded',
    invoiceId,
    refundTxHash,
    refundedAt: refundedAt.toISOString(),
    explorerUrl: refundTxHash ? explorerTxUrl(refundTxHash) : null,
  });
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    validateStellarNetworkConfig(process.env);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid Stellar network configuration';
    console.error('[StellarPay] Invalid Stellar network configuration:', message);
    return res.status(503).json({ error: 'Server configuration error', message });
  }
  if (!checkRateLimit(req, res, RATE_LIMIT)) return;
  if (req.method === 'POST' && !requireJsonBody(req, res)) return;

  try {
    const db = getFirebaseAdminDb();
    const session = await verifyFirebaseIdToken(req);
    if (!session) return res.status(401).json({ error: 'Authentication required' });
    if (!await checkSharedRateLimit(req, res, { ...RATE_LIMIT, keyOverride: session.uid })) return;
    if (req.method === 'POST' && req.body?.action === 'refund') {
      return await handleRefund(req, res, db, session);
    }

    const vendor = isAccountId(VENDOR_PUBLIC) ? VENDOR_PUBLIC : null;

    const linkId = req.method === 'GET' ? req.query.paymentLinkId : req.body.paymentLinkId;
    if ((req.method === 'GET' || linkId !== undefined) && !isDocumentId(linkId)) {
      return res.status(400).json({ error: 'A valid paymentLinkId is required' });
    }
    const linkSnapshot = isDocumentId(linkId) ? await db.collection('payment_links').doc(linkId).get() : null;
    const link = linkSnapshot?.data();
    if (linkSnapshot && !link) return res.status(404).json({ error: 'Payment link not found' });

    const invoiceId = link ? link.invoiceId : req.body?.invoiceId;
    if (!isDocumentId(invoiceId)) return res.status(400).json({ error: 'A valid invoiceId is required' });
    const snapshot = await db.collection('invoices').doc(invoiceId).get();
    const invoice = snapshot.data();
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
    if (!ownsInvoice(session, invoice) || (link && link.clientId !== invoice.clientId)) {
      return res.status(403).json({ error: 'You are not authorized to pay this invoice' });
    }

    const expiry = dateMillis(link?.expiresAt);
    const isUnavailable = invoice.status === 'cancelled' || link?.status === 'cancelled' ||
      link?.status === 'expired' || (Number.isFinite(expiry) && expiry <= Date.now());

    if (req.method === 'GET') {
      const dueDate = dateMillis(invoice.dueDate);
      const history = paymentStatus(link?.status === 'paid' ? { ...invoice, status: 'paid' } : invoice);
      let resolved: ResolvedInvoicePayment | null = null;
      if (history.status === 'unpaid') {
        if (isUnavailable) return res.status(410).json({ error: 'This payment link is no longer active' });
        resolved = await resolveInvoicePayment(invoice, { verifyLiveRate: true });
        if (invoice.collaboratorAddress != null && !isAccountId(invoice.collaboratorAddress)) {
          return res.status(422).json({ error: 'Invoice has an invalid collaborator address' });
        }
      } else {
        try {
          resolved = await resolveInvoicePayment(invoice, { verifyLiveRate: false });
        } catch (error) {
          if (!(error instanceof InvoicePaymentError)) throw error;
        }
      }
      if (!vendor || !isAccountId(USDC_ISSUER)) return res.status(503).json({ error: 'Server configuration error' });
      const splitConfig = await checkoutSplitConfig(invoice, vendor);
      if (!splitConfig) return res.status(503).json(SPLIT_UNAVAILABLE);

      const usdcStroops = resolved?.amountStroops ?? null;
      return res.status(200).json({
        ...history,
        clientId: invoice.clientId,
        invoiceId,
        number: invoice.number ?? invoiceId,
        description: link?.description ?? invoice.description ?? '',
        dueDate: Number.isFinite(dueDate) ? new Date(dueDate).toISOString().slice(0, 10) : null,
        totalAmount: usdcStroops != null ? usdcStroops / STROOPS : null,
        amount: usdcStroops != null ? (usdcStroops / STROOPS).toFixed(7) : null,
        amountEUR: resolved?.currency === 'EUR' ? resolved.billingAmount : null,
        amountUSDC: resolved?.amountUSDC ?? null,
        currency: resolved?.currency ?? null,
        exchangeRate: resolved?.exchangeRate ?? null,
        rateTimestamp: resolved?.rateTimestamp ?? null,
        rateSource: resolved?.rateSource ?? null,
        recipient: splitConfig.contractId ?? '',
        usdcIssuer: USDC_ISSUER,
      });
    }

    const pending: PaymentAttempt | undefined = invoice.paymentAttempt;
    if (req.body.action === 'check') {
      if (invoice.status === 'paid' && invoice.splitStatus === 'pending') {
        await reconcileSplit(db, snapshot);
        return res.status(200).json(paymentStatus((await snapshot.ref.get()).data() ?? {}));
      }
      if (link?.status === 'paid') return res.status(200).json(paymentStatus({ ...invoice, status: 'paid' }));
      if (invoice.status === 'paid' || !pending) return res.status(200).json(paymentStatus(invoice));
      const result = await confirmedAttempt(pending);
      if (result === 'pending') return res.status(202).json(paymentStatus(invoice));
      if (result === 'success') return res.status(200).json(await finishPayment(db, snapshot, pending, vendor));
      await releaseFailedAttempt(db, invoiceId, pending);
      return res.status(200).json(paymentStatus((await snapshot.ref.get()).data() ?? {}));
    }

    if (invoice.status === 'paid' || link?.status === 'paid') {
      return res.status(409).json({ ...paymentStatus(invoice), error: 'Invoice already paid' });
    }
    if (pending) return res.status(202).json(paymentStatus(invoice));
    if (isUnavailable) return res.status(410).json({ error: 'This payment link is no longer active' });
    const resolved = await resolveInvoicePayment(invoice, { verifyLiveRate: true });
    const amountStroops = resolved.amountStroops;
    if (invoice.collaboratorAddress != null && !isAccountId(invoice.collaboratorAddress)) {
      return res.status(422).json({ error: 'Invoice has an invalid collaborator address' });
    }
    if (!vendor || !isAccountId(USDC_ISSUER)) return res.status(503).json({ error: 'Server configuration error' });

    const { txSignedXdr, clientAddress } = req.body;
    if (typeof txSignedXdr !== 'string' || txSignedXdr.length > 8192 || !isAccountId(clientAddress)) {
      return res.status(400).json({ error: 'A signed transaction and client wallet are required' });
    }
    const StellarSdk = await import('@stellar/stellar-sdk');
    let tx: StellarSdk.Transaction | StellarSdk.FeeBumpTransaction;
    try {
      tx = StellarSdk.TransactionBuilder.fromXDR(txSignedXdr, NETWORK_PASSPHRASE);
    } catch {
      return res.status(400).json({ error: 'Invalid transaction XDR' });
    }

    if (!(tx instanceof StellarSdk.Transaction) || tx.source !== clientAddress || tx.operations.length !== 1 || !tx.signatures.length) {
      return res.status(422).json({ error: 'Transaction must contain one payment from your wallet' });
    }
    const operation = tx.operations[0];
    const splitConfig = await checkoutSplitConfig(invoice, vendor);
    if (!splitConfig) return res.status(503).json(SPLIT_UNAVAILABLE);
    if (operation.source && operation.source !== clientAddress) {
      return res.status(422).json({ error: 'Transaction must contain one payment from your wallet' });
    }
    if (operation.type !== 'invokeHostFunction' ||
        operation.func.type !== 'hostFunctionTypeInvokeContract') {
      return res.status(422).json({ error: 'Transaction must transfer USDC to the PaymentSplitter escrow contract' });
    }
    const invocation = operation.func.invokeContract;
    let invokedContract = '';
    try {
      invokedContract = StellarSdk.Address.fromScAddress(invocation.contractAddress).toString();
    } catch {
      return res.status(422).json({ error: 'Transaction has an invalid token contract invocation' });
    }
    const args = invocation.args.map(arg => StellarSdk.scValToNative(arg));
    if (invokedContract !== splitConfig.tokenContractId ||
        invocation.functionName.toString() !== 'transfer' ||
        args.length !== 3 ||
        args[0] !== clientAddress ||
        args[1] !== splitConfig.contractId ||
        typeof args[2] !== 'bigint' ||
        args[2] !== BigInt(amountStroops)) {
      return res.status(422).json({ error: 'Transaction does not match the invoice escrow transfer' });
    }
    const expiresAt = Number(tx.timeBounds?.maxTime);
    const now = Date.now() / 1000;
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + 300) {
      return res.status(422).json({ error: 'Transaction must expire within five minutes' });
    }

    const attempt: PaymentAttempt = {
      txHash: Buffer.from(tx.hash()).toString('hex'),
      expiresAt,
      paymentLinkId: linkSnapshot?.id ?? null,
      amountStroops,
      payerAddress: clientAddress,
      splitConfig,
    };
    const expectedMemo = paymentMemo(`AI-BORA:invoice:${invoiceId}`);
    const memoRef = db.collection('used_memos').doc(memoDocumentId(expectedMemo));
    const txClaimRef = db.collection('used_payment_txs').doc(attempt.txHash);
    const claimed = await db.runTransaction(async transaction => {
      const current = await transaction.get(snapshot.ref);
      const memo = await transaction.get(memoRef);
      const txClaim = await transaction.get(txClaimRef);
      if (!snapshot.updateTime || !current.updateTime?.isEqual(snapshot.updateTime) || memo.exists || txClaim.exists) return false;
      transaction.create(memoRef, { status: 'confirming', invoiceId, txHash: attempt.txHash, usedAt: new Date() });
      transaction.create(txClaimRef, { invoiceId, txHash: attempt.txHash, usedAt: new Date() });
      transaction.update(snapshot.ref, { paymentAttempt: attempt });
      return true;
    });
    if (!claimed) return res.status(409).json({ error: 'Invoice changed or a payment is already in progress' });

    try {
      const submitted = await (await getHorizon()).submitTransaction(tx);
      if (submitted.hash !== attempt.txHash) throw new Error('Horizon returned an unexpected transaction hash');
    } catch (error) {
      console.error('[StellarPay] Submission outcome requires confirmation', { invoiceId, txHash: attempt.txHash, error });
      return res.status(202).json({ status: 'confirming', txHash: attempt.txHash });
    }

    return res.status(200).json(await finishPayment(db, snapshot, attempt, vendor));
  } catch (error) {
    if (error instanceof InvoicePaymentError) {
      return res.status(error.status).json({ error: error.message, code: error.code });
    }
    console.error('[StellarPay] Payment request failed', error);
    return res.status(503).json({ error: 'Payment service unavailable. Check the invoice before retrying.' });
  }
}
