import { useState, useEffect } from "react";
import { useLocation } from "wouter";
import { Sidebar } from "../components/admin/Sidebar";
import { AdminHeader } from "../components/admin/AdminHeader";
import { StaffPasskeySettings } from "../components/admin/StaffPasskeySettings";
import { Dashboard } from "./admin/Dashboard";
import { Proposals } from "./admin/Proposals";
import { Clients } from "./admin/Clients";
import { TasksKanban } from "./admin/TasksKanban";
import { useAuth } from "../hooks/useAuth";
import { useAdminData } from "../hooks/useAdminData";
import { staffPasskeyError, supportsStaffPasskeys } from "../services/staffPasskeys";
import type { ClientStage } from "../types";
import { ClientFormModal } from "../components/admin/ClientFormModal";
import { InvoiceModal } from "../components/admin/InvoiceModal";
import { Bot, Home, GraduationCap, ExternalLink, MessageCircle, X, Send } from "lucide-react";
import { EXPLORER_BASE, networkLabel } from "../config/network";
import { usePageTitle } from "../hooks/usePageTitle";

type AdminTab = "dashboard" | "proposals" | "clients" | "tasks";

function AdminSignInTitle() {
  usePageTitle(
    'Staff Sign In · AI BORA',
    'Sign in to the AI BORA staff console to manage proposals, clients, tasks, and invoices.',
  );
  return null;
}

export function Admin() {
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [signingIn, setSigningIn] = useState<'password' | 'passkey' | null>(null);
  const { currentUser, logout, login, loginWithPasskey, loading: authLoading } = useAuth();
  const passkeysSupported = supportsStaffPasskeys();

  const handleSignIn = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (signingIn) return;
    setSigningIn('password');
    setError('');
    try {
      if (!await login(email.trim(), password)) {
        setError('This account does not have staff access.');
      }
    } catch {
      setError('Could not sign in. Check your email and password.');
    } finally {
      setPassword('');
      setSigningIn(null);
    }
  };

  const handlePasskeySignIn = async () => {
    if (signingIn) return;
    setSigningIn('passkey');
    setError('');
    try {
      if (!await loginWithPasskey()) setError('This account does not have staff access.');
    } catch (cause) {
      setError(staffPasskeyError(cause, 'sign-in'));
    } finally {
      setSigningIn(null);
    }
  };

  if (authLoading) {
    return (
      <>
        <AdminSignInTitle />
        <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#F8F7F4' }}>
          <div style={{ width: 40, height: 40, border: '3px solid rgba(242, 92, 5, 0.1)', borderTop: '3px solid #F25C05', borderRadius: '50%', animation: 'spin 1s linear infinite' }} />
          <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
        </div>
      </>
    );
  }

  if (!currentUser) {
    return (
      <>
        <AdminSignInTitle />
      <div style={{ minHeight: "100vh", background: "linear-gradient(135deg, #0f172a 0%, #1e1b4b 50%, #0f172a 100%)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
        <div style={{ backgroundColor: "rgba(30, 41, 59, 0.9)", backdropFilter: "blur(20px)", borderRadius: 24, padding: "clamp(24px, 6vw, 48px)", maxWidth: 400, width: "100%", border: "1px solid rgba(242, 92, 5, 0.3)" }}>
          <div style={{ textAlign: "center", marginBottom: 32 }}>
            <img src="/logo.png" alt="AI BORA" style={{ height: 48, marginBottom: 16 }} />
            <h1 style={{ fontFamily: "Montserrat, sans-serif", fontWeight: 900, fontSize: 24, color: "#fff", marginBottom: 8 }}>
              AI <span style={{ color: "#F25C05" }}>BORA</span> Admin
            </h1>
            <p style={{ fontFamily: "Montserrat, sans-serif", fontSize: 14, color: "#94a3b8" }}>B2B Sales with Stellar Payments</p>
          </div>

          {passkeysSupported && (
            <button
              type="button"
              disabled={Boolean(signingIn)}
              onClick={handlePasskeySignIn}
              className="mb-6 w-full rounded-lg border border-slate-400 px-4 py-3 font-bold text-white disabled:opacity-60"
            >
              Sign in with a passkey
            </button>
          )}
          <form onSubmit={handleSignIn} className="grid gap-3 text-white">
            <label htmlFor="staff-email">Staff email</label>
            <input id="staff-email" type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} className="rounded-lg border border-slate-400 bg-slate-900 px-3 py-2" />
            <label htmlFor="staff-password">Password</label>
            <input id="staff-password" type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} className="rounded-lg border border-slate-400 bg-slate-900 px-3 py-2" />
            <button type="submit" disabled={Boolean(signingIn)} className="mt-3 rounded-lg bg-orange-700 px-4 py-3 font-bold disabled:opacity-60">
              Sign in with password
            </button>
          </form>
          <p role="status" className={signingIn ? 'mt-4 text-sm text-slate-200' : 'sr-only'}>
            {signingIn === 'passkey' ? 'Follow your device’s instructions to sign in.' : signingIn === 'password' ? 'Signing in…' : ''}
          </p>
          {error && <p role="alert" style={{ color: "#f87171", fontSize: 13, marginTop: 16, textAlign: "center" }}>{error}</p>}
        </div>
      </div>
      </>
    );
  }

  return <AdminDashboard key={`${currentUser.id}:${currentUser.role}`} currentUser={currentUser} logout={logout} />;
}

