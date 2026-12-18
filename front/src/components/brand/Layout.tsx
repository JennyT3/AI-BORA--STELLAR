import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { AlertTriangle, LogOut, Menu, X, ExternalLink, RefreshCw, Wallet } from 'lucide-react';
import { CONTRACT_IDS, EXPLORER_URLS } from '../../config/contracts';
import { EXPLORER_BASE, networkLabel } from '../../config/network';
import { useFreighter } from '../../hooks/useFreighter';
import '../../styles/brand.css';

export const GITHUB_URL = 'https://github.com/JennyT3/AI-BORA--STELLAR';

export function shortAddr(a: string, n = 6) {
  return a.length > n * 2 ? `${a.slice(0, n)}…${a.slice(-4)}` : a;
}

function shortNetworkLabel(label: string | null | undefined): string {
  if (!label) return 'Unknown';
  return label.replace(/^Stellar\s+/i, '');
}

function formatXlmBalance(balance: string): string {
  const value = Number(balance);
  if (!Number.isFinite(value)) return balance;
  return value.toLocaleString('en-US', { maximumFractionDigits: 7 });
}

export function BrandLogo() {
  return (
    <Link href="/" className="ab-logo" aria-label="AI BORA home">
      <img src="/logo-mark.png" alt="" width={28} height={28} />
      <span>Ai Bora</span>
      <span className="sep" aria-hidden="true" />
      <span className="stellar" role="img" aria-label="Stellar" />
    </Link>
  );
}

function scrollToHash(hash: string) {
  const el = document.querySelector(hash);
  if (el) {
    el.scrollIntoView({ behavior: 'smooth' });
    history.pushState(null, '', window.location.pathname + hash);
  } else {
    window.location.href = '/' + hash;
  }
}

