/**
 * Scheduled/admin split reconciliation job.
 *
 * GET/POST /api/reconcile-splits
 *   Auth: Authorization: Bearer $CRON_SECRET (Vercel Cron) or
 *         x-api-key: $INTERNAL_API_KEY. Safe-by-default: 503 when neither is
 *         configured; 401 otherwise. The legacy x-vercel-cron(-schedule)
 *         headers are recorded as metadata but never trusted as sole auth.
 *
 * Queries paid invoices with splitStatus=pending, retries stale ones (once per
 * invoice per run) through the existing lease/persisted-envelope reconciler,
 * and reports failed splits. `{ retryFailed: true }` (POST) or
 * `?retryFailed=true` (GET) opts into a guarded failed-split retry.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { timingSafeEqual } from 'node:crypto';
import { getFirebaseAdminDb } from '../api/_lib/firebaseAdmin.js';
import {
  applyCors,
  checkRateLimit,
  hasInternalApiKey,
  requireJsonBody,
} from '../api/_lib/security.js';
import { validateStellarNetworkConfig } from '../api/_lib/stellarNetwork.js';
import {
  reconcileInvoiceById,
  retryFailedSplit,
  type ReconcileInvoiceOutcome,
} from '../api/stellar-pay.js';

const RATE_LIMIT = { name: 'reconcile-splits', limit: 60, windowMs: 60_000 } as const;
const DEFAULT_STALE_MS = 5 * 60_000;
const DEFAULT_PENDING_ALERT_MS = 15 * 60_000;
const DEFAULT_RETRY_LIMIT = 25;
const MAX_RETRY_LIMIT = 200;
const MAX_SCAN_LIMIT = 500;
const WEBHOOK_TIMEOUT_MS = 3000;

type Trigger = 'stale_pending' | 'retry_failed';

interface ReconciliationAlert {
  code: string;
  severity: 'warning' | 'critical';
  message: string;
  count?: number;
  thresholdMs?: number;
  oldestPendingAgeMs?: number;
}

function envNumber(name: string, fallback: number, options: { min?: number; max?: number } = {}): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  const value = Math.floor(parsed);
  if (options.min !== undefined && value < options.min) return fallback;
  if (options.max !== undefined && value > options.max) return options.max;
  return value;
}

function safeErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 200);
  try {
    return String(error).slice(0, 200);
  } catch {
    return 'unknown error';
  }
}

function tokenSafeEqual(provided: string | null, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function bearerToken(req: VercelRequest): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim();
  return token || null;
}

function authenticate(
  req: VercelRequest,
  res: VercelResponse,
): 'vercel-cron' | 'internal-api-key' | null {
  const cronSecret = process.env.CRON_SECRET?.trim() || undefined;
  const internalKeyConfigured = Boolean(process.env.INTERNAL_API_KEY?.trim());
  if (!cronSecret && !internalKeyConfigured) {
    res.status(503).json({
      error: 'Endpoint disabled',
      message: 'Configure CRON_SECRET or INTERNAL_API_KEY to enable split reconciliation.',
    });
    return null;
  }

  if (internalKeyConfigured && hasInternalApiKey(req)) return 'internal-api-key';
  if (cronSecret && tokenSafeEqual(bearerToken(req), cronSecret)) return 'vercel-cron';

  res.status(401).json({ error: 'Unauthorized' });
  return null;
}

function parseBoolean(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0' || normalized === '') return false;
  }
  return null;
}

function toMillis(value: unknown): number | null {
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isFinite(time) ? time : null;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (value && typeof value === 'object') {
    const candidate = value as {
      toMillis?: () => number;
      toDate?: () => Date;
      _seconds?: number;
      seconds?: number;
    };
    if (typeof candidate.toMillis === 'function') {
      const time = candidate.toMillis();
      return Number.isFinite(time) ? time : null;
    }
    if (typeof candidate.toDate === 'function') {
      const time = candidate.toDate().getTime();
      return Number.isFinite(time) ? time : null;
    }
    if (typeof candidate._seconds === 'number' && Number.isFinite(candidate._seconds)) {
      return candidate._seconds * 1000;
    }
    if (typeof candidate.seconds === 'number' && Number.isFinite(candidate.seconds)) {
      return candidate.seconds * 1000;
    }
  }
  return null;
}

function invoicePaidMillis(invoice: Record<string, unknown>): number | null {
  return toMillis(invoice.paidAt) ?? toMillis(invoice.paymentDate);
}

type Database = ReturnType<typeof getFirebaseAdminDb>;
type QueryDoc = { id: string; data: Record<string, unknown> };

async function fetchInvoicesBySplitStatus(
  db: Database,
  status: 'pending' | 'failed',
  limit: number,
): Promise<QueryDoc[]> {
  // Equality-only queries need no composite index and still include legacy
  // documents that lack paidAt/paymentDate. Ordering happens in memory below.
  const snapshot = await db.collection('invoices')
    .where('splitStatus', '==', status)
    .limit(limit)
    .get();
  return (snapshot.docs ?? []).map((doc) => ({
    id: doc.id,
    data: (doc.data() ?? {}) as Record<string, unknown>,
  }));
}

function sortByAge(docs: QueryDoc[], now: number): Array<QueryDoc & { ageMs: number | null }> {
  return docs
    .map((doc) => {
      const paidMillis = invoicePaidMillis(doc.data);
      return {
        ...doc,
        paidMillis,
        ageMs: paidMillis === null ? null : Math.max(0, now - paidMillis),
      };
    })
    .sort((a, b) => {
      // Unknown/missing payment timestamps are treated as oldest so legacy
      // pending splits are not starved behind newer records.
      if (a.paidMillis === null && b.paidMillis !== null) return -1;
      if (b.paidMillis === null && a.paidMillis !== null) return 1;
      if (a.paidMillis !== b.paidMillis) return (a.paidMillis ?? 0) - (b.paidMillis ?? 0);
      return a.id.localeCompare(b.id);
    });
}

async function postAlertWebhook(payload: Record<string, unknown>): Promise<void> {
  const webhook = process.env.SPLIT_ALERT_WEBHOOK_URL?.trim();
  if (!webhook) return;
  try {
    if (!/^https?:\/\//i.test(webhook)) throw new Error('invalid webhook URL');
    await fetch(webhook, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });
  } catch {
    // Failures are swallowed so alerting cannot break reconciliation or leak
    // a webhook URL that might embed a secret token.
    console.error(JSON.stringify({
      event: 'split_reconcile_alert_webhook_failed',
      timestamp: new Date().toISOString(),
    }));
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  applyCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const actor = authenticate(req, res);
  if (!actor) return;
  if (!checkRateLimit(req, res, RATE_LIMIT)) return;

  if (req.method === 'POST' && req.body !== undefined) {
    const contentType = req.headers['content-type'];
    if (contentType !== undefined) {
      if (!requireJsonBody(req, res)) return;
    } else if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Request body must be a JSON object' });
    }
  }

  // Resolve retryFailed from POST body or GET/POST query string.
  let retryFailed = false;
  const queryValue = req.query?.retryFailed;
  const bodyValue = req.method === 'POST' && req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? (req.body as Record<string, unknown>).retryFailed
    : undefined;

  if (queryValue !== undefined) {
    if (Array.isArray(queryValue)) {
      return res.status(400).json({ error: 'retryFailed must be a boolean' });
    }
    const parsed = parseBoolean(queryValue);
    if (parsed === null) return res.status(400).json({ error: 'retryFailed must be a boolean' });
    retryFailed = parsed;
  }
  if (bodyValue !== undefined) {
    const parsed = parseBoolean(bodyValue);
    if (parsed === null) return res.status(400).json({ error: 'retryFailed must be a boolean' });
    if (queryValue !== undefined && retryFailed !== parsed) {
      return res.status(400).json({ error: 'Conflicting retryFailed values' });
    }
    retryFailed = parsed;
  }

  try {
    validateStellarNetworkConfig(process.env);
  } catch (error) {
    const message = safeErrorMessage(error);
    console.error(JSON.stringify({
      event: 'split_reconcile_config_error',
      timestamp: new Date().toISOString(),
      level: 'error',
      actor,
      error: message,
    }));
    return res.status(503).json({
      success: false,
      error: 'Server configuration error',
      message,
    });
  }

  const started = Date.now();
  const startedAt = new Date(started).toISOString();
  const staleMs = envNumber('SPLIT_STALE_MS', DEFAULT_STALE_MS, { min: 0 });
  const pendingAlertMs = envNumber('SPLIT_PENDING_ALERT_MS', DEFAULT_PENDING_ALERT_MS, { min: 0 });
  const retryLimit = envNumber('SPLIT_RECONCILE_LIMIT', DEFAULT_RETRY_LIMIT, { min: 1, max: MAX_RETRY_LIMIT });
  const scanLimit = Math.min(MAX_SCAN_LIMIT, Math.max(retryLimit * 4, 100));

  try {
    const db = getFirebaseAdminDb();
    const [pendingDocs, failedDocs] = await Promise.all([
      fetchInvoicesBySplitStatus(db, 'pending', scanLimit),
      fetchInvoicesBySplitStatus(db, 'failed', scanLimit),
    ]);

    const now = Date.now();
    const sortedPending = sortByAge(pendingDocs, now);
    const stalePending = sortedPending.filter(
      (doc) => doc.ageMs === null || doc.ageMs >= staleMs,
    );
    const undatedPendingCount = sortedPending.filter((doc) => doc.ageMs === null).length;
    const finiteAges = sortedPending
      .map((doc) => doc.ageMs)
      .filter((age): age is number => age !== null);
    const oldestPendingAgeMs = finiteAges.length > 0 ? Math.max(...finiteAges) : 0;
    const pendingCount = pendingDocs.length;
    const stalePendingCount = stalePending.length;
    const failedCount = failedDocs.length;

    const results: Array<ReconcileInvoiceOutcome & { trigger: Trigger }> = [];
    const errors: Array<{ invoiceId: string; trigger: Trigger; error: string }> = [];
    const processed = new Set<string>();
    let retriedCount = 0;
    let succeededCount = 0;
    let failedRetryCount = 0;
    let errorCount = 0;

    async function runOne(
      invoiceId: string,
      trigger: Trigger,
      operation: (database: Database, id: string) => Promise<ReconcileInvoiceOutcome>,
    ) {
      if (processed.has(invoiceId)) return;
      processed.add(invoiceId);
      retriedCount += 1;
      let outcome: ReconcileInvoiceOutcome;
      try {
        outcome = await operation(db, invoiceId);
      } catch (error) {
        outcome = {
          invoiceId,
          attempted: false,
          splitStatus: null,
          txHash: null,
          error: safeErrorMessage(error),
        };
      }
      if (outcome.error) {
        errorCount += 1;
        errors.push({ invoiceId, trigger, error: outcome.error });
      }
      if (outcome.splitStatus === 'succeeded') succeededCount += 1;
      if (outcome.splitStatus === 'failed') failedRetryCount += 1;
      results.push({ ...outcome, trigger });
    }

    for (const doc of stalePending.slice(0, retryLimit)) {
      await runOne(doc.id, 'stale_pending', reconcileInvoiceById);
    }

    if (retryFailed) {
      const sortedFailed = sortByAge(failedDocs, now);
      for (const doc of sortedFailed.slice(0, retryLimit)) {
        await runOne(doc.id, 'retry_failed', retryFailedSplit);
      }
    }

    const alerts: ReconciliationAlert[] = [];
    if (failedCount > 0) {
      alerts.push({
        code: 'SPLIT_FAILED',
        severity: 'critical',
        message: `${failedCount} invoice(s) have failed splits requiring review`,
        count: failedCount,
      });
    }
    if (stalePendingCount > 0) {
      alerts.push({
        code: 'SPLIT_STALE_PENDING',
        severity: 'warning',
        message: `${stalePendingCount} pending split(s) older than ${staleMs}ms require reconciliation`,
        count: stalePendingCount,
        thresholdMs: staleMs,
      });
    }
    if (pendingCount > 0 && oldestPendingAgeMs >= pendingAlertMs) {
      alerts.push({
        code: 'SPLIT_PENDING_AGE',
        severity: 'warning',
        message: `Oldest pending split is ${oldestPendingAgeMs}ms old (threshold ${pendingAlertMs}ms)`,
        oldestPendingAgeMs,
        thresholdMs: pendingAlertMs,
      });
    }
    if (errorCount > 0 || failedRetryCount > 0) {
      alerts.push({
        code: 'SPLIT_RECONCILE_FAILURES',
        severity: 'critical',
        message: `${errorCount} reconciliation error(s), ${failedRetryCount} retry outcome(s) failed`,
        count: errorCount + failedRetryCount,
      });
    }

    const finished = Date.now();
    const durationMs = finished - started;
    const metrics = {
      pendingCount,
      stalePendingCount,
      failedCount,
      oldestPendingAgeMs,
      undatedPendingCount,
      retriedCount,
      succeededCount,
      failedRetryCount,
      errorCount,
      durationMs,
    };
    const finishedAt = new Date(finished).toISOString();
    const cronHeader = req.headers['x-vercel-cron'];
    const cronSchedule = req.headers['x-vercel-cron-schedule'];
    const cronMetadata = {
      cronHeader: typeof cronHeader === 'string' ? cronHeader : Boolean(cronHeader),
      cronSchedule: typeof cronSchedule === 'string' ? cronSchedule.slice(0, 64) : null,
    };

    const logPayload = {
      event: 'split_reconcile',
      timestamp: finishedAt,
      level: alerts.length > 0 ? 'warn' : 'info',
      actor,
      ...cronMetadata,
      metrics,
      alerts: alerts.map((alert) => alert.code),
      retriedIds: results.map((result) => result.invoiceId),
      retryFailedRequested: retryFailed,
    };
    console.log(JSON.stringify(logPayload));

    if (alerts.length > 0) {
      const alertPayload = {
        event: 'split_reconcile_alert',
        level: 'alert',
        alert: '[ALERT]',
        timestamp: finishedAt,
        actor,
        ...cronMetadata,
        metrics,
        alerts,
      };
      console.error('[ALERT] ' + JSON.stringify(alertPayload));
      await postAlertWebhook({
        event: 'split_reconcile_alert',
        timestamp: finishedAt,
        actor,
        metrics,
        alerts,
      });
    }

    return res.status(200).json({
      success: true,
      startedAt,
      finishedAt,
      durationMs,
      metrics,
      retryFailedRequested: retryFailed,
      retried: results,
      errors,
      alerts,
    });
  } catch (error) {
    const message = safeErrorMessage(error);
    console.error(JSON.stringify({
      event: 'split_reconcile_failed',
      timestamp: new Date().toISOString(),
      level: 'error',
      actor,
      error: message,
    }));
    return res.status(503).json({
      success: false,
      error: 'Reconciliation failed',
      message,
    });
  }
}
