import { LayoutDashboard, FileText, Users, CheckSquare, LogOut, X, Plus } from 'lucide-react';
import { ModalDialog } from '../ModalDialog';

interface SidebarProps {
  activeTab: string;
  onTabChange: (tab: string) => void;
  userName: string;
  onLogout: () => void;
  proposalCount: number;
  clientCount: number;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  isMobile?: boolean;
  onCloseMobile?: () => void;
}

export function Sidebar({ 
  activeTab, 
  onTabChange, 
  onLogout,
  proposalCount,
  clientCount,
  collapsed = false,
  isMobile = false,
  onCloseMobile,
}: SidebarProps) {
  const navItems: { id: string; label: string; icon: typeof LayoutDashboard; count?: number }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'proposals', label: 'Proposals', icon: FileText, count: proposalCount },
    { id: 'clients', label: 'Clients', icon: Users, count: clientCount },
    { id: 'tasks', label: 'Tasks', icon: CheckSquare },
  ];

  const sidebarWidth = isMobile ? 240 : (collapsed ? 72 : 240);
  if (isMobile && collapsed) return null;

  const sidebar = (
      <aside style={{
        width: sidebarWidth,
        backgroundColor: '#fff',
        borderRight: '1px solid #eee',
        position: 'fixed',
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        transition: 'transform 0.3s ease, width 0.3s ease',
        zIndex: 1000,
        left: 0,
        top: 0,
        fontFamily: 'Montserrat, sans-serif',
      }}>
        {/* Logo */}
        <div style={{ padding: '20px 16px', borderBottom: '1px solid #f0f0f0' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <img src="/logo.png" alt="" style={{ width: 28, height: 28, objectFit: 'contain' }} />
            {!collapsed && (
              <div>
                <div style={{ fontSize: 13, fontWeight: 800, color: '#1A1A1A' }}>AI <span style={{ color: '#F25C05' }}>BORA</span></div>
                <div style={{ fontSize: 9, fontWeight: 600, color: '#999', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Admin</div>
              </div>
            )}
            {isMobile && <button type="button" aria-label="Close navigation" onClick={onCloseMobile} style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}><X size={18} color="#666" aria-hidden="true" /></button>}
          </div>
        </div>

        {/* Navigation */}
        <nav aria-label="Staff navigation" style={{ flex: 1, padding: '12px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                type="button"
                key={item.id}
                aria-label={item.label}
                aria-current={isActive ? 'page' : undefined}
                title={collapsed ? item.label : undefined}
                onClick={() => onTabChange(item.id)}
                style={{
                  width: '100%',
                  padding: collapsed ? '10px' : '10px 12px',
                  background: isActive ? 'rgba(242, 92, 5, 0.1)' : 'transparent',
                  color: isActive ? '#F25C05' : '#666',
                  border: 'none',
                  borderRadius: 8,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: collapsed ? 'center' : 'flex-start',
                  gap: 8,
                  fontSize: 12,
                  fontWeight: isActive ? 700 : 500,
                  transition: 'all 0.2s',
                }}
              >
                <Icon size={16} strokeWidth={isActive ? 2.5 : 2} aria-hidden="true" />
                {!collapsed && <span>{item.label}</span>}
                {!collapsed && (item.count ?? 0) > 0 && (
                  <span style={{ marginLeft: 'auto', background: isActive ? '#F25C05' : '#eee', color: isActive ? '#fff' : '#666', fontSize: 9, fontWeight: 700, padding: '2px 6px', borderRadius: 100 }}>
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}

          {!collapsed && (
            <button type="button" onClick={() => window.location.href = '/admin/quote'} style={{
              width: '100%',
              padding: '10px',
              background: 'linear-gradient(135deg, #F25C05, #F22283)',
              color: '#fff',
              border: 'none',
              borderRadius: 10,
              fontWeight: 700,
              fontSize: 11,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              marginTop: 12,
            }}>
              <Plus size={14} aria-hidden="true" /> New Proposal
            </button>
          )}
        </nav>

        {/* Footer */}
        <div style={{ padding: '12px', borderTop: '1px solid #f0f0f0' }}>
          <button type="button" aria-label="Sign out" onClick={onLogout} style={{
            width: '100%',
            padding: '8px 12px',
            background: 'transparent',
            color: '#dc2626',
            border: 'none',
            borderRadius: 8,
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: collapsed ? 'center' : 'flex-start',
            gap: 8,
            fontSize: 12,
            fontWeight: 600,
          }}>
            <LogOut size={16} aria-hidden="true" />
            {!collapsed && <span>Sign out</span>}
          </button>
        </div>
      </aside>
  );

  if (!isMobile || !onCloseMobile) return sidebar;
  return (
    <ModalDialog label="Staff navigation" onClose={onCloseMobile} style={{ backdropFilter: 'blur(4px)', padding: 0 }}>
      {sidebar}
    </ModalDialog>
  );
}