export function Nav() {
  const [open, setOpen] = useState(false);
  const [location] = useLocation();
  const navRef = useRef<HTMLElement>(null);
  const freighter = useFreighter();
  useEffect(() => { setOpen(false); }, [location]);

  // Focus trap and Escape key for mobile menu
  useEffect(() => {
    if (!open) return;
    const nav = navRef.current;
    if (!nav) return;
    const focusable = nav.querySelectorAll<HTMLElement>('a, button');
    focusable[0]?.focus();
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); return; }
      if (e.key !== 'Tab' || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first) { e.preventDefault(); last.focus(); }
      } else {
        if (document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open]);

  const isDemo = location.startsWith('/agent-x402-demo') || location.startsWith('/demo');
  const walletConnected = freighter.connected && Boolean(freighter.publicKey);
  const actualNetworkLabel = freighter.actualNetworkLabel;
  const networkWarning = freighter.networkError || freighter.networkMismatchMessage;

  let networkIndicator: ReactNode = null;
  if (walletConnected) {
    if (freighter.networkMatches === true) {
      const activeLabel = actualNetworkLabel ?? networkLabel;
      networkIndicator = (
        <span
          className="ab-wallet-net ab-wallet-net-ok"
          title={`Freighter active network: ${activeLabel} (matches expected ${networkLabel})`}
          aria-label={`Active network ${activeLabel}, matches expected ${networkLabel}`}
        >
          <span className="ab-wallet-dot" aria-hidden="true" />
          {activeLabel}
        </span>
      );
    } else if (freighter.networkMatches === false) {
      const activeShort = shortNetworkLabel(actualNetworkLabel);
      const expectedShort = shortNetworkLabel(networkLabel);
      const message = networkWarning
        || `Expected ${networkLabel}, but Freighter is on ${actualNetworkLabel ?? 'an unsupported network'}.`;
      networkIndicator = (
        <span
          className="ab-wallet-net ab-wallet-net-warn"
          role="status"
          aria-live="polite"
          title={message}
          aria-label={`Network mismatch: ${message}`}
        >
          <AlertTriangle size={11} aria-hidden="true" />
          Wrong: {activeShort} ≠ {expectedShort}
        </span>
      );
    } else if (networkWarning) {
      networkIndicator = (
        <span
          className="ab-wallet-net ab-wallet-net-warn"
          role="status"
          aria-live="polite"
          title={`${networkWarning} Expected ${networkLabel}.`}
          aria-label={`Network warning: ${networkWarning}. Expected ${networkLabel}.`}
        >
          <AlertTriangle size={11} aria-hidden="true" />
          Network error (need {shortNetworkLabel(networkLabel)})
        </span>
      );
    } else {
      networkIndicator = (
        <span
          className="ab-wallet-net ab-wallet-net-checking"
          title={`Checking Freighter network (expected ${networkLabel})`}
        >
          Checking {shortNetworkLabel(networkLabel)} network…
        </span>
      );
    }
  }

  let balanceText = 'Balance unavailable';
  let balanceTitle = 'Native XLM balance is unavailable';
  let balanceAria = 'Balance unavailable';
  let balanceClass = 'ab-wallet-balance';
  if (freighter.balanceLoading && freighter.balance === null) {
    balanceText = 'Loading balance…';
    balanceTitle = `Loading native XLM balance on ${networkLabel}`;
    balanceAria = balanceTitle;
    balanceClass += ' is-loading';
  } else if (freighter.balance !== null) {
    const formatted = formatXlmBalance(freighter.balance);
    balanceText = `${formatted} XLM`;
    balanceTitle = `Native XLM balance on ${networkLabel}${freighter.balanceLoading ? ' (refreshing…)' : ''}`;
    balanceAria = `XLM balance: ${formatted}`;
    if (freighter.balanceLoading) balanceClass += ' is-loading';
  } else if (freighter.balanceUnavailable) {
    balanceTitle = freighter.balanceError || 'Could not load native XLM balance';
    balanceAria = `Balance unavailable: ${balanceTitle}`;
    balanceClass += ' is-unavailable';
  }

  return (
    <header className="ab-nav">
      <div className="ab-container ab-nav-inner">
        <div className="ab-brand-group">
          <BrandLogo />
          <span className="ab-net" title={`All activity runs on ${networkLabel}`}>{networkLabel}</span>
        </div>
        <nav ref={navRef} className={'ab-nav-links' + (open ? ' open' : '')} aria-label="Main">
          <a className="ab-nav-link" href="/#how-it-works" onClick={e => { e.preventDefault(); scrollToHash('#how-it-works'); }}>How it works</a>
          <a className="ab-nav-link" href="/#payments" onClick={e => { e.preventDefault(); scrollToHash('#payments'); }}>Payments</a>
          <a className="ab-nav-link" href="/#contracts" onClick={e => { e.preventDefault(); scrollToHash('#contracts'); }}>Contracts</a>
          <Link className="ab-nav-link" href="/agent-x402-demo" aria-current={isDemo ? 'page' : undefined}>Live demo</Link>
          <Link className="ab-nav-link" href="/boveda" aria-current={location.startsWith('/boveda') || location.startsWith('/vault') ? 'page' : undefined}>Bóveda</Link>
          {isDemo && (
            <span
              className="ab-nav-demo-note"
              title="The XLM agent demo uses a temporary in-browser testnet wallet — no Freighter extension is required."
            >
              XLM demo · no wallet extension needed
            </span>
          )}
          {!isDemo && (walletConnected && freighter.publicKey ? (
            <div className="ab-wallet" role="group" aria-label="Connected Freighter wallet">
              <div className="ab-wallet-row">
                <span
                  className="ab-wallet-key ab-mono"
                  title={freighter.publicKey}
                  aria-label={`Connected wallet ${freighter.publicKey}`}
                >
                  <Wallet size={12} aria-hidden="true" />
                  {shortAddr(freighter.publicKey, 6)}
                </span>
                {networkIndicator}
              </div>
              <div className="ab-wallet-row ab-wallet-row-actions">
                <span
                  className={balanceClass}
                  title={balanceTitle}
                  aria-label={balanceAria}
                  aria-busy={freighter.balanceLoading}
                >
                  {balanceText}
                </span>
                <button
                  type="button"
                  className="ab-wallet-icon-btn"
                  onClick={() => void freighter.refreshBalance()}
                  disabled={freighter.balanceLoading}
                  aria-label={freighter.balanceLoading ? 'Refreshing XLM balance' : 'Refresh XLM balance'}
                  title={freighter.balanceLoading ? 'Refreshing XLM balance…' : 'Refresh XLM balance'}
                >
                  <RefreshCw size={12} className={freighter.balanceLoading ? 'ab-spin' : undefined} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="ab-wallet-disconnect"
                  onClick={freighter.disconnect}
                  aria-label={`Disconnect wallet ${shortAddr(freighter.publicKey, 6)}`}
                  title="Disconnect wallet (no page reload)"
                >
                  <LogOut size={12} aria-hidden="true" />
                  Disconnect
                </button>
              </div>
            </div>
          ) : !freighter.installed && !freighter.loading ? (
            <a
              className="ab-btn ab-btn-secondary ab-btn-sm ab-wallet-btn"
              href="https://www.freighter.app"
              target="_blank"
              rel="noopener noreferrer"
              title="Install Freighter — only needed for client USDC invoice payments (not the XLM agent demo)"
              aria-label="Install Freighter wallet extension for client USDC invoices (not needed for XLM agent demo; opens in new tab)"
            >
              <Wallet size={13} aria-hidden="true" />
              Install Freighter
            </a>
          ) : (
            <button
              type="button"
              className="ab-btn ab-btn-secondary ab-btn-sm ab-wallet-btn"
              onClick={() => void freighter.requestAccess()}
              disabled={freighter.loading}
              aria-busy={freighter.loading}
              aria-label={
                freighter.loading
                  ? 'Connecting to Freighter wallet'
                  : freighter.error
                    ? `Connect Freighter wallet (last error: ${freighter.error})`
                    : 'Connect Freighter wallet for client USDC invoices (not needed for XLM agent demo)'
              }
              title={freighter.error || 'Connect Freighter — only needed for client USDC invoice payments (not the XLM agent demo)'}
            >
              <Wallet size={13} aria-hidden="true" />
              {freighter.loading ? 'Connecting…' : 'Connect Freighter'}
            </button>
          ))}
        </nav>
        <button
          type="button"
          className="ab-menu-btn"
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          onClick={() => setOpen(o => !o)}
        >
          {open ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="ab-footer">
      <div className="ab-container ab-footer-grid">
        <div>
          <BrandLogo />
        </div>
        <div>
          <div className="ab-footer-links">
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">GitHub <ExternalLink size={11} style={{ display: 'inline', verticalAlign: 'middle' }} /></a>
            <a href={EXPLORER_BASE} target="_blank" rel="noopener noreferrer">Stellar Expert</a>
          </div>
          <p>
            PaymentSplitter{' '}
            <a href={EXPLORER_URLS.contract(CONTRACT_IDS.PAYMENT_SPLITTER)} target="_blank" rel="noopener noreferrer">
              <code>{shortAddr(CONTRACT_IDS.PAYMENT_SPLITTER, 8)}</code>
            </a>
          </p>
        </div>
      </div>
    </footer>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  useEffect(() => {
    // Scroll to hash targets (e.g. /#how-it-works) after route changes.
    const hash = window.location.hash;
    if (hash) {
      const el = document.querySelector(hash);
      if (el) { el.scrollIntoView({ behavior: 'smooth' }); return; }
    }
    window.scrollTo(0, 0);
  }, [location]);

  return (
    <div className="ab">
      <Nav />
      <div className="ab-main" style={{ display: 'flex', flexDirection: 'column' }}>{children}</div>
      <Footer />
    </div>
  );
}
