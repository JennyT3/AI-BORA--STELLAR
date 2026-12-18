/**
 * x402 service provider.
 *
 * GET /api/x402/:service
 *   -> 402 Payment Required with payment requirements in X-Payment-* headers
 * GET /api/x402/:service + X-Payment: <txHash> + X-Payment-Order-Id: <uuid>
 *   -> 200 OK with the delivered service content after verifying the Stellar
 *      payment (successful, single native XLM payment, exact amount, vendor
 *      destination, memo hash AI-BORA:<service>:<orderId>).
 *
 * Verification is stateless except for the Firestore used_memos claim, which
 * rejects replays and concurrent double-spends with 409.
 */
import { randomUUID } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { Horizon, NotFoundError, StrKey, Transaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { getFirebaseAdminDb } from '../api/_lib/firebaseAdmin.js';
import { memoDocumentId, paymentMemo } from '../api/_lib/memoVerification.js';
import { applyCors, checkRateLimit, checkSharedRateLimit } from '../api/_lib/security.js';
import { HORIZON_URL, NETWORK, NETWORK_PASSPHRASE } from '../api/_lib/stellarNetwork.js';

const RATE_LIMIT = { name: 'x402-provider', limit: 60, windowMs: 60_000 } as const;
const VERIFY_RATE_LIMIT = { name: 'x402-provider-verify', limit: 30, windowMs: 60_000 } as const;

const TX_HASH_PATTERN = /^[0-9a-f]{64}$/;
const ORDER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const STROOPS_PER_XLM = 10_000_000;

const MARKETING_BULLETS = [
  'Target: SMB companies in LatAm that invoice clients and pay collaborators.',
  'Key message: Instant, transparent payments on Stellar, settled in seconds.',
  'Channels: LinkedIn, Instagram, and WhatsApp communities.',
  'Proof point: On-chain 70/30 splits with verifiable transaction hashes.',
  'CTA: "Try the live demo →"',
];
const MARKETING_BRIEF = ['MARKETING BRIEF', ...MARKETING_BULLETS.map((line) => `- ${line}`)].join('\n');

const SALES_LINES = [
  'Hi [Name], thanks for making time today — I will keep this to five minutes.',
  'AI BORA helps agencies and SMBs get paid on Stellar without chasing invoices.',
  'Clients pay a fixed-price invoice in USDC from their own wallet.',
  'PaymentSplitter settles 70% to the company and 30% to the collaborator automatically.',
  'Proposals are anchored on-chain, so every document hash can be verified later.',
  'AI agents can also buy your services directly through the x402 protocol.',
  'Setup takes minutes: connect Freighter, create an invoice, share the payment link.',
  'There are no custody risks because funds settle directly on Stellar.',
  'Would a quick pilot with one invoice and one collaborator be useful this week?',
  'Great — I will send the payment link and a short onboarding checklist right after this call.',
];
const SALES_SCRIPT = ['SALES SCRIPT', ...SALES_LINES.map((line, index) => `${index + 1}. ${line}`)].join('\n');

const CONTRACT_DRAFT = [
  'SERVICE AGREEMENT (TEMPLATE)',
  '',
  '1. Parties',
  'This Service Agreement ("Agreement") is entered into between [Provider Name] ("Provider") and [Client Name] ("Client"), effective [Date].',
  '',
  '2. Services',
  'Provider will deliver [describe services and deliverables] in accordance with the proposal dated [Date].',
  '',
  '3. Fees and Payment',
  'Client will pay [amount] USDC for the Services. Payment is due within [15] days of invoice issuance.',
  '',
  '4. Payment Terms',
  'Payments are made on Stellar to the wallet address in the invoice. On-chain transaction hashes serve as proof of payment.',
  '',
  '5. Deliverables and Timeline',
  'Provider will deliver the agreed materials by [date]. Revisions are limited to [number] rounds unless otherwise agreed.',
  '',
  '6. Confidentiality',
  'Both parties will keep non-public business information confidential and use it only to perform this Agreement.',
  '',
  '7. Termination',
  'Either party may terminate with [7] days written notice. Client will pay for work completed up to the termination date.',
  '',
  '8. Governing Law',
  'This Agreement is governed by the laws of [jurisdiction]. Any dispute will be resolved in the courts of [jurisdiction].',
  '',
  '9. Signatures',
  'Provider: ______________________    Date: __________',
  'Client:   ______________________    Date: __________',
].join('\n');

type ServiceId = 'marketing-plan' | 'sales-script' | 'contract-draft';

interface Deliverable {
  output: string;
  field: 'brief' | 'script' | 'agreement';
  content: Record<string, unknown>;
}

interface ServiceDefinition {
  id: ServiceId;
  price: string;
  priceStroops: number;
  deliver: () => Deliverable;
}

const SERVICES = new Map<string, ServiceDefinition>([
  ['marketing-plan', {
    id: 'marketing-plan',
    price: '0.05',
    priceStroops: 500_000,
    deliver: () => ({
      output: MARKETING_BRIEF,
      field: 'brief',
      content: { brief: MARKETING_BRIEF, bullets: MARKETING_BULLETS },
    }),
  }],
  ['sales-script', {
    id: 'sales-script',
    price: '0.03',
    priceStroops: 300_000,
    deliver: () => ({
      output: SALES_SCRIPT,
      field: 'script',
      content: { script: SALES_SCRIPT, lines: SALES_LINES },
    }),
  }],
  ['contract-draft', {
    id: 'contract-draft',
    price: '0.10',
    priceStroops: 1_000_000,
    deliver: () => ({
      output: CONTRACT_DRAFT,
      field: 'agreement',
      content: { agreement: CONTRACT_DRAFT },
    }),
  }],
]);

const SERVICE_ALIASES: Record<string, string> = {
  'marketing-brief': 'marketing-plan',
};

const PAYMENT_RESPONSE_HEADERS = [
  'X-Payment-Amount',
  'X-Payment-Asset',
  'X-Payment-Destination',
  'X-Payment-Memo-Hash',
  'X-Payment-Order-Id',
  'X-Payment-Network',
] as const;

const ALLOWED_REQUEST_HEADERS = 'Accept, Content-Type, X-Api-Key, Authorization, X-Payment, X-Payment-Order-Id';

const horizon = new Horizon.Server(HORIZON_URL);

function singleValue(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}

function headerValue(req: VercelRequest, name: string): string | undefined {
  const value = req.headers?.[name.toLowerCase()];
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0].trim();
  return undefined;
}