interface AdminDashboardProps {
  currentUser: NonNullable<ReturnType<typeof useAuth>['currentUser']>;
  logout: () => Promise<void>;
}

function AdminDashboard({ currentUser, logout }: AdminDashboardProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>("dashboard");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [showChatbot, setShowChatbot] = useState(false);
  const [chatMessage, setChatMessage] = useState("");
  const [chatMessages, setChatMessages] = useState<{role: 'user' | 'bot', text: string}[]>([
    { role: 'bot', text: "Hi! I'm Bora, your AI assistant. How can I help you navigate AI BORA?" }
  ]);

  const [, navigate] = useLocation();

  useEffect(() => {
    const checkMobile = () => {
      const mobile = window.innerWidth < 1024;
      setIsMobile(mobile);
      if (mobile) setSidebarCollapsed(true);
      else setSidebarCollapsed(false);
    };
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  const admin = useAdminData({ currentUserId: currentUser.id });

  useEffect(() => {
    admin.loadAll();
  }, []);

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatMessage.trim()) return;
    
    setChatMessages(prev => [...prev, { role: 'user', text: chatMessage }]);
    const userMsg = chatMessage;
    setChatMessage("");
    
    setTimeout(() => {
      let response = "I'm here to help! You can ask me about proposals, payments, or how the AI agent works.";
      if (userMsg.toLowerCase().includes('proposal') || userMsg.toLowerCase().includes('pdf')) {
        response = "To create a proposal: Click 'New Proposal' → Fill client details & services → Generate PDF with Stellar hash → Send to client.";
      } else if (userMsg.toLowerCase().includes('payment') || userMsg.toLowerCase().includes('collaborator')) {
        response = "Payments work like this: Client accepts proposal → Tasks created → AI agent pays collaborators automatically → 70/30 split on-chain.";
      } else if (userMsg.toLowerCase().includes('agent') || userMsg.toLowerCase().includes('ai')) {
        response = "The AI agent uses x402 protocol: It discovers services, reads 402 Payment Required headers, and pays automatically via Stellar.";
      }
      setChatMessages(prev => [...prev, { role: 'bot', text: response }]);
    }, 500);
  };

  const sidebarWidth = isMobile ? 0 : (sidebarCollapsed ? 80 : 240);

  // Sample Proposal PDF Card
  const SampleProposalCard = () => (
    <div style={{ 
      background: 'white', 
      borderRadius: 16, 
      padding: 20, 
      marginBottom: 24,
      border: '1px solid rgba(0,0,0,0.06)'
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <h3 style={{ fontFamily: 'Montserrat', fontSize: 14, fontWeight: 700, color: '#1A1A1A', margin: 0 }}>
          📄 Sample Proposal (with Stellar Hash)
        </h3>
<a 
           href={EXPLORER_BASE}
           target="_blank"
           rel="noopener noreferrer"
           style={{ fontSize: 12, color: '#F25C05', textDecoration: 'none', fontWeight: 600 }}
         >
           View on Stellar Explorer →
         </a>
      </div>
      <div style={{ 
        background: '#F8F7F4', 
        borderRadius: 8, 
        padding: 16, 
        fontFamily: 'monospace', 
        fontSize: 11,
        color: '#666',
        marginBottom: 12,
        overflow: 'auto'
      }}>
        <div style={{ marginBottom: 8 }}><strong>Contract:</strong> CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P</div>
        <div style={{ marginBottom: 8 }}><strong>Transaction:</strong> 227828308b72a57f6df4ab4346ad7f9811a682bc3eee7cfc30c1011fe89de549</div>
        <div style={{ marginBottom: 8 }}><strong>Split:</strong> 70% Company / 30% Collaborator</div>
        <div><strong>Network:</strong> {networkLabel}</div>
      </div>
      <p style={{ fontFamily: 'Montserrat', fontSize: 12, color: '#888', margin: 0 }}>
        When you create a proposal, PDF is generated with a blockchain hash for verification.
      </p>
    </div>
  );

  // Flow Explanation
  const FlowCard = () => (
    <div style={{ 
      background: 'linear-gradient(135deg, #0f172a 0%, #1e1b4b 100%)', 
      borderRadius: 16, 
      padding: 20, 
      marginBottom: 24,
      color: '#fff'
    }}>
      <h3 style={{ fontFamily: 'Montserrat', fontSize: 14, fontWeight: 700, marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
        <Bot size={18} color="#F25C05" /> How AI BORA Works
      </h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
        {[
          { step: '1', title: 'Create Proposal', desc: 'Admin creates proposal → PDF with Stellar hash', link: '/admin/quote' },
          { step: '2', title: 'Client Accepts', desc: 'Client receivesSecure link → Accepts proposal', link: '#' },
          { step: '3', title: 'Tasks Created', desc: 'Services become tasks → Assigned to collaborators', link: '#' },
          { step: '4', title: 'AI Agent Pays', desc: 'Agent discovers services → Pays via x402 protocol', link: '/agent-x402-demo' },
          { step: '5', title: '70/30 Split', desc: 'PaymentSplitter contract → Auto distribution', link: '/agent-x402-demo' },
        ].map((item, i) => (
          <a key={i} href={item.link} style={{ 
            background: 'rgba(255,255,255,0.05)', 
            borderRadius: 8, 
            padding: 12,
            textDecoration: 'none',
            color: 'inherit',
            display: 'block',
            transition: 'all 0.2s'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <span style={{ 
                width: 24, 
                height: 24, 
                borderRadius: '50%', 
                background: 'linear-gradient(135deg, #F25C05, #F22283)',
                display: 'flex', 
                alignItems: 'center', 
                justifyContent: 'center',
                fontSize: 12,
                fontWeight: 700
              }}>{item.step}</span>
              <span style={{ fontSize: 12, fontWeight: 600 }}>{item.title}</span>
            </div>
            <p style={{ fontSize: 11, color: 'rgba(255,255,255,0.6)', margin: 0 }}>{item.desc}</p>
          </a>
        ))}
      </div>
      <div style={{ marginTop: 16, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <a href="/agent-x402-demo" style={{ 
          padding: '8px 16px', 
          background: '#F25C05', 
          color: '#fff', 
          borderRadius: 8, 
          textDecoration: 'none', 
          fontSize: 12, 
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          gap: 6
        }}>
          <Bot size={14} /> Watch AI Agent
        </a>
        <a href="https://github.com/JennyT3/AI-BORA--STELLAR" target="_blank" rel="noopener noreferrer" style={{ 
          padding: '8px 16px', 
          background: 'rgba(255,255,255,0.1)', 
          color: '#fff', 
          borderRadius: 8, 
          textDecoration: 'none', 
          fontSize: 12, 
          fontWeight: 600
        }}>
          📄 Documentation
        </a>
      </div>
    </div>
  );

  // Quick Links
  const QuickLinks = () => (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 24 }}>
      <a href="/" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 14px', background: '#F8F7F4', borderRadius: 8, textDecoration: 'none', color: '#1A1A1A', fontSize: 12, fontWeight: 600 }}>
        <Home size={14} /> Home
      </a>
      <a href="/agent-x402-demo" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 14px', background: 'rgba(34, 197, 94, 0.1)', borderRadius: 8, textDecoration: 'none', color: '#22c55e', fontSize: 12, fontWeight: 600 }}>
        <Bot size={14} /> AI Agent Demo
      </a>
      <a href="/onboarding" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 14px', background: 'rgba(242, 92, 5, 0.1)', borderRadius: 8, textDecoration: 'none', color: '#F25C05', fontSize: 12, fontWeight: 600 }}>
        <GraduationCap size={14} /> Onboarding
      </a>
      <a href="/academy" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 14px', background: 'rgba(242, 34, 131, 0.1)', borderRadius: 8, textDecoration: 'none', color: '#F22283', fontSize: 12, fontWeight: 600 }}>
        <GraduationCap size={14} /> Academy
      </a>
      <a href="https://aibora.pt/" target="_blank" rel="noopener noreferrer" style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 14px', background: '#1a1a1a', borderRadius: 8, textDecoration: 'none', color: '#fff', fontSize: 12, fontWeight: 600 }}>
        <ExternalLink size={14} /> aibora.pt
      </a>
    </div>
  );

  return (
    <div style={{ minHeight: "100vh", backgroundColor: "#F8F7F4", display: "flex", position: "relative" }}>
      <Sidebar
        activeTab={activeTab}
        onTabChange={tab => {
          setActiveTab(tab as AdminTab);
          if (isMobile) setSidebarCollapsed(true);
        }}
        userName={currentUser.name}
        onLogout={logout}
        proposalCount={admin.proposals.length}
        clientCount={admin.clients.length}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
        isMobile={isMobile}
        onCloseMobile={() => setSidebarCollapsed(true)}
      />

      <div style={{ 
        flex: 1, 
        marginLeft: sidebarWidth, 
        transition: "margin-left 0.3s ease",
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
        maxWidth: '100%',
        width: isMobile ? '100%' : `calc(100% - ${sidebarWidth}px)`
      }}>
        <AdminHeader 
          userName={currentUser.name}
          userRole={currentUser.role === 'admin' ? 'ADMIN' : 'SALES REP'}
          onLogout={logout}
          onToggleSidebar={() => setSidebarCollapsed(!sidebarCollapsed)}
          isMobile={isMobile}
          onNavigate={(tab) => setActiveTab(tab as any)}
        />

        <main style={{ 
          padding: isMobile ? '20px 16px' : '32px 40px', 
          flex: 1,
          overflowX: 'auto',
          width: '100%',
          maxWidth: '100%',
          minWidth: 0
        }}>
          {activeTab === 'dashboard' && (
            <>
              <div style={{ marginBottom: 24 }}>
                <h1 style={{ fontSize: 'clamp(20px, 3vw, 28px)', fontWeight: 900, color: '#1A1A1A', marginBottom: 8, fontFamily: 'Montserrat' }}>
                  Welcome, {currentUser.name}
                </h1>
                <p style={{ color: '#666', fontSize: 14, margin: 0, fontFamily: 'Montserrat' }}>
                  Manage proposals, payments, and AI agent flows
                </p>
              </div>

              <StaffPasskeySettings uid={currentUser.id} />
              <QuickLinks />
              <FlowCard />
              <SampleProposalCard />
            </>
          )}

          {activeTab === "dashboard" && (
            <Dashboard
              stats={admin.stats}
              proposals={admin.proposals}
              requests={admin.requests}
              clients={admin.clients}
              onExport={() => {}}
              onNewQuote={() => navigate("/admin/quote")}
              onNewClient={() => { admin.setClientFormData({ name: "", email: "", mobile: "", taxId: "", address: "", category: "curious", notes: "" }); admin.setShowClientForm(true); }}
              onNewInvoice={() => admin.openInvoice({} as any)}
              onNavigate={tab => setActiveTab(tab as AdminTab)}
              isMobile={isMobile}
              isAdmin={currentUser.role === 'admin'}
            />
          )}

          {activeTab === "proposals" && (
            <Proposals
              proposals={admin.proposals}
              loading={admin.loading}
              editingId={admin.editingId}
              editData={admin.editData}
              onEdit={admin.handleEdit}
              onSave={admin.handleUpdate}
              onCancel={admin.cancelEdit}
              onUpdateEditData={admin.setEditData}
              onDelete={admin.handleDelete}
              onMarkSent={admin.handleMarkSent}
              onRegistrarResponse={admin.handleRegistrarResponse}
              onRefresh={admin.loadProposals}
            />
          )}

          {activeTab === "clients" && (
            <Clients
              clients={admin.clients}
              proposalLinks={new Map(admin.proposals.flatMap(proposal => proposal.accessToken
                ? [[proposal.id, `/proposal/${encodeURIComponent(proposal.accessToken)}`] as const]
                : []))}
              salesReps={admin.salesReps}
              search={admin.clientSearch}
              onSearchChange={admin.setClientSearch}
              filterCategory={admin.clientFilterCategory}
              onFilterCategoryChange={admin.setClientFilterCategory}
              filterSource={admin.clientFilterSource}
              onFilterSourceChange={admin.setClientFilterSource}
              filterResponse={admin.clientFilterResponse}
              onFilterResponseChange={admin.setClientFilterResponse}
              sortBy={admin.clientSortBy}
              onSortByChange={admin.setClientSortBy}
              sortOrder={admin.clientSortOrder}
              onSortOrderChange={admin.setClientSortOrder}
              selectedClient={admin.selectedClient}
              onSelectClient={admin.setSelectedClient}
              onNewClient={() => { admin.setClientFormData({ name: "", email: "", mobile: "", taxId: "", address: "", category: "curious", notes: "" }); admin.setShowClientForm(true); }}
              onLinkProposal={admin.handleLinkProposal}
              onVerRecord={id => { const c = admin.clients.find(x => x.id === id); if (c) admin.setSelectedClient(c); }}
              onEditProposal={id => { admin.handleEdit(id); setActiveTab("proposals"); }}
              onInvoice={c => admin.openInvoice(c)}
              onEdit={(c) => { admin.setClientFormData(c); admin.setShowClientForm(true); }}
              onDelete={admin.handleDeleteClient}
              onNavigateInvoicing={() => {}}
              onUpdateStage={async (id, stage) => { 
                try {
                  const { updateClient } = await import('../services/firebase');
                  await updateClient(id, { stage: stage as ClientStage });
                  admin.loadClients();
                } catch(e) { console.error(e); }
              }}
              onUpdateTasks={async (id, tasks) => {
                try {
                  const { updateClient } = await import('../services/firebase');
                  await updateClient(id, { tasks });
                  admin.loadClients();
                } catch(e) { console.error(e); }
              }}
              onDelegateSalesRep={admin.handleDelegateSalesRep}
            />
          )}

          {activeTab === "tasks" && (
            <TasksKanban
              tasks={admin.tasks}
              clients={admin.clients}
              salesReps={admin.salesReps}
              isAdmin={currentUser.role === 'admin'}
              salesRepId={currentUser.role === 'salesRep' ? currentUser.id : undefined}
              onRefresh={admin.loadTasks}
              onVerRecord={(id) => { const c = admin.clients.find(x => x.id === id); if (c) admin.setSelectedClient(c); setActiveTab('clients'); }}
            />
          )}
        </main>
      </div>

      {/* Chatbot Widget */}
      <button
        type="button"
        aria-label={showChatbot ? 'Close AI assistant' : 'Open AI assistant'}
        aria-expanded={showChatbot}
        onClick={() => setShowChatbot(!showChatbot)}
        style={{
          position: 'fixed',
          bottom: 24,
          right: isMobile ? 16 : 24,
          width: 56,
          height: 56,
          borderRadius: '50%',
          background: 'linear-gradient(135deg, #F25C05, #F22283)',
          border: 'none',
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxShadow: '0 4px 20px rgba(242, 92, 5, 0.4)',
          zIndex: 1000
        }}
      >
        <MessageCircle size={24} color="#fff" aria-hidden="true" />
      </button>

      {/* Chatbot Panel */}
      {showChatbot && (
        <div
          role="region"
          aria-label="Bora AI Assistant"
          style={{
            position: 'fixed',
            bottom: isMobile ? 88 : 96,
            right: isMobile ? 16 : 24,
            width: 'min(360px, calc(100vw - 32px))',
            maxWidth: 'calc(100vw - 32px)',
            maxHeight: 'min(480px, calc(100vh - 120px))',
            background: '#fff',
            borderRadius: 16,
            boxShadow: '0 8px 40px rgba(0,0,0,0.15)',
            display: 'flex',
            flexDirection: 'column',
            zIndex: 1000,
            overflow: 'hidden'
          }}
        >
          <div style={{ 
            padding: '16px 20px', 
            background: 'linear-gradient(135deg, #F25C05, #F22283)', 
            color: '#fff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Bot size={20} aria-hidden="true" />
              <span style={{ fontFamily: 'Montserrat', fontWeight: 700, fontSize: 14 }}>Bora AI Assistant</span>
            </div>
            <button type="button" aria-label="Close AI assistant" onClick={() => setShowChatbot(false)} style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer' }}>
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          
          <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {chatMessages.map((msg, i) => (
              <div key={i} style={{ 
                alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
                maxWidth: '85%'
              }}>
                <div style={{
                  padding: '10px 14px',
                  borderRadius: msg.role === 'user' ? 16 : 16,
                  borderBottomRightRadius: msg.role === 'user' ? 4 : 16,
                  borderBottomLeftRadius: msg.role === 'bot' ? 4 : 16,
                  background: msg.role === 'user' ? '#F25C05' : '#F8F7F4',
                  color: msg.role === 'user' ? '#fff' : '#1A1A1A',
                  fontFamily: 'Montserrat',
                  fontSize: 13
                }}>
                  {msg.text}
                </div>
              </div>
            ))}
          </div>
          
          <form onSubmit={handleChatSubmit} style={{ padding: '12px 16px', borderTop: '1px solid #eee', display: 'flex', gap: 8 }}>
            <input
              aria-label="Message Bora AI Assistant"
              value={chatMessage}
              onChange={e => setChatMessage(e.target.value)}
              placeholder="Ask about proposals, payments..."
              style={{
                flex: 1,
                minWidth: 0,
                padding: '10px 14px',
                borderRadius: 12,
                border: '1px solid #ddd',
                fontSize: 13,
                fontFamily: 'Montserrat',
                outline: 'none'
              }}
            />
            <button type="submit" aria-label="Send message" style={{
              padding: '10px 16px',
              background: '#F25C05',
              color: '#fff',
              border: 'none',
              borderRadius: 12,
              cursor: 'pointer'
            }}>
              <Send size={16} aria-hidden="true" />
            </button>
          </form>
        </div>
      )}

      {admin.showClientForm && admin.clientFormData && (
        <ClientFormModal
          clientFormData={admin.clientFormData}
          clients={admin.clients}
          clientSearch={admin.clientSearch}
          showClientSuggestions={admin.showClientSuggestions}
          onClientSearchChange={admin.setClientSearch}
          onSuggestionSelect={(c) => { admin.setClientFormData({...admin.clientFormData, ...c}); admin.setShowClientSuggestions(false); }}
          onFieldChange={(f, v) => admin.setClientFormData({...admin.clientFormData, [f]: v})}
          onSave={admin.handleSaveClient}
          onClose={admin.closeClientForm}
        />
      )}

      {admin.showInvoiceModal && admin.invoiceDate && (
        <InvoiceModal
          invoiceDate={admin.invoiceDate}
          invoiceNumber={admin.invoiceNumber}
          onInvoiceNumberChange={admin.setNumberInvoice}
          onConfirm={() => { alert('Invoice generated'); admin.closeInvoiceModal(); }}
          onClose={admin.closeInvoiceModal}
        />
      )}
    </div>
  );
}
