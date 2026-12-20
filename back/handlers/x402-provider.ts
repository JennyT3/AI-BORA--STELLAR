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
  'PaymentSplitter settles 70% to the collaborator and 30% to the company automatically.',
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

export type ServiceId = 'marketing-plan' | 'sales-script' | 'contract-draft';
export type GeneratedBy = 'llm' | 'template';

export interface Deliverable {
  output: string;
  field: 'brief' | 'script' | 'agreement';
  content: Record<string, unknown>;
  generatedBy: GeneratedBy;
  model: string | null;
}

interface ServiceDefinition {
  id: ServiceId;
  price: string;
  priceStroops: number;
}

const SERVICES = new Map<string, ServiceDefinition>([
  ['marketing-plan', { id: 'marketing-plan', price: '1.00', priceStroops: 10_000_000 }],
  ['sales-script', { id: 'sales-script', price: '1.00', priceStroops: 10_000_000 }],
  ['contract-draft', { id: 'contract-draft', price: '2.00', priceStroops: 20_000_000 }],
]);

// ---------------------------------------------------------------------------
// Optional server-side LLM generation
//
// When LLM_API_KEY (or OPENAI_API_KEY) is configured, the provider asks an
// OpenAI-compatible Chat Completions endpoint to draft the service content.
// Every failure path (missing key, bad config, HTTP error, timeout, malformed
// response, oversized/invalid content, network error) falls back to the
// deterministic templates above so no paid x402 request fails because of the
// optional LLM dependency. Environment variables are read per request so a
// server can enable/disable the feature or tests can toggle it without a
// reload. Prompts are static and contain no user input or secrets; API keys,
// prompts, and raw provider bodies are never logged.
// ---------------------------------------------------------------------------

export const LLM_DEFAULT_API_URL = 'https://api.openai.com/v1/chat/completions';
export const LLM_DEFAULT_MODEL = 'gpt-4o-mini';
export const LLM_DEFAULT_TIMEOUT_MS = 15_000;
export const LLM_MAX_TIMEOUT_MS = 120_000;
export const LLM_MAX_RESPONSE_BYTES = 64 * 1024;
export const LLM_MAX_OUTPUT_CHARS = 8_000;

interface LlmPrompt {
  system: string;
  user: string;
}

const LLM_PROMPTS: Record<ServiceId, LlmPrompt> = {
  'marketing-plan': {
    system:
      'You are a concise B2B marketing strategist for AI BORA, a Stellar-based payments platform for agencies and SMBs. ' +
      'Write factual, practical copy. Do not invent statistics, customer names, or guarantees. Return plain text only.',
    user:
      'Write a five-bullet marketing brief for AI BORA targeting SMBs and agencies that invoice clients and pay collaborators. ' +
      'Cover target audience, key message, channels, proof point, and call to action. ' +
      'Use exactly this format and nothing else:\n' +
      'MARKETING BRIEF\n' +
      '- <bullet 1>\n' +
      '- <bullet 2>\n' +
      '- <bullet 3>\n' +
      '- <bullet 4>\n' +
      '- <bullet 5>',
  },
  'sales-script': {
    system:
      'You are a concise B2B sales coach for AI BORA, a Stellar-based payments platform for agencies and SMBs. ' +
      'Write a practical discovery-to-next-step call script. Do not invent statistics or guarantees. Return plain text only.',
    user:
      'Write a ten-line sales script for AI BORA that opens a call, explains the value for agencies and SMBs, mentions on-chain ' +
      'proposal hashes and the x402 agent service option, handles custody concerns, and ends with a pilot next step. ' +
      'Use exactly this format and nothing else:\n' +
      'SALES SCRIPT\n' +
      '1. <line 1>\n' +
      '2. <line 2>\n' +
      '...\n' +
      '10. <line 10>',
  },
  'contract-draft': {
    system:
      'You are a legal template assistant. Draft a plain-language service agreement template for AI BORA providers and clients. ' +
      'Use bracketed placeholders instead of personal data. This is a template, not legal advice. Return plain text only.',
    user:
      'Write a concise service agreement template with a title, numbered sections for parties, services, fees and payment, ' +
      'Stellar payment terms (on-chain transaction hashes as proof of payment), deliverables and timeline, confidentiality, ' +
      'termination, governing law, and signature lines with placeholders. Return plain text only.',
  },
};

