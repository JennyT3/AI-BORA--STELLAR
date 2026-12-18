import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { Menu, X, ExternalLink, Wallet } from 'lucide-react';
import { CONTRACT_IDS, EXPLORER_URLS } from '../../config/contracts';
import { EXPLORER_BASE, network, networkLabel } from '../../config/network';
import { useFreighter } from '../../hooks/useFreighter';
import '../../styles/brand.css';

export const GITHUB_URL = 'https://github.com/JennyT3/AI-BORA--STELLAR';

export function shortAddr(a: string, n = 6) {
  return a.length > n * 2 ? `${a.slice(0, n)}…${a.slice(-4)}` : a;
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

  return (
    <header className="ab-nav">
      <div className="ab-container ab-nav-inner">
        <BrandLogo />
        <nav ref={navRef} className={'ab-nav-links' + (open ? ' open' : '')} aria-label="Main">
          <a className="ab-nav-link" href="/#how-it-works" onClick={e => { e.preventDefault(); scrollToHash('#how-it-works'); }}>How it works</a>
          <a className="ab-nav-link" href="/#payments" onClick={e => { e.preventDefault(); scrollToHash('#payments'); }}>Payments</a>
          <a className="ab-nav-link" href="/#contracts" onClick={e => { e.preventDefault(); scrollToHash('#contracts'); }}>Contracts</a>
          <Link className="ab-nav-link" href="/agent-x402-demo" aria-current={isDemo ? 'page' : undefined}>Live demo</Link>
          <Link className="ab-nav-link" href="/boveda" aria-current={location.startsWith('/boveda') || location.startsWith('/vault') ? 'page' : undefined}>Bóveda</Link>
          <span className="ab-net" title={`All activity runs on the Stellar ${network} network`}>{networkLabel}</span>
          <Link className="ab-btn ab-btn-primary ab-btn-sm" href="/agent-x402-demo">Try the demo</Link>
          {freighter.connected && freighter.publicKey ? (
            <button
              className="ab-wallet-chip"
              title={`${freighter.publicKey} · Click to disconnect`}
              onClick={() => window.location.reload()}
              aria-label={`Wallet connected: ${freighter.publicKey}. Click to disconnect.`}
            >
              <Wallet size={13} />
              {shortAddr(freighter.publicKey, 6)}
            </button>
          ) : !freighter.installed && !freighter.loading ? (
            <a
              className="ab-btn ab-btn-secondary ab-btn-sm ab-wallet-btn"
              href="https://www.freighter.app"
              target="_blank"
              rel="noopener noreferrer"
              title="Install Freighter to connect a Stellar wallet"
            >
              <Wallet size={13} />
              Install wallet
            </a>
          ) : (
            <button
              className="ab-btn ab-btn-secondary ab-btn-sm ab-wallet-btn"
              onClick={() => void freighter.requestAccess()}
              disabled={freighter.loading}
              aria-busy={freighter.loading}
              title="Connect Freighter wallet"
            >
              <Wallet size={13} />
              {freighter.loading ? 'Connecting…' : 'Connect wallet'}
            </button>
          )}
        </nav>
        <button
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
            <Link href="/agent-x402-demo">Live demo</Link>
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">GitHub <ExternalLink size={11} style={{ display: 'inline', verticalAlign: 'middle' }} /></a>
            <a href={EXPLORER_BASE} target="_blank" rel="noopener noreferrer">Stellar Expert</a>
            <Link href="/admin">Admin</Link>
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
