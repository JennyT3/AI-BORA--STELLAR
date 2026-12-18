import { randomUUID } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import * as StellarSdk from '@stellar/stellar-sdk';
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

// Rate limit: payments move real funds. 10/min per IP is generous for
// legitimate clients and caps abuse of the endpoint.
const RATE_LIMIT = { name: 'stellar-pay', limit: 10, windowMs: 60_000 } as const;

const NETWORK_PASSPHRASE = StellarSdk.Networks.TESTNET;
const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const RPC_URL = 'https://soroban-testnet.stellar.org';
const USDC_ISSUER = process.env.USDC_ISSUER || 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

const VENDOR_SECRET = process.env.VENDOR_SECRET;
const VENDOR_PUBLIC = process.env.VENDOR_PUBLIC;
const PAYMENT_SPLITTER_CONTRACT = process.env.PAYMENT_SPLITTER_CONTRACT;
const USDC_CONTRACT_ID = process.env.USDC_CONTRACT_ID;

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
  attempts: number;
  destination?: { address: string; pollar: boolean };
  attempt?: SplitAttempt;
  lease?: { id: string; expiresAt: number };
};

function isContractId(value: string | undefined | null): value is string {
  return !!value && StellarSdk.StrKey.isValidContract(value);
}

function isAccountId(value: unknown): value is string {
  return typeof value === 'string' && StellarSdk.StrKey.isValidEd25519PublicKey(value);
}

async function prepareSplit(
  server: StellarSdk.rpc.Server,
  job: SplitJob,
  invoiceId: string,
  destination: NonNullable<SplitJob['destination']>,
): Promise<SplitAttempt> {
  if (!VENDOR_SECRET) throw new Error('Split signer is not configured');
  const signer = StellarSdk.Keypair.fromSecret(VENDOR_SECRET);
  if (signer.publicKey() !== job.vendor) throw new Error('Split signer differs from the recorded vendor');

  const [account, ledger] = await Promise.all([server.getAccount(job.vendor), server.getLatestLedger()]);
  const minLedger = ledger.sequence;
  const maxLedger = minLedger + SPLIT_MAX_LEDGERS;
  if (!Number.isSafeInteger(minLedger) || minLedger <= 0 || maxLedger > 0xffffffff) {
    throw new Error('RPC returned an invalid ledger');
  }
  const contract = new StellarSdk.Contract(job.contractId);
  const operation = contract.call(
    'create_and_execute_split',
    new StellarSdk.Address(job.vendor).toScVal(),
    StellarSdk.nativeToScVal(invoiceId, { type: 'string' }),
    StellarSdk.nativeToScVal(BigInt(job.amountStroops), { type: 'i128' }),
    new StellarSdk.Address(job.tokenContractId).toScVal(),
    new StellarSdk.Address(job.vendor).toScVal(),
    new StellarSdk.Address(destination.address).toScVal(),
  );
  const tx = new StellarSdk.TransactionBuilder(account, {
    fee: '1000000',
    networkPassphrase: NETWORK_PASSPHRASE,
  }).addOperation(operation)
    .setLedgerbounds(minLedger, maxLedger)
    .setTimeout(SPLIT_TIMEOUT_SECONDS)
    .build();

  const prepared = await server.prepareTransaction(tx);
  const expiresAt = Number(prepared.timeBounds?.maxTime);
  if (prepared.ledgerBounds?.minLedger !== minLedger ||
      prepared.ledgerBounds?.maxLedger !== maxLedger ||
      !Number.isSafeInteger(expiresAt) || expiresAt <= 0) {
    throw new Error('Prepared split lost its expiration bounds');
  }
  prepared.sign(signer);
  return {
    txHash: Buffer.from(prepared.hash()).toString('hex'),
    envelope: prepared.toXDR(),
    minLedger,
    maxLedger,
    expiresAt,
    nextSubmissionAt: 0,
  };
}

const horizon = new StellarSdk.Horizon.Server(HORIZON_URL);
const STROOPS = 10_000_000;

type Database = ReturnType<typeof getFirebaseAdminDb>;
type PaymentAttempt = {
  txHash: string;
  expiresAt: number;
  paymentLinkId: string | null;
  amountStroops: number;
  splitConfig?: { vendor: string; contractId: string | null; tokenContractId: string | null };
};

