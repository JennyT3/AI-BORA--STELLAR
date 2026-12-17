import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { Menu, X, ExternalLink } from 'lucide-react';
import { CONTRACT_IDS, EXPLORER_URLS } from '../../config/contracts';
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

export function Nav() {
  const [open, setOpen] = useState(false);
  const [location] = useLocation();
  useEffect(() => { setOpen(false); }, [location]);
  const isDemo = location.startsWith('/agent-x402-demo') || location.startsWith('/demo');

  return (
    <header className="ab-nav">
      <div className="ab-container ab-nav-inner">
        <BrandLogo />
        <nav className={`${'ab-nav-links' + (open ? ' open' : '')}`} aria-label="Main">
          <a className="ab-nav-link" href="/#how-it-works">How it works</a>
          <a className="ab-nav-link" href="/#payments">Payments</a>
          <a className="ab-nav-link" href="/#contracts">Contracts</a>
          <Link className="ab-nav-link" href="/agent-x402-demo" aria-current={isDemo ? 'page' : undefined}>Live demo</Link>
          <span className="ab-net" title="All activity runs on the Stellar test network">Stellar Testnet</span>
          <Link className="ab-btn ab-btn-primary ab-btn-sm" href="/agent-x402-demo">Try the demo</Link>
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
            <a href="https://stellar.expert/explorer/testnet" target="_blank" rel="noopener noreferrer">Stellar Expert</a>
            <Link href="/admin">Admin</Link>
          </div>
          <p>
            PaymentSplitter{' '}
            <a href={EXPLORER_URLS.contract(CONTRACT_IDS.PAYMENT_SPLITTER)} target="_blank" rel="noopener noreferrer">
              <code>${shortAddr(CONTRACT_IDS.PAYMENT_SPLITTER, 8)}</code>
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
