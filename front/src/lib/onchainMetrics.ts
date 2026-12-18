import { HORIZON_URL } from '../config/network';
import {
  PAYMENT_OPERATION_TYPES,
  VENDOR_PUBLIC,
  createAgentServiceMatchers,
  resolveAgentServiceId,
  type VendorPayment,
} from './agentPayments';

/**
 * Live on-chain metrics for the AI BORA provider account.
 * Read directly from the active network's Horizon — no hardcoded fallbacks.
 * The same paginated scan powers both the counters and the recent-payments
 * table so the landing page never mixes data from two different queries.
 */
const PAGE_LIMIT = 200;
const MAX_PAGES = 5;
export const RECENT_PAYMENT_LIMIT = 8;

export interface OnchainMetrics {
  /** Sum of incoming USDC payments to the vendor account. */
  usdcProcessed: number;
  usdcPayments: number;
  /** Sum of incoming native XLM payments to the vendor account. */
  xlmVolume: number;
  xlmPayments: number;
  /** Confirmed incoming payment operations to the vendor account. */
  confirmedPayments: number;
  /** Distinct transaction hashes among those confirmed payments. */
  confirmedTransactions: number;
  /** Distinct sending wallets that paid the vendor account (includes demo wallets). */
  uniquePayingWallets: number;
  /** Latest confirmed incoming payments from the same Horizon scan. */
  recentPayments: VendorPayment[];
  latestPaymentAt: string | null;
  scannedOperations: number;
  pagesFetched: number;
  /** True if pagination stopped at MAX_PAGES before reaching the end of history. */
  truncated: boolean;
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

export async function fetchVendorOnchainMetrics(signal?: AbortSignal): Promise<OnchainMetrics> {
  if (!VENDOR_PUBLIC) throw new Error('Set VITE_VENDOR_PUBLIC to load vendor metrics.');
  const firstUrl = HORIZON_URL
    + '/accounts/' + encodeURIComponent(VENDOR_PUBLIC)
    + '/payments?order=desc&limit=' + PAGE_LIMIT + '&join=transactions';

  let nextUrl: string | null = firstUrl;
  const visitedUrls = new Set<string>();
  const seenRecords = new Set<string>();
  const payers = new Set<string>();
  const transactions = new Set<string>();
  const serviceMatchers = await createAgentServiceMatchers();
  const recentPayments: VendorPayment[] = [];

  let usdcProcessed = 0;
  let usdcPayments = 0;
  let xlmVolume = 0;
  let xlmPayments = 0;
  let confirmedPayments = 0;
  let latestPaymentAt: string | null = null;
  let scannedOperations = 0;
  let pagesFetched = 0;
  let truncated = false;

  while (nextUrl && pagesFetched < MAX_PAGES && !visitedUrls.has(nextUrl)) {
    visitedUrls.add(nextUrl);
    const res = await fetch(nextUrl, {
      signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error('Horizon returned ' + res.status);

    const payload: unknown = await res.json();
    const data = asRecord(payload);
    const embedded = asRecord(data?._embedded);
    const records = embedded?.records;
    if (!Array.isArray(records)) {
      throw new Error('Unexpected Horizon response: missing payment records');
    }

    pagesFetched += 1;
    for (const raw of records) {
      scannedOperations += 1;
      const record = asRecord(raw);
      if (!record) continue;

      const id = asString(record.id) ?? asString(record.paging_token);
      if (id) {
        if (seenRecords.has(id)) continue;
        seenRecords.add(id);
      }

      const type = asString(record.type);
      if (!type || !PAYMENT_OPERATION_TYPES.has(type)) continue;
      if (asString(record.to) !== VENDOR_PUBLIC) continue;
      if (record.transaction_successful === false) continue;

      const amountRaw = asString(record.amount);
      const amount = amountRaw === null ? Number.NaN : Number.parseFloat(amountRaw);
      if (!Number.isFinite(amount) || amount <= 0) continue;

      confirmedPayments += 1;
      const txHash = asString(record.transaction_hash);
      if (txHash) transactions.add(txHash);
      const from = asString(record.from) ?? asString(record.source_account);
      if (from) payers.add(from);

      const assetType = asString(record.asset_type);
      const assetCode = asString(record.asset_code);
      if (assetType === 'native') {
        xlmVolume += amount;
        xlmPayments += 1;
      } else if (assetCode === 'USDC') {
        usdcProcessed += amount;
        usdcPayments += 1;
      }

      const createdAt = asString(record.created_at);
      if (createdAt && (!latestPaymentAt || createdAt > latestPaymentAt)) {
        latestPaymentAt = createdAt;
      }

      if (recentPayments.length < RECENT_PAYMENT_LIMIT) {
        const transaction = asRecord(record.transaction);
        recentPayments.push({
          id: id ?? `${txHash ?? 'op'}-${confirmedPayments}`,
          from: from ?? '',
          amount: String(amount),
          asset: assetType === 'native' ? 'XLM' : assetCode ?? assetType ?? 'UNKNOWN',
          createdAt: createdAt ?? '',
          txHash: txHash ?? '',
          serviceId: resolveAgentServiceId(
            amountRaw ?? '',
            assetType,
            asString(transaction?.memo_type),
            asString(transaction?.memo),
            serviceMatchers,
          ),
        });
      }
    }

    const links = asRecord(data?._links);
    const nextLink = asRecord(links?.next);
    const nextHref = asString(nextLink?.href);
    if (nextHref && records.length >= PAGE_LIMIT) {
      nextUrl = nextHref;
    } else {
      nextUrl = null;
    }
  }

  if (nextUrl && pagesFetched >= MAX_PAGES) truncated = true;

  const round = (n: number) => Math.round(n * 1e7) / 1e7;
  return {
    usdcProcessed: round(usdcProcessed),
    usdcPayments,
    xlmVolume: round(xlmVolume),
    xlmPayments,
    confirmedPayments,
    confirmedTransactions: transactions.size,
    uniquePayingWallets: payers.size,
    recentPayments,
    latestPaymentAt,
    scannedOperations,
    pagesFetched,
    truncated,
  };
}
