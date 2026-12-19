import { getStatusColor, getStatusLabel } from "../../lib/labels";
import { theme } from "../../styles/theme";
import { useState, useEffect, useLayoutEffect, useRef } from "react";
import { usePageTitle } from "../../hooks/usePageTitle";

interface ProposalsProps {
  proposals: any[];
  loading: boolean;
  editingId: string | null;
  editData: any;
  onEdit: (id: string) => void;
  onSave: (id: string) => void;
  onCancel: () => void;
  onUpdateEditData: (data: any) => void;
  onDelete: (id: string, name: string) => void;
  onMarkSent: (p: any) => void;
  onRegistrarResponse: (p: any) => void;
  onRefresh: () => void;
}

export function Proposals({ proposals, loading, editingId, editData, onEdit, onSave, onCancel, onUpdateEditData, onDelete, onMarkSent, onRegistrarResponse, onRefresh }: ProposalsProps) {
  usePageTitle(
    'Admin Proposals · AI BORA',
    'Manage AI BORA client proposals, PDF links, and responses in the staff console.',
  );
  const [isMobile, setIsMobile] = useState(false);
  const [status, setStatus] = useState('');
  const clientInput = useRef<HTMLInputElement>(null);
  const editButtons = useRef(new Map<string, HTMLButtonElement>());
  const editedProposal = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (loading) return;
    if (editingId) {
      editedProposal.current = editingId;
      clientInput.current?.focus();
    } else if (editedProposal.current) {
      editButtons.current.get(editedProposal.current)?.focus();
      editedProposal.current = null;
    }
  }, [editingId, loading]);

  const copyProposal = async (path: string, client: string) => {
    setStatus('');
    try {
      await navigator.clipboard.writeText(new URL(path, window.location.origin).href);
      setStatus(`Proposal link for ${client} copied.`);
    } catch {
      setStatus('Could not copy the proposal link.');
    }
  };

  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth < 768);
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  return (
    <div>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 32, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ fontFamily: theme.fontFamily.sans, fontSize: isMobile ? 24 : 28, fontWeight: 900, color: theme.colors.text.primary, marginBottom: 8 }}>
            Proposals
          </h1>
          <p style={{ color: theme.colors.text.secondary, fontSize: 14 }}>{proposals.length} saved proposals</p>
        </div>
        <button
          onClick={onRefresh}
          style={{ padding: '12px 16px', borderRadius: 10, backgroundColor: '#fff', color: theme.colors.text.secondary, border: `1px solid ${theme.colors.border}`, fontWeight: 600, cursor: 'pointer', fontSize: 13 }}
        >
          Refresh
        </button>
      </div>

      <p role="status" className={status ? 'mb-3 text-sm' : 'sr-only'}>{status}</p>

      {/* States */}
      {loading ? (
        <div style={{ textAlign: 'center', padding: 64, color: theme.colors.text.secondary }}>Loading...</div>
      ) : proposals.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 64, color: theme.colors.text.secondary, backgroundColor: '#fff', borderRadius: 16, border: `1px solid ${theme.colors.border}` }}>
          No saved proposals yet.
        </div>
      ) : (
        <div style={{ display: 'grid', gap: isMobile ? 12 : 16 }}>
          {proposals.map((p) => {
            const sharePath = p.accessToken ? `/proposal/${encodeURIComponent(p.accessToken)}` : null;
            const brandCount = Array.isArray(p.marcas) ? p.marcas.length : Number(p.marcas) || 0;
            return (
            <div key={p.id} style={{ backgroundColor: '#fff', borderRadius: isMobile ? 12 : 16, padding: isMobile ? 16 : 24, border: `1px solid ${theme.colors.border}` }}>

              {/* Edit mode */}
              {editingId === p.id ? (
                <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'repeat(4, 1fr)', gap: 12 }}>
                  <div>
                    <label htmlFor={`proposal-client-${p.id}`} style={{ fontSize: 11, color: theme.colors.text.secondary, fontWeight: 600, display: 'block', marginBottom: 6 }}>Client</label>
                    <input
                      ref={clientInput}
                      id={`proposal-client-${p.id}`}
                      value={editData.client}
                      onChange={(e) => onUpdateEditData({ ...editData, client: e.target.value })}
                      style={{ width: '100%', padding: '12px', borderRadius: 8, border: `1px solid ${theme.colors.border}`, fontSize: 13, backgroundColor: '#fafafa', color: theme.colors.text.primary, outline: 'none' }}
                    />
                  </div>
                  <div>
                    <label htmlFor={`proposal-amount-${p.id}`} style={{ fontSize: 11, color: theme.colors.text.secondary, fontWeight: 600, display: 'block', marginBottom: 6 }}>Amount (€)</label>
                    <input
                      id={`proposal-amount-${p.id}`}
                      type="number"
                      value={editData.amount}
                      onChange={(e) => onUpdateEditData({ ...editData, amount: parseFloat(e.target.value) })}
                      style={{ width: '100%', padding: '12px', borderRadius: 8, border: `1px solid ${theme.colors.border}`, fontSize: 13, backgroundColor: '#fafafa', color: theme.colors.text.primary, outline: 'none' }}
                    />
                  </div>
                  <div>
                    <label htmlFor={`proposal-discount-${p.id}`} style={{ fontSize: 11, color: theme.colors.text.secondary, fontWeight: 600, display: 'block', marginBottom: 6 }}>Discount (€)</label>
                    <input
                      id={`proposal-discount-${p.id}`}
                      type="number"
                      value={editData.desconto}
                      onChange={(e) => onUpdateEditData({ ...editData, desconto: parseFloat(e.target.value) })}
                      style={{ width: '100%', padding: '12px', borderRadius: 8, border: `1px solid ${theme.colors.border}`, fontSize: 13, backgroundColor: '#fafafa', color: theme.colors.text.primary, outline: 'none' }}
                    />
                  </div>
                  <div>
                    <label htmlFor={`proposal-brands-${p.id}`} style={{ fontSize: 11, color: theme.colors.text.secondary, fontWeight: 600, display: 'block', marginBottom: 6 }}>Brands</label>
                    <input
                      id={`proposal-brands-${p.id}`}
                      type="number"
                      value={Array.isArray(editData.marcas) ? editData.marcas.length : editData.marcas ?? 0}
                      readOnly={Array.isArray(editData.marcas)}
                      onChange={(e) => onUpdateEditData({ ...editData, marcas: parseInt(e.target.value) })}
                      style={{ width: '100%', padding: '12px', borderRadius: 8, border: `1px solid ${theme.colors.border}`, fontSize: 13, backgroundColor: '#fafafa', color: theme.colors.text.primary, outline: 'none' }}
                    />
                  </div>
                  <div style={{ gridColumn: isMobile ? '1' : '1 / -1', display: 'flex', gap: 12, marginTop: 8 }}>
                    <button
                      onClick={() => onSave(p.id)}
                      style={{ flex: 1, padding: '14px', borderRadius: 8, backgroundColor: '#10B981', color: '#fff', border: 'none', fontWeight: 600, cursor: 'pointer', fontSize: 13, minHeight: 44 }}
                    >
                      Save
                    </button>
                    <button
                      onClick={onCancel}
                      style={{ flex: 1, padding: '14px', borderRadius: 8, backgroundColor: '#f3f4f6', color: theme.colors.text.secondary, border: 'none', fontWeight: 600, cursor: 'pointer', fontSize: 13, minHeight: 44 }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>

              ) : (
                /* View mode */
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: isMobile ? 12 : 24, flexDirection: isMobile ? 'column' : 'row' }}>
                  <div style={{ flex: 1 }}>
                    {/* Name + status badge */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: isMobile ? 16 : 18, fontWeight: 700, color: theme.colors.text.primary, fontFamily: theme.fontFamily.sans }}>
                        {p.client}
                      </span>
                      <span
                        style={{
                          fontSize: 11,
                          padding: '4px 12px',
                          borderRadius: 20,
                          fontWeight: 600,
                          backgroundColor: getStatusColor(p) + '15',
                          color: getStatusColor(p),
                        }}
                      >
                        {getStatusLabel(p)}
                      </span>
                    </div>

                    {/* Meta info */}
                    <div style={{ fontSize: 13, color: theme.colors.text.secondary, marginBottom: 12, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      <span>{p.quoteNumber}</span>
                      <span style={{ color: '#F25C05', fontWeight: 700 }}>{p.amount?.toFixed(2)} €</span>
                      <span>{brandCount} brand{brandCount !== 1 ? "s" : ""}</span>
                      {p.sentAt && <span style={{ color: '#3498DB' }}>Sent: {p.sentAt}</span>}
                    </div>

                    {/* Service tags */}
                    {p.services && p.services.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {p.services.slice(0, 4).map((s: string, i: number) => (
                          <span key={i} style={{ fontSize: 11, backgroundColor: '#f3f4f6', padding: '6px 12px', borderRadius: 20, color: theme.colors.text.secondary, fontWeight: 500 }}>
                            {s}
                          </span>
                        ))}
                        {p.services.length > 4 && (
                          <span style={{ fontSize: 11, color: theme.colors.text.secondary }}>+{p.services.length - 4}</span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: isMobile ? 12 : 0 }}>
                    {sharePath && <>
                    <a
                      href={sharePath}
                      aria-label={`View proposal for ${p.client}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ padding: '12px 16px', borderRadius: 8, backgroundColor: '#3498DB', color: '#fff', fontSize: 12, fontWeight: 600, textDecoration: 'none', display: 'inline-block', minHeight: 44, alignItems: 'center' }}
                    >
                      View
                    </a>
                    <button
                      aria-label={`Copy proposal link for ${p.client}`}
                      onClick={() => copyProposal(sharePath, p.client)}
                      style={{ padding: '12px 16px', borderRadius: 8, backgroundColor: '#f3f4f6', color: theme.colors.text.secondary, border: 'none', fontSize: 12, fontWeight: 600, cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center' }}
                    >
                      Copy
                    </button>
                    </>}
                    <button
                      ref={element => {
                        if (element) editButtons.current.set(p.id, element);
                        else editButtons.current.delete(p.id);
                      }}
                      aria-label={`Edit proposal for ${p.client}`}
                      onClick={() => onEdit(p.id)}
                      style={{ padding: '12px 16px', borderRadius: 8, backgroundColor: '#fff7ed', color: '#F25C05', border: 'none', fontSize: 12, fontWeight: 600, cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center' }}
                    >
                      Edit
                    </button>
                    <button
                      aria-label={`Mark proposal for ${p.client} as sent`}
                      onClick={() => onMarkSent(p)}
                      style={{ padding: '12px 16px', borderRadius: 8, backgroundColor: p.sentAt ? '#dbeafe' : '#f3f4f6', color: p.sentAt ? '#3498DB' : theme.colors.text.secondary, border: 'none', fontSize: 12, fontWeight: 600, cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center' }}
                    >
                      Sent
                    </button>

                    {p.response === "yes" ? (
                      <span style={{ padding: '12px 16px', borderRadius: 8, backgroundColor: '#10B981', color: '#fff', fontSize: 12, fontWeight: 600, minHeight: 44, display: 'flex', alignItems: 'center' }}>
                        ✓ Accepted
                      </span>
                    ) : p.response === "not" ? (
                      <span style={{ padding: '12px 16px', borderRadius: 8, backgroundColor: '#dc2626', color: '#fff', fontSize: 12, fontWeight: 600, minHeight: 44, display: 'flex', alignItems: 'center' }}>
                        ✕ Declined
                      </span>
                    ) : p.response === "redo" ? (
                      <span style={{ padding: '12px 16px', borderRadius: 8, backgroundColor: '#F25C05', color: '#fff', fontSize: 12, fontWeight: 600, minHeight: 44, display: 'flex', alignItems: 'center' }}>
                        ↩ Review
                      </span>
                    ) : (
                      <button
                        aria-label={`Record response for ${p.client}`}
                        onClick={() => onRegistrarResponse(p)}
                        style={{ padding: '12px 16px', borderRadius: 8, backgroundColor: '#f3f4f6', color: theme.colors.text.secondary, border: 'none', fontSize: 12, fontWeight: 600, cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center' }}
                      >
                        Response
                      </button>
                    )}

                    <button
                      aria-label={`Delete proposal for ${p.client}`}
                      onClick={() => onDelete(p.id, p.client)}
                      style={{ padding: '12px 16px', borderRadius: 8, backgroundColor: '#fef2f2', color: '#dc2626', border: 'none', fontSize: 12, fontWeight: 600, cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center' }}
                    >
                      X
                    </button>
                  </div>
                </div>
              )}
            </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