export type LlmFetch = typeof fetch;

export interface LlmLogger {
  warn: (message: string) => void;
}

export interface GenerateServiceOutputOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: LlmFetch;
  logger?: LlmLogger;
}

function readEnvValue(env: Record<string, string | undefined>, key: string): string | undefined {
  const value = env[key];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function resolveLlmTimeoutMs(env: Record<string, string | undefined>): number {
  const raw = readEnvValue(env, 'LLM_TIMEOUT_MS');
  if (!raw) return LLM_DEFAULT_TIMEOUT_MS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 1) {
    return LLM_DEFAULT_TIMEOUT_MS;
  }
  return Math.min(parsed, LLM_MAX_TIMEOUT_MS);
}

function resolveLlmApiUrl(env: Record<string, string | undefined>): string | null {
  const raw = readEnvValue(env, 'LLM_API_URL') ?? LLM_DEFAULT_API_URL;
  try {
    const url = new URL(raw);
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

function templateDeliverable(serviceId: ServiceId): Deliverable {
  switch (serviceId) {
    case 'marketing-plan':
      return {
        output: MARKETING_BRIEF,
        field: 'brief',
        content: { brief: MARKETING_BRIEF, bullets: MARKETING_BULLETS },
        generatedBy: 'template',
        model: null,
      };
    case 'sales-script':
      return {
        output: SALES_SCRIPT,
        field: 'script',
        content: { script: SALES_SCRIPT, lines: SALES_LINES },
        generatedBy: 'template',
        model: null,
      };
    case 'contract-draft':
      return {
        output: CONTRACT_DRAFT,
        field: 'agreement',
        content: { agreement: CONTRACT_DRAFT },
        generatedBy: 'template',
        model: null,
      };
  }
}

function extractLlmContent(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const first = choices[0];
  if (!first || typeof first !== 'object' || Array.isArray(first)) return null;
  const message = (first as { message?: unknown }).message;
  if (!message || typeof message !== 'object' || Array.isArray(message)) return null;
  const content = (message as { content?: unknown }).content;
  if (typeof content !== 'string') return null;
  const trimmed = content.trim();
  return trimmed || null;
}

function parseLlmServiceOutput(
  serviceId: ServiceId,
  content: string,
): { output: string; field: Deliverable['field']; content: Record<string, unknown> } | null {
  const lines = content.split(/\r?\n/).map((line) => line.trim());

  if (serviceId === 'marketing-plan') {
    const bullets = lines
      .filter((line) => /^[-*•]\s+/.test(line))
      .map((line) => line.replace(/^[-*•]\s+/, '').trim())
      .filter((line) => line.length > 0);
    if (bullets.length !== 5 || bullets.some((line) => line.length > 600)) return null;
    const output = ['MARKETING BRIEF', ...bullets.map((line) => `- ${line}`)].join('\n');
    return { output, field: 'brief', content: { brief: output, bullets } };
  }

  if (serviceId === 'sales-script') {
    const numbered = lines
      .map((line) => /^\d+[.)]\s+(.+)$/.exec(line))
      .filter((match): match is RegExpExecArray => match !== null)
      .map((match) => match[1].trim())
      .filter((line) => line.length > 0);
    if (numbered.length !== 10 || numbered.some((line) => line.length > 600)) return null;
    const output = ['SALES SCRIPT', ...numbered.map((line, index) => `${index + 1}. ${line}`)].join('\n');
    return { output, field: 'script', content: { script: output, lines: numbered } };
  }

  const agreement = content.trim();
  if (agreement.length < 80 || agreement.length > LLM_MAX_OUTPUT_CHARS) return null;
  return { output: agreement, field: 'agreement', content: { agreement } };
}

/**
 * Generate the deliverable for an x402 service. Uses the optional LLM when
 * configured and valid, otherwise returns the exact deterministic template.
 * Exported for tests (dependency injection) and reuse.
 */
export async function generateServiceOutput(
  serviceId: ServiceId,
  options: GenerateServiceOutputOptions = {},
): Promise<Deliverable> {
  const env = options.env ?? process.env;
  const logger = options.logger ?? console;
  const warnFallback = (reason: string) => {
    logger.warn(`[X402Provider] LLM unavailable for ${serviceId} (${reason}); using deterministic template`);
  };

  const apiKey = readEnvValue(env, 'LLM_API_KEY') ?? readEnvValue(env, 'OPENAI_API_KEY');
  if (!apiKey) {
    warnFallback('missing_api_key');
    return templateDeliverable(serviceId);
  }

  const apiUrl = resolveLlmApiUrl(env);
  if (!apiUrl) {
    warnFallback('invalid_api_url');
    return templateDeliverable(serviceId);
  }

  const model = readEnvValue(env, 'LLM_MODEL') ?? LLM_DEFAULT_MODEL;
  const timeoutMs = resolveLlmTimeoutMs(env);
  const prompt = LLM_PROMPTS[serviceId];
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (!prompt || typeof fetchImpl !== 'function') {
    warnFallback('llm_unavailable');
    return templateDeliverable(serviceId);
  }

  let rawBody: string;
  try {
    const response = await fetchImpl(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: prompt.system },
          { role: 'user', content: prompt.user },
        ],
        temperature: 0.4,
        max_tokens: 900,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      warnFallback(`http_${response.status}`);
      return templateDeliverable(serviceId);
    }

    const headers = response.headers as Headers | undefined;
    const contentLength = headers && typeof headers.get === 'function'
      ? Number(headers.get('content-length') ?? '')
      : NaN;
    if (Number.isFinite(contentLength) && contentLength > LLM_MAX_RESPONSE_BYTES) {
      warnFallback('response_too_large');
      return templateDeliverable(serviceId);
    }
    if (typeof response.text === 'function') {
      rawBody = await response.text();
    } else if (typeof response.json === 'function') {
      rawBody = JSON.stringify(await response.json());
    } else {
      throw new Error('Response body is not readable');
    }
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    const reason = name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network_error';
    warnFallback(reason);
    return templateDeliverable(serviceId);
  }

  if (Buffer.byteLength(rawBody, 'utf8') > LLM_MAX_RESPONSE_BYTES) {
    warnFallback('response_too_large');
    return templateDeliverable(serviceId);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    warnFallback('invalid_json');
    return templateDeliverable(serviceId);
  }

  const rawContent = extractLlmContent(payload);
  if (!rawContent) {
    warnFallback('invalid_response_shape');
    return templateDeliverable(serviceId);
  }
  if (rawContent.length > LLM_MAX_OUTPUT_CHARS) {
    warnFallback('output_too_large');
    return templateDeliverable(serviceId);
  }

  const parsed = parseLlmServiceOutput(serviceId, rawContent);
  if (!parsed) {
    warnFallback('invalid_service_output');
    return templateDeliverable(serviceId);
  }

  return {
    output: parsed.output,
    field: parsed.field,
    content: parsed.content,
    generatedBy: 'llm',
    model,
  };
}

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