async function checkoutSplitConfig(invoice: DocumentData, vendor: string): Promise<NonNullable<PaymentAttempt['splitConfig']> | null> {
  if (!invoice.collaboratorAddress && !invoice.collaboratorExternalId) {
    return { vendor, contractId: null, tokenContractId: null };
  }
  const contractId = PAYMENT_SPLITTER_CONTRACT;
  const tokenContractId = USDC_CONTRACT_ID;
  if (!VENDOR_SECRET || !isContractId(contractId) || !isContractId(tokenContractId)) return null;

  // A recorded wallet or configured Pollar account is needed before a split can be prepared.
  if (!isAccountId(invoice.collaboratorAddress) &&
      !(typeof invoice.collaboratorExternalId === 'string' && invoice.collaboratorExternalId && isPollarConfigured())) return null;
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
  error: 'Collaborator payments are temporarily unavailable. Try again later.',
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
  await db.runTransaction(async transaction => {
    const current = await transaction.get(invoice);
    if (current.get('paymentAttempt.txHash') === attempt.txHash && current.get('status') !== 'paid') {
      transaction.update(invoice, { paymentAttempt: FieldValue.delete() });
      transaction.delete(memo);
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
    const splitConfig = attempt.splitConfig ?? {
      vendor, contractId: PAYMENT_SPLITTER_CONTRACT, tokenContractId: USDC_CONTRACT_ID,
    };
    let splitStatus = needsSplit ? 'failed' : 'not_required';
    if (needsSplit && isAccountId(splitConfig.vendor) &&
        isContractId(splitConfig.contractId) && isContractId(splitConfig.tokenContractId)) {
      const job: SplitJob = {
        depositHash: attempt.txHash,
        vendor: splitConfig.vendor,
        contractId: splitConfig.contractId,
        tokenContractId: splitConfig.tokenContractId,
        amountStroops: attempt.amountStroops,
        collaboratorAddress: isAccountId(collaboratorAddress) ? collaboratorAddress : null,
        collaboratorExternalId: typeof collaboratorExternalId === 'string' ? collaboratorExternalId : '',
        collaboratorEmail: typeof collaboratorEmail === 'string' ? collaboratorEmail : null,
        attempts: 0,
      };
      transaction.create(db.collection(SPLIT_JOBS).doc(invoiceId), job);
      splitStatus = 'pending';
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
      ...(splitStatus === 'pending' ? { splitContractId: splitConfig.contractId } : {}),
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

async function reconcileSplit(db: Database, snapshot: DocumentSnapshot) {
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
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${attempt.txHash}`,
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

async function finishPayment(
  db: Database,
  snapshot: DocumentSnapshot,
  attempt: PaymentAttempt,
  vendor: string | null,
) {
  const settled = await settlePayment(db, snapshot.id, attempt, vendor);
  if (settled === 'not_required') {
    console.warn('[StellarPay] Invoice has no collaborator. Vendor retains the payment.', { invoiceId: snapshot.id });
  }
  const paid = await snapshot.ref.get();
  const split = paid.get('splitStatus') === 'pending' ? await reconcileSplit(db, paid) : null;
  const status = paymentStatus((await snapshot.ref.get()).data() ?? {});
  return {
    ...status,
    network: 'testnet',
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${attempt.txHash}`,
    split,
    splitError: status.splitStatus === 'failed' ? 'The collaborator split requires review' : null,
  };
}

async function confirmedAttempt(attempt: PaymentAttempt): Promise<'success' | 'failed' | 'pending'> {
  // Wait for Horizon to ingest a ledger beyond the envelope's upper time bound
  // before treating an absent transaction as expired.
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

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!checkRateLimit(req, res, RATE_LIMIT)) return;
  if (req.method === 'POST' && !requireJsonBody(req, res)) return;

  try {
    const db = getFirebaseAdminDb();
    const session = await verifyFirebaseIdToken(req);
    if (!session) return res.status(401).json({ error: 'Authentication required' });
    if (!await checkSharedRateLimit(req, res, { ...RATE_LIMIT, keyOverride: session.uid })) return;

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
        if (!vendor || !isAccountId(USDC_ISSUER)) return res.status(503).json({ error: 'Server configuration error' });
        if (!await checkoutSplitConfig(invoice, vendor)) return res.status(503).json(SPLIT_UNAVAILABLE);
      } else {
        try {
          resolved = await resolveInvoicePayment(invoice, { verifyLiveRate: false });
        } catch (error) {
          if (!(error instanceof InvoicePaymentError)) throw error;
        }
      }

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
        recipient: vendor ?? '',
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
    const expectedMemo = paymentMemo(`AI-BORA:invoice:${invoiceId}`);
    if (operation.type !== 'payment' || (operation.source && operation.source !== clientAddress) ||
        operation.destination !== vendor || operation.asset.code !== 'USDC' ||
        operation.asset.issuer !== USDC_ISSUER || Math.round(Number(operation.amount) * STROOPS) !== amountStroops ||
        tx.memo.type !== 'hash' || !Buffer.from(tx.memo.value as Uint8Array).equals(expectedMemo)) {
      return res.status(422).json({ error: 'Transaction does not match the invoice' });
    }
    const splitConfig = await checkoutSplitConfig(invoice, vendor);
    if (!splitConfig) return res.status(503).json(SPLIT_UNAVAILABLE);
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
      splitConfig,
    };
    const memoRef = db.collection('used_memos').doc(memoDocumentId(expectedMemo));
    const claimed = await db.runTransaction(async transaction => {
      const current = await transaction.get(snapshot.ref);
      const memo = await transaction.get(memoRef);
      if (!snapshot.updateTime || !current.updateTime?.isEqual(snapshot.updateTime) || memo.exists) return false;
      transaction.create(memoRef, { status: 'confirming', invoiceId, txHash: attempt.txHash, usedAt: new Date() });
      transaction.update(snapshot.ref, { paymentAttempt: attempt });
      return true;
    });
    if (!claimed) return res.status(409).json({ error: 'Invoice changed or a payment is already in progress' });

    try {
      const submitted = await horizon.submitTransaction(tx);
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
