import { FileText, Users, Check, TrendingUp, Download } from "lucide-react";
import { getStatusColorDashboard, getStatusLabelDashboard, getProposalStatusBadge } from "../../lib/labels";
import { NewStatsCard } from "../../components/admin/NewStatsCard";
import { WelcomeHero } from "../../components/admin/WelcomeHero";
import { EscrowRefunds } from "../../components/admin/EscrowRefunds";
import { usePageTitle } from "../../hooks/usePageTitle";

interface DashboardProps {
  stats: { total: number; sent: number; respondidas: number; aceitas: number; reagendadas: number };
  proposals: any[];
  requests: any[];
  clients: any[];
  onExport: () => void;
  onNewQuote: () => void;
  onNewClient: () => void;
  onNewInvoice: () => void;
  onNavigate: (tab: string) => void;
  isMobile?: boolean;
  isAdmin?: boolean;
}

export function Dashboard({ stats, proposals, requests, clients, onExport, onNewQuote, onNewClient, onNavigate, isMobile = false, isAdmin = false }: DashboardProps) {
  usePageTitle(
    'Admin Dashboard · AI BORA',
    'AI BORA staff overview for managing proposals, clients, tasks, and invoices.',
  );
  const clientsActive = clients.filter(c => c.category === "client").length;

  return (
    <div style={{ fontFamily: 'Montserrat, sans-serif' }}>
      {/* Welcome Hero & Export */}
      <div style={{ position: 'relative', marginBottom: 40 }}>
        <WelcomeHero isMobile={isMobile} />
        <button
          onClick={onExport}
          style={{
            position: 'absolute',
            top: 24,
            right: 24,
            padding: '12px 24px',
            borderRadius: 16,
            backgroundColor: '#fff',
            color: '#1b1c1b',
            border: '1px solid rgba(0,0,0,0.05)',
            fontWeight: 800,
            fontSize: 13,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            boxShadow: '0 4px 12px rgba(0,0,0,0.05)',
            zIndex: 20
          }}
        >
          <Download size={18} /> Export full database
        </button>
      </div>

      {/* Stats Grid */}
      <div style={{
        display: "grid",
        gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(4, 1fr)",
        gap: isMobile ? 16 : 24,
        marginBottom: 40
      }}>
        <NewStatsCard
          label="Proposals"
          value={stats.total.toLocaleString()}
          percentage={12.5}
          percentageColor="green"
          icon={<FileText size={20} />}
          iconColor="#F25C05"
          iconBg="rgba(242, 92, 5, 0.05)"
        />
        <NewStatsCard
          label="Answered"
          value={stats.respondidas.toLocaleString()}
          percentage={8.2}
          percentageColor="green"
          icon={<TrendingUp size={20} />}
          iconColor="#3498DB"
          iconBg="rgba(52, 152, 219, 0.05)"
        />
        <NewStatsCard
          label="Accepted"
          value={stats.aceitas.toLocaleString()}
          percentage={-2.1}
          percentageColor="orange"
          icon={<Check size={20} />}
          iconColor="#10B981"
          iconBg="rgba(16, 185, 129, 0.05)"
        />
        <NewStatsCard
          label="Clients"
          value={clientsActive.toLocaleString()}
          percentage={14.2}
          percentageColor="green"
          icon={<Users size={20} />}
          iconColor="#F22283"
          iconBg="rgba(242, 34, 131, 0.05)"
        />
      </div>

      {/* Quick actions - BIG BUTTONS */}
      <div style={{
        display: "grid",
        gridTemplateColumns: isMobile ? "1fr" : "repeat(2, 1fr)",
        gap: 20,
        marginBottom: 48
      }}>
        <button
          onClick={onNewQuote}
          style={{ padding: "28px 32px", borderRadius: 20, background: "linear-gradient(135deg, #F25C05 0%, #F22283 100%)", color: "#fff", border: "none", cursor: "pointer", display: "flex", alignItems: "center", gap: 20, fontSize: 18, fontWeight: 800, boxShadow: "0 8px 24px rgba(242,92,5,0.35)", transition: 'all 0.2s' }}
          onMouseEnter={e => e.currentTarget.style.transform = 'translateY(-4px)'}
          onMouseLeave={e => e.currentTarget.style.transform = 'translateY(0)'}
        >
          <div style={{ width: 56, height: 56, borderRadius: 16, background: "rgba(255,255,255,0.2)", display: "flex", alignItems: "center", justifyContent: "center" }}><FileText size={28} strokeWidth={2} /></div>
          <div className="text-left">
            <div style={{ fontSize: 20 }}>📄 Generate Proposal</div>
            <div style={{ fontSize: 13, opacity: 0.85 }}>Create PDF with Stellar hash</div>
          </div>
        </button>
        <button
          onClick={onNewClient}
          style={{ padding: "28px 32px", borderRadius: 20, background: "linear-gradient(135deg, #06b6d4 0%, #8b5cf6 100%)", color: "#fff", border: "none", cursor: "pointer", display: "flex", alignItems: "center", gap: 20, fontSize: 18, fontWeight: 800, boxShadow: "0 8px 24px rgba(6,182,212,0.35)", transition: 'all 0.2s' }}
          onMouseEnter={e => e.currentTarget.style.transform = 'translateY(-4px)'}
          onMouseLeave={e => e.currentTarget.style.transform = 'translateY(0)'}
        >
          <div style={{ width: 56, height: 56, borderRadius: 16, background: "rgba(255,255,255,0.2)", display: "flex", alignItems: "center", justifyContent: "center" }}><Users size={28} /></div>
          <div className="text-left">
            <div style={{ fontSize: 20 }}>➕ New Client</div>
            <div style={{ fontSize: 13, opacity: 0.85 }}>Add 3-question quick form</div>
          </div>
        </button>
      </div>

      {isAdmin && <EscrowRefunds />}

      {/* Conversion Trend Chart */}
      <div style={{
        backgroundColor: "#ffffff",
        borderRadius: 24,
        padding: 32,
        marginBottom: 48,
        boxShadow: "0px 20px 40px rgba(90, 65, 55, 0.04)",
        border: "1px solid rgba(0,0,0,0.02)"
      }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 32 }}>
          <div>
            <h3 style={{ fontSize: 18, fontWeight: 900, color: "#1b1c1b", marginBottom: 4 }}>Conversion Trend</h3>
            <p style={{ fontSize: 13, color: "#64748b", fontWeight: 600 }}>Performance evolution over the last 7 days</p>
          </div>
          <span style={{ fontSize: 10, fontWeight: 900, color: "#F22283", background: "rgba(242, 34, 131, 0.1)", padding: "4px 10px", borderRadius: 100, letterSpacing: 1 }}>LIVE TRACKING</span>
        </div>

        <div style={{ width: "100%", height: 200, position: "relative", marginTop: 40 }}>
          <svg width="100%" height="100%" viewBox="0 0 1000 200" preserveAspectRatio="none">
            <defs>
              <linearGradient id="chartGradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#F25C05" stopOpacity="0.1" />
                <stop offset="100%" stopColor="#F25C05" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path
              d="M0,150 Q150,160 250,120 T500,130 T750,110 T1000,80"
              fill="none"
              stroke="#F25C05"
              strokeWidth="3"
            />
            <path
              d="M0,150 Q150,160 250,120 T500,130 T750,110 T1000,80 L1000,200 L0,200 Z"
              fill="url(#chartGradient)"
            />
            {[0, 250, 500, 750, 1000].map((x, i) => {
              const y = [150, 120, 130, 110, 80][i];
              return <circle key={i} cx={x} cy={y} r="5" fill="#fff" stroke="#F25C05" strokeWidth="2" />;
            })}
          </svg>
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 20, color: "#94a3b8", fontSize: 11, fontWeight: 800 }}>
            <span>MON</span><span>TUE</span><span>WED</span><span>THU</span><span>FRI</span><span>SAT</span><span>SUN</span>
          </div>
        </div>
      </div>

      {/* Lists Grid */}
      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 32 }}>
        {/* Recent requests */}
        <div style={{ backgroundColor: "#ffffff", borderRadius: 24, padding: 32, boxShadow: "0px 20px 40px rgba(90, 65, 55, 0.04)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
            <h3 style={{ fontSize: 16, fontWeight: 900, color: "#1b1c1b" }}>Recent enquiries</h3>
          </div>
          <div style={{ display: "grid", gap: 12 }}>
            {requests.slice(0, 3).map(s => (
              <div
                key={s.id}
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "16px", backgroundColor: "#fcf9f7", borderRadius: 16 }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <div style={{ width: 36, height: 36, borderRadius: 10, background: "rgba(0,0,0,0.05)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <Users size={18} color="#64748b" />
                  </div>
                  <div>
                    <div style={{ fontWeight: 800, color: "#1b1c1b", fontSize: 14 }}>{s.name}</div>
                    <div style={{ fontSize: 11, color: "#94a3b8", fontWeight: 600 }}>{s.company || "E-commerce Integration"}</div>
                  </div>
                </div>
                <span style={{ fontSize: 9, padding: "4px 10px", borderRadius: 100, backgroundColor: getStatusColorDashboard(s.status) + "15", color: getStatusColorDashboard(s.status), fontWeight: 900, textTransform: 'uppercase' }}>
                  {getStatusLabelDashboard(s.status)}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Recent proposals */}
        <div style={{ backgroundColor: "#ffffff", borderRadius: 24, padding: 32, boxShadow: "0px 20px 40px rgba(90, 65, 55, 0.04)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
            <h3 style={{ fontSize: 16, fontWeight: 900, color: "#1b1c1b" }}>Recent proposals</h3>
            <button aria-label="View all proposals" onClick={() => onNavigate("proposals")} style={{ fontSize: 12, color: "#F25C05", background: "none", border: "none", cursor: "pointer", fontWeight: 800 }}>View all</button>
          </div>
          <div style={{ display: "grid", gap: 12 }}>
            {proposals.slice(0, 3).map(p => {
              const badge = getProposalStatusBadge(p);
              return (
                <button
                  type="button"
                  key={p.id}
                  aria-label={`View proposals for ${p.client || p.quoteNumber || 'client'}`}
                  onClick={() => onNavigate("proposals")}
                  style={{ display: "flex", justifyContent: "space-between", alignItems: "center", textAlign: "left", padding: "16px", backgroundColor: "#fcf9f7", borderRadius: 16, border: "none", cursor: 'pointer', transition: 'all 0.2s' }}
                  onMouseEnter={e => e.currentTarget.style.backgroundColor = '#f0edeb'}
                  onMouseLeave={e => e.currentTarget.style.backgroundColor = '#fcf9f7'}
                >
                  <span style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <span style={{ width: 36, height: 36, borderRadius: 10, background: "rgba(242, 92, 5, 0.05)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                      <FileText size={18} color="#F25C05" />
                    </span>
                    <span>
                      <span style={{ display: "block", fontWeight: 800, color: "#1b1c1b", fontSize: 14 }}>{p.quoteNumber}</span>
                      <span style={{ display: "block", fontSize: 11, color: "#94a3b8", fontWeight: 600 }}>{p.client}</span>
                    </span>
                  </span>
                  <span style={{ textAlign: "right" }}>
                    <span style={{ display: "block", fontWeight: 900, color: "#1b1c1b", fontSize: 14 }}>{p.amount?.toLocaleString()} USDC</span>
                    <span style={{ display: "block", fontSize: 9, fontWeight: 900, color: badge.textColor, textTransform: 'uppercase' }}>{badge.text}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