function resolveService(req: VercelRequest): ServiceDefinition | null {
  const queryService = singleValue(req.query?.service)?.trim();
  let requested = queryService;
  if (!requested) {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    const match = /^\/api\/x402\/([^/]+)\/?$/i.exec(pathname);
    if (match) {
      try {
        requested = decodeURIComponent(match[1]);
      } catch {
        requested = '';
      }
    }
  }
  const normalized = (requested ?? '').trim().toLowerCase();
  const canonical = SERVICE_ALIASES[normalized] ?? normalized;
  return SERVICES.get(canonical) ?? null;
}

function amountMatches(amount: string, expectedStroops: number): boolean {
  const value = Number(amount);
  if (!Number.isFinite(value)) return false;
  return Math.round(value * STROOPS_PER_XLM) === expectedStroops;
}

function applyX402Cors(req: VercelRequest, res: VercelResponse): void {
  applyCors(req, res);
  res.setHeader('Access-Control-Allow-Headers', ALLOWED_REQUEST_HEADERS);
  res.setHeader('Access-Control-Expose-Headers', PAYMENT_RESPONSE_HEADERS.join(', '));
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyX402Cors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!checkRateLimit(req, res, RATE_LIMIT)) return;

  const service = resolveService(req);
  if (!service) {
    return res.status(404).json({
      error: 'Unknown x402 service',
      services: [...SERVICES.keys()],
    });
  }

  const vendor = process.env.VENDOR_PUBLIC?.trim();
  if (!vendor || !StrKey.isValidEd25519PublicKey(vendor)) {
    return res.status(503).json({ error: 'Server configuration error' });
  }

  const paymentHeader = headerValue(req, 'x-payment');
  if (!paymentHeader) {
    const orderId = randomUUID();
    const memo = paymentMemo(`AI-BORA:${service.id}:${orderId}`);
    const memoHash = memo.toString('hex');
    res.setHeader('X-Payment-Amount', service.price);
    res.setHeader('X-Payment-Asset', 'XLM');
    res.setHeader('X-Payment-Destination', vendor);
    res.setHeader('X-Payment-Memo-Hash', memoHash);
    res.setHeader('X-Payment-Order-Id', orderId);
    res.setHeader('X-Payment-Network', NETWORK);
    return res.status(402).json({
      error: 'Payment Required',
      protocol: 'x402',
      service: service.id,
      serviceId: service.id,
      amount: service.price,
      asset: 'XLM',
      destination: vendor,
      orderId,
      memoHash,
      memoPreimage: `AI-BORA:${service.id}:${orderId}`,
      network: NETWORK,
      paymentHeader: 'X-Payment',
      orderHeader: 'X-Payment-Order-Id',
    });
  }

  const txHash = paymentHeader.toLowerCase();
  if (!TX_HASH_PATTERN.test(txHash)) {
    return res.status(400).json({ success: false, error: 'A valid X-Payment transaction hash is required' });
  }
  const orderId = headerValue(req, 'x-payment-order-id')
    ?? singleValue(req.query?.orderId)?.trim()
    ?? singleValue(req.query?.order_id)?.trim();
  if (!orderId || !ORDER_ID_PATTERN.test(orderId)) {
    return res.status(400).json({ success: false, error: 'A valid X-Payment-Order-Id is required' });
  }

  const expectedMemo = paymentMemo(`AI-BORA:${service.id}:${orderId}`);
  try {
    const db = getFirebaseAdminDb();
    if (!await checkSharedRateLimit(req, res, VERIFY_RATE_LIMIT)) return;

    const record = await horizon.transactions().transaction(txHash).call();
    if (!record?.successful) {
      return res.status(422).json({ success: false, error: 'Transaction was not successful' });
    }
    const tx = TransactionBuilder.fromXDR(record.envelope_xdr, NETWORK_PASSPHRASE);
    if (!(tx instanceof Transaction) || tx.operations.length !== 1 ||
        tx.memo.type !== 'hash' || !Buffer.from(tx.memo.value as Uint8Array).equals(expectedMemo)) {
      return res.status(422).json({ success: false, error: 'Transaction does not match the order' });
    }
    const operation = tx.operations[0];
    if (operation.type !== 'payment' || !operation.asset.isNative() ||
        operation.destination !== vendor ||
        !amountMatches(operation.amount, service.priceStroops)) {
      return res.status(422).json({ success: false, error: 'Transaction does not match the service payment' });
    }

    await db.collection('used_memos').doc(memoDocumentId(expectedMemo)).create({
      serviceId: service.id,
      orderId,
      txHash,
      usedAt: new Date(),
    });

    const deliverable = service.deliver();
    return res.status(200).json({
      success: true,
      protocol: 'x402',
      service: service.id,
      serviceId: service.id,
      orderId,
      txHash,
      network: NETWORK,
      output: deliverable.output,
      [deliverable.field]: deliverable.output,
      content: deliverable.content,
    });
  } catch (error) {
    const failure = error as { code?: unknown };
    if (failure.code === 6 || failure.code === 'already-exists') {
      return res.status(409).json({ success: false, error: 'Payment already verified' });
    }
    if (error instanceof NotFoundError) {
      return res.status(404).json({ success: false, error: `Transaction not found on Stellar ${NETWORK}` });
    }
    console.error('[X402Provider] Could not verify payment:', error);
    return res.status(503).json({ success: false, error: 'Payment verification unavailable' });
  }
}
