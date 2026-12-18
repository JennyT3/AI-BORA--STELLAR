import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { EXPLORER_URLS } from '../config/contracts';
import { networkLabel } from '../config/network';
import { VENDOR_PUBLIC } from '../lib/agentPayments';
import { fetchVendorOnchainMetrics, type OnchainMetrics } from '../lib/onchainMetrics';

export interface OnchainMetricsState {
  status: 'loading' | 'ready' | 'error';
  data: OnchainMetrics | null;
  error: string | null;
  retry: () => void;
}

export function useOnchainMetrics(): OnchainMetricsState {
  const [status, setStatus] = useState<OnchainMetricsState['status']>('loading');
  const [data, setData] = useState<OnchainMetrics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(a => a + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    setStatus('loading');
    setData(null);
    setError(null);
    fetchVendorOnchainMetrics(controller.signal)
      .then(result => {
        if (!alive) return;
        setData(result);
        setStatus('ready');
      })
      .catch((err: unknown) => {
        if (!alive || controller.signal.aborted) return;
        setData(null);
        setError(err instanceof Error ? err.message : 'Horizon request failed');
        setStatus('error');
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [attempt]);

  return { status, data, error, retry };
}

const integerFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const usdcFormat = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const xlmFormat = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

interface MetricView {
  key: string;
  label: string;
  value: string;
  sub: string;
}

function buildMetricViews(state: OnchainMetricsState): MetricView[] {
  const placeholder = state.status === 'error' ? 'Horizon unavailable' : 'Loading from Horizon…';
  if (state.status !== 'ready' || !state.data) {
    return [
      { key: 'usdc', label: 'USDC received', value: '—', sub: placeholder },
      { key: 'xlm', label: 'XLM received', value: '—', sub: placeholder },
      { key: 'wallets', label: 'Unique paying wallets', value: '—', sub: placeholder },
      { key: 'payments', label: 'Confirmed incoming payments', value: '—', sub: placeholder },
    ];
  }

  const d = state.data;
  const coverage = d.truncated
    ? `latest ${integerFormat.format(d.scannedOperations)} Horizon ops`
    : 'full Horizon payment history';

  return [
    {
      key: 'usdc',
      label: 'USDC received',
      value: `${usdcFormat.format(d.usdcProcessed)} USDC`,
      sub: `${integerFormat.format(d.usdcPayments)} incoming USDC payment${d.usdcPayments === 1 ? '' : 's'}`,
    },
    {
      key: 'xlm',
      label: 'XLM received',
      value: `${xlmFormat.format(d.xlmVolume)} XLM`,
      sub: `${integerFormat.format(d.xlmPayments)} incoming XLM payment${d.xlmPayments === 1 ? '' : 's'}`,
    },
    {
      key: 'wallets',
      label: 'Unique paying wallets',
      value: integerFormat.format(d.uniquePayingWallets),
      sub: 'distinct sender addresses (incl. demo wallets)',
    },
    {
      key: 'payments',
      label: 'Confirmed incoming payments',
      value: integerFormat.format(d.confirmedPayments),
      sub: coverage,
    },
  ];
}

function MetricsHead({ state }: { state: OnchainMetricsState }) {
  return (
    <div className="ab-metrics-head">
      <span className="ab-metrics-title">
        <span
          className={'ab-live-dot' + (state.status === 'error' ? ' err' : '')}
          aria-hidden="true"
        />
        Live on-chain metrics <span className="ab-muted">· {networkLabel}</span>
      </span>
      {state.status === 'loading' && (
        <span className="ab-metrics-status" role="status">Loading from Horizon…</span>
      )}
      {state.status === 'error' && (
        <span className="ab-metrics-status ab-metrics-error" role="alert">
          Horizon unavailable
          <button type="button" className="ab-metrics-retry" onClick={state.retry}>
            <RefreshCw size={11} aria-hidden="true" /> Retry
          </button>
        </span>
      )}
      {state.status === 'ready' && state.data?.truncated && (
        <span className="ab-metrics-status">
          Latest {integerFormat.format(state.data.scannedOperations)} operations scanned
        </span>
      )}
    </div>
  );
}

function MetricCards({ state }: { state: OnchainMetricsState }) {
  const metrics = buildMetricViews(state);
  const accountUrl = EXPLORER_URLS.account(VENDOR_PUBLIC);
  return (
    <div className="ab-metric-grid">
      {metrics.map(m => (
        <a
          key={m.key}
          className="ab-metric"
          href={accountUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${m.label}: ${m.value}. ${m.sub}. Verify on Stellar Expert.`}
        >
          <span className="ab-metric-label">
            {m.label}
            <ExternalLink size={11} aria-hidden="true" />
          </span>
          <span className="ab-metric-value">{m.value}</span>
          <span className="ab-metric-sub">{m.sub}</span>
        </a>
      ))}
    </div>
  );
}

/** Compact live metrics strip shown in the hero, above the fold. */
export function HeroOnchainMetrics({ state }: { state: OnchainMetricsState }) {
  return (
    <div
      className="ab-hero-metrics"
      aria-busy={state.status === 'loading'}
      aria-label={`Live on-chain metrics from ${networkLabel} Horizon`}
    >
      <MetricsHead state={state} />
      <MetricCards state={state} />
      {state.status === 'error' && (
        <p className="ab-metrics-foot ab-muted">
          Could not reach Horizon{state.error ? ` (${state.error})` : ''}. Values stay blank instead of showing cached numbers — verify directly on Stellar Expert.
        </p>
      )}
      {state.status === 'ready' && (
        <p className="ab-metrics-foot ab-muted">
          Source: {networkLabel} Horizon · incoming payments to provider {VENDOR_PUBLIC.slice(0, 4)}…{VENDOR_PUBLIC.slice(-4)}. Click any metric to verify on Stellar Expert.
        </p>
      )}
    </div>
  );
}

/** Expanded live metrics for the Live on-chain activity section. */
export function ActivityOnchainMetrics({ state }: { state: OnchainMetricsState }) {
  return (
    <div
      className="ab-activity-metrics"
      aria-busy={state.status === 'loading'}
      aria-label={`Live on-chain activity metrics from ${networkLabel} Horizon`}
    >
      <MetricsHead state={state} />
      {state.status === 'error' && (
        <div className="ab-alert ab-alert-warn" role="alert">
          Could not load live metrics from Horizon{state.error ? ` (${state.error})` : ''}.
          {' '}
          <a href={EXPLORER_URLS.account(VENDOR_PUBLIC)} target="_blank" rel="noopener noreferrer">
            Open Stellar Expert
          </a>
        </div>
      )}
      <MetricCards state={state} />
    </div>
  );
}