// Stellar public key: Base32-encoded 32-byte key with 'G' prefix (56 chars).
function isValidStellarPublicKey(key: string): boolean {
  return /^G[A-Z2-7]{55}$/.test(key);
}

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
  if (!vendor || !isValidStellarPublicKey(vendor)) {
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
    // Load stellar-sdk dynamically to avoid CJS→ESM conflicts with its dependencies.
    const { Horizon, NotFoundError, Transaction, TransactionBuilder } = await import('@stellar/stellar-sdk');
    const db = getFirebaseAdminDb();
    if (!await checkSharedRateLimit(req, res, VERIFY_RATE_LIMIT)) return;

    const horizon = new Horizon.Server(HORIZON_URL);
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

    const deliverable = await generateServiceOutput(service.id);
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
      generatedBy: deliverable.generatedBy,
      model: deliverable.model,
      metadata: {
        generatedBy: deliverable.generatedBy,
        model: deliverable.model,
      },
    });
  } catch (error) {
    const { NotFoundError } = await import('@stellar/stellar-sdk').catch(() => ({ NotFoundError: null }));
    const failure = error as { code?: unknown };
    if (failure.code === 6 || failure.code === 'already-exists') {
      return res.status(409).json({ success: false, error: 'Payment already verified' });
    }
    if (NotFoundError && error instanceof NotFoundError) {
      return res.status(404).json({ success: false, error: `Transaction not found on Stellar ${NETWORK}` });
    }
    console.error('[X402Provider] Could not verify payment:', error);
    return res.status(503).json({ success: false, error: 'Payment verification unavailable' });
  }
}
