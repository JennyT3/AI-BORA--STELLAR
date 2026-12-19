import { useState, useEffect } from "react";
import { useLocation, useParams } from "wouter";
import { getProposal, getProposalByToken, isProposalExpired, ProposalExpiredError, submitProposalResponse, type Proposal } from "../services/proposals";
import { WHATSAPP_LINK, EMAIL } from "../lib/constants";
import { isFirebaseConfigured } from "../config/firebase";
import { usePageTitle } from "../hooks/usePageTitle";

export function ProposalPage() {
  const [, setLocation] = useLocation();
  const params = useParams<{ id: string }>();
  const [loading, setLoading] = useState(true);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [responseError, setResponseError] = useState('');
  const [respondendo, setRespondendo] = useState(false);
  const [responseSent, setResponseSent] = useState<"yes" | "not" | "reschedule" | null>(null);
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const id = params.id;
    let active = true;
    setLoading(true);
    setError(null);
    setProposal(null);
    setResponseSent(null);
    setResponseError('');

    async function loadProposal() {
      try {
        const linkedProposal = id ? await getProposalByToken(id) : null;
        const legacyProposal = !linkedProposal && !isFirebaseConfigured && id ? await getProposal(id) : null;
        const data = linkedProposal ?? (!legacyProposal?.accessToken ? legacyProposal : null);
        if (!active) return;

        if (!data) {
          setError('Proposal not found');
        } else if (!isFirebaseConfigured && isProposalExpired(data)) {
          setError(new ProposalExpiredError().message);
        } else {
          setProposal(data);
          setResponseSent(data.response ?? null);
        }
      } catch (error) {
        if (active) setError(error instanceof ProposalExpiredError ? error.message : 'Could not load this proposal.');
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadProposal();
    return () => { active = false; };
  }, [params.id]);

  const handleResponse = async (type: NonNullable<Proposal['response']>) => {
    if (!proposal || !params.id || respondendo) return;
    if (!isFirebaseConfigured && isProposalExpired(proposal)) {
      setError(new ProposalExpiredError().message);
      return;
    }
    if (type === 'yes' && !confirm('Do you accept this proposal?')) return;

    setRespondendo(true);
    setResponseError('');
    try {
      await submitProposalResponse(params.id, proposal.id, type);
      setResponseSent(type);
    } catch (error) {
      if (error instanceof ProposalExpiredError) {
        setError(error.message);
      } else {
        setResponseError(error instanceof Error ? error.message : 'Could not save your response. Please try again.');
      }
    } finally {
      setRespondendo(false);
    }
  };

  usePageTitle(
    proposal?.client ? `Proposal for ${proposal.client} · AI BORA` : 'Proposal · AI BORA',
    'Review an AI BORA proposal, inspect the proposed services and investment, and respond online.',
  );

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', background: '#1A1A1A', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ width: 40, height: 40, border: '3px solid #333', borderTop: '3px solid #F25C05', borderRadius: '50%', animation: 'spin 1s linear infinite', margin: '0 auto 16px' }}></div>
          <p style={{ fontFamily: 'Montserrat, sans-serif', color: '#cccccc', fontSize: 14 }}>Loading proposal...</p>
        </div>
        <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  if (error || !proposal) {
    return (
      <div style={{ minHeight: '100vh', background: '#1A1A1A', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <div style={{ textAlign: 'center', maxWidth: 400 }}>
          <div style={{ fontSize: 64, marginBottom: 16 }}>😕</div>
          <h1 style={{ fontFamily: 'Montserrat, sans-serif', fontWeight: 900, fontSize: 24, color: '#ffffff', marginBottom: 12 }}>
            {error ?? 'Proposal not found'}
          </h1>
          <p style={{ fontFamily: 'Montserrat, sans-serif', color: '#cccccc', marginBottom: 24 }}>
            {isFirebaseConfigured
              ? 'The proposal may have expired or does not exist.'
              : 'Firebase not configured. You can open demo proposals created in this browser.'}
          </p>
          <button 
            onClick={() => setLocation('/')}
            style={{ fontFamily: 'Montserrat, sans-serif', backgroundColor: '#F22283', color: '#fff', padding: '14px 32px', borderRadius: 100, border: 'none', fontWeight: 700, cursor: 'pointer' }}
          >
            Back to home
          </button>
        </div>
      </div>
    );
  }

  if (responseSent) {
    const mensagens = {
      yes: {
        title: "Great! Proposal confirmed.",
        subtitle: "Your acceptance was recorded.",
        color: "#10B981",
        emoji: "🎉"
      },
      reschedule: {
        title: "No problem!",
        subtitle: "Your request for changes was recorded.",
        color: "#F25C05",
        emoji: "↩️"
      },
      not: {
        title: "Thanks for your time.",
        subtitle: "Your response was recorded.",
        color: "#6B7280",
        emoji: "👋"
      }
    };
    
    const msg = mensagens[responseSent];
    
    return (
      <div style={{ minHeight: '100vh', background: '#1A1A1A', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, fontFamily: 'Montserrat, sans-serif' }}>
        <div style={{ textAlign: 'center', maxWidth: 480 }}>
          <div style={{ fontSize: 64, marginBottom: 24 }}>{msg.emoji}</div>
          <div style={{ width: 60, height: 4, backgroundColor: msg.color, borderRadius: 2, margin: '0 auto 24px' }} />
          <h1 style={{ fontSize: 28, fontWeight: 900, color: '#ffffff', marginBottom: 16, lineHeight: 1.2 }}>
            {msg.title}
          </h1>
          <p style={{ fontSize: 16, color: '#cccccc', lineHeight: 1.6, marginBottom: 32 }}>
            {isFirebaseConfigured ? msg.subtitle : 'Your demo response was saved in this browser.'}
          </p>
          {isFirebaseConfigured && responseSent === "yes" && (
            <a
              href={`https://wa.me/${WHATSAPP_LINK.replace(/\D/g, '')}`}
              target="_blank"
              rel="noopener noreferrer"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 10, background: '#25D366', color: '#fff', fontWeight: 700, fontSize: 14, padding: '14px 28px', borderRadius: 50, textDecoration: 'none' }}
            >
              Chat on WhatsApp
            </a>
          )}
          {(!isFirebaseConfigured || responseSent !== "yes") && (
            <a
              href="/"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: '#aaaaaa', fontSize: 13, textDecoration: 'none' }}
            >
              ← Back to home
            </a>
          )}
        </div>
      </div>
    );
  }
  return (
    <div style={{ minHeight: '100vh', background: '#1A1A1A', color: '#fff', fontFamily: 'Montserrat, sans-serif', paddingBottom: 100 }}>
      {/* Header / Logo */}
      <header style={{ padding: '32px 24px', textAlign: 'center' }}>
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <img src="/logo.png" alt="AI BORA" style={{ height: 40 }} />
        </div>
      </header>

      <main style={{ maxWidth: 1000, margin: '0 auto', padding: '60px 24px' }}>
        {!isFirebaseConfigured && (
          <p style={{ textAlign: 'center', color: '#cccccc', marginBottom: 24 }}>
            Demo proposal. Your response will be saved in this browser.
          </p>
        )}
        {/* Hero Section */}
        <section style={{ textAlign: 'center', marginBottom: 80 }}>
          <div style={{ display: 'inline-block', padding: '6px 16px', background: 'rgba(242,92,5,0.1)', color: '#F25C05', borderRadius: 100, fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 24 }}>
            Tailored proposal
          </div>
          <h1 style={{ fontSize: 'clamp(32px, 5vw, 56px)', fontWeight: 900, lineHeight: 1.1, marginBottom: 24, letterSpacing: -2, color: '#ffffff' }}>
            Hi, {proposal.client}.<br />
            Ready to grow your business?
          </h1>
          <p style={{ fontSize: 18, color: '#cccccc', maxWidth: 600, margin: '0 auto', lineHeight: 1.6 }}>
            We reviewed your profile and prepared a strategy focused on real results for <span style={{ color: '#fff', fontWeight: 700 }}>{proposal.company || 'your business'}</span>.
          </p>
        </section>

        {/* Proposed services */}
        <section style={{ marginBottom: 100 }}>
          <div style={{ textAlign: 'center', marginBottom: 48 }}>
            <h2 style={{ fontSize: 24, fontWeight: 900, marginBottom: 12, color: '#ffffff' }}>Proposed services</h2>
            <div style={{ width: 40, height: 4, background: '#F25C05', margin: '0 auto' }}></div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 24 }}>
            {proposal.services?.map((service: any, idx: number) => {
              const name = typeof service === 'string' ? service : (service.name || service);
              return (
                <div key={idx} style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 24, padding: 32, transition: 'transform 0.3s' }}>
                  <div style={{ width: 48, height: 48, background: '#F25C05', borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, marginBottom: 24 }}>
                    ✨
                  </div>
                  <h3 style={{ fontSize: 20, fontWeight: 800, marginBottom: 12, color: '#ffffff' }}>{name}</h3>
                  <p style={{ color: '#cccccc', fontSize: 14, lineHeight: 1.6 }}>
                    A complete, tailored solution to help your business perform at its best in this area.
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Why us */}
        <section style={{ background: '#fff', color: '#1A1A1A', borderRadius: 40, padding: '80px 40px', marginBottom: 100, textAlign: 'center' }}>
          <h2 style={{ fontSize: 32, fontWeight: 900, marginBottom: 20 }}>Why AI BORA?</h2>
          <p style={{ fontSize: 16, color: '#666', maxWidth: 500, margin: '0 auto 60px' }}>
            Everything your business needs for a strong, professional digital presence.
          </p>
          
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 20 }}>
            {[
              { icon: "📱", title: "Digital marketing", desc: "Full management of your social channels with quality content and a clear strategy.", tags: ["Instagram", "Facebook", "LinkedIn"], highlight: proposal?.services?.some((s: string) => s.includes("Social") || s.includes("Marketing") || s.includes("Management")) },
              { icon: "📊", title: "Consulting", desc: "Personalised digital strategy to help your business grow.", tags: ["Analysis", "Planning", "Reports"], highlight: proposal?.services?.some((s: string) => s.includes("Consulting") || s.includes("Analysis") || s.includes("Strategy")) },
              { icon: "🎨", title: "Design & identity", desc: "Professional visual identity that represents your brand with credibility.", tags: ["Logo", "Posts", "Banners"], highlight: proposal?.services?.some((s: string) => s.includes('Design') || s.includes("Logo") || s.includes("Identity")) },
              { icon: "💻", title: "Website", desc: "A modern, fast site optimised for search and conversions.", tags: ["Landing Page", "SEO", "Mobile"], highlight: proposal?.services?.some((s: string) => s.includes("Web") || s.includes("Landing") || s.includes("Website")) },
              { icon: "📢", title: "Paid ads", desc: "Paid campaigns managed by specialists to maximise your investment.", tags: ["Meta Ads"], highlight: proposal?.services?.some((s: string) => s.includes('Ads') || s.includes("Advertising")) },
              { icon: "⚡", title: "Automation & AI", desc: "Automate repetitive work and respond to customers 24/7 with AI.", tags: ["Chatbot", "WhatsApp Auto", "CRM"], highlight: proposal?.services?.some((s: string) => s.includes("Chatbot") || s.includes("Automation") || s.includes("AI")) },
            ].map((service, index) => (
              <div key={index} style={{ 
                background: service.highlight ? 'rgba(242,92,5,0.1)' : 'rgba(255,255,255,0.04)', 
                border: service.highlight ? '2px solid #F25C05' : '1px solid rgba(255,255,255,0.08)', 
                borderRadius: 20, 
                padding: 28, 
                transition: 'all 0.3s',
                textAlign: 'left'
              }}>
                <div style={{ fontSize: 32, marginBottom: 16 }}>{service.icon}</div>
                <h3 style={{ fontSize: 18, fontWeight: 800, marginBottom: 8, color: '#1A1A1A' }}>{service.title}</h3>
                <p style={{ fontSize: 14, color: '#666', lineHeight: 1.5, marginBottom: 16 }}>{service.desc}</p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {service.tags.map(tag => (
                    <span key={tag} style={{ fontSize: 10, fontWeight: 700, padding: '4px 8px', background: '#f0f0f0', borderRadius: 4, color: '#888' }}>{tag}</span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Investimento */}
        <section style={{ textAlign: 'center', marginBottom: 100 }}>
          <h2 style={{ fontSize: 24, fontWeight: 900, marginBottom: 40, color: '#ffffff' }}>Your investment</h2>
          <div style={{ background: 'linear-gradient(135deg, #F25C05 0%, #F22283 100%)', borderRadius: 32, padding: '60px 40px', display: 'inline-block', minWidth: 320 }}>
            <p style={{ fontSize: 14, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 2, marginBottom: 16, opacity: 0.9 }}>Total project value</p>
            <div style={{ fontSize: 'clamp(40px, 8vw, 64px)', fontWeight: 900, marginBottom: 8, letterSpacing: -2 }}>
              {Number(proposal.amount || proposal.total || 0).toLocaleString('en-GB', { minimumFractionDigits: 2 })}€
            </div>
            <p style={{ fontSize: 14, opacity: 0.8 }}>+ VAT at the applicable legal rate</p>
          </div>
        </section>

        {/* CTA / Resposta */}
        <section style={{ textAlign: 'center', background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: isMobile ? 24 : 40, padding: isMobile ? '40px 20px' : '80px 40px' }}>
          <h2 style={{ fontSize: isMobile ? 24 : 32, fontWeight: 900, marginBottom: 16, color: '#ffffff' }}>Ready to get started?</h2>
          <p style={{ color: '#cccccc', marginBottom: 48 }}>Choose one of the options below to continue.</p>
          {responseError && <p role="alert" style={{ color: '#fca5a5', marginBottom: 20 }}>{responseError}</p>}
          
          <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', justifyContent: 'center', gap: 16 }}>
            <button 
              onClick={() => handleResponse('yes')}
              disabled={respondendo}
              style={{ width: isMobile ? '100%' : 'auto', background: '#F25C05', color: '#fff', border: 'none', padding: '18px 40px', borderRadius: 16, fontSize: 16, fontWeight: 800, cursor: 'pointer', transition: 'transform 0.2s' }}
            >
              {respondendo ? 'Processing...' : 'Yes, I accept the proposal ✅'}
            </button>
            <button 
              onClick={() => handleResponse('reschedule')}
              disabled={respondendo}
              style={{ width: isMobile ? '100%' : 'auto', background: 'rgba(255,255,255,0.05)', color: '#fff', border: '1px solid rgba(255,255,255,0.1)', padding: '18px 40px', borderRadius: 16, fontSize: 16, fontWeight: 700, cursor: 'pointer' }}
            >
              I want to adjust details 📝
            </button>
            <button 
              onClick={() => { if (confirm('Are you sure you are not interested?')) handleResponse('not'); }}
              disabled={respondendo}
              style={{ width: isMobile ? '100%' : 'auto', background: 'transparent', color: '#555', border: '1px solid #333', padding: '18px 40px', borderRadius: 16, fontSize: 14, fontWeight: 600, cursor: 'pointer' }}
            >
              Not interested
            </button>
          </div>
        </section>

        {/* CONTACT FLOATING BAR - RESPONSIVE & ACTIVE */}
        <div style={{ 
          position: 'fixed', 
          bottom: isMobile ? 16 : 24, 
          left: '50%', 
          transform: 'translateX(-50%)', 
          width: isMobile ? '95%' : '90%', 
          maxWidth: 450, 
          backgroundColor: 'rgba(255, 255, 255, 0.95)', 
          backdropFilter: 'blur(10px)',
          borderRadius: 24, 
          padding: isMobile ? '10px 16px' : '12px 24px', 
          display: 'flex', 
          justifyContent: 'space-around', 
          alignItems: 'center', 
          boxShadow: '0 20px 40px rgba(0,0,0,0.15)', 
          zIndex: 100,
          border: '1px solid rgba(0,0,0,0.05)'
        }}>
          <a href={`https://wa.me/${WHATSAPP_LINK.replace(/\D/g, '')}`} target="_blank" rel="noreferrer" style={{ color: '#1b1c1b', display: 'flex', flexDirection: isMobile ? 'column' : 'row', alignItems: 'center', gap: isMobile ? 4 : 8, textDecoration: 'none', fontWeight: 800, fontSize: isMobile ? 10 : 13 }}>
            <div style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: '#25D366', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"></path></svg>
            </div>
            {!isMobile && "WhatsApp"}
          </a>
          <a href={`mailto:${EMAIL}`} style={{ color: '#1b1c1b', display: 'flex', flexDirection: isMobile ? 'column' : 'row', alignItems: 'center', gap: isMobile ? 4 : 8, textDecoration: 'none', fontWeight: 800, fontSize: isMobile ? 10 : 13 }}>
            <div style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: '#F25C05', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path><polyline points="22,6 12,13 2,6"></polyline></svg>
            </div>
            {!isMobile && "Email"}
          </a>
          <a href="https://www.facebook.com/aibora.ptt" target="_blank" rel="noreferrer" style={{ color: '#1b1c1b', display: 'flex', flexDirection: isMobile ? 'column' : 'row', alignItems: 'center', gap: isMobile ? 4 : 8, textDecoration: 'none', fontWeight: 800, fontSize: isMobile ? 10 : 13 }}>
            <div style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: '#1877F2', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff' }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"></path></svg>
            </div>
            {!isMobile && "Facebook"}
          </a>
        </div>
      </main>

      <footer style={{ padding: '40px 24px', textAlign: 'center', color: '#666666', fontSize: 12 }}>
        © {new Date().getFullYear()} AI BORA · Results-driven digital marketing
      </footer>
    </div>
  );
}
