import { shortAddr } from './brand/Layout';
import { motion, useReducedMotion } from './brand/MotionBits';
import { EXPLORER_URLS } from '../config/contracts';
import type { VendorPayment } from '../lib/agentPayments';

export function PaymentsTableSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="ab-table-wrap">
      <table className="ab-table">
        <thead>
          <tr><th>Date (UTC)</th><th>From wallet</th><th>Amount</th><th>Service</th><th>Status</th><th>Transaction</th></tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }).map((_, i) => (
            <tr key={i} className="ab-skeleton-row">
              {Array.from({ length: 6 }).map((__, j) => (
                <td key={j}><span className="ab-skeleton" /></td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PaymentsTable({ payments }: { payments: VendorPayment[] }) {
  const reduce = useReducedMotion();
  return (
    <div className="ab-table-wrap">
      <table className="ab-table">
        <thead>
          <tr><th>Date (UTC)</th><th>From wallet</th><th>Amount</th><th>Service</th><th>Status</th><th>Transaction</th></tr>
        </thead>
        <tbody>
          {payments.map((p, i) => {
            const svc = p.serviceId;
            return (
              <motion.tr
                key={p.id}
                initial={reduce ? false : { opacity: 0, x: -12 }}
                whileInView={{ opacity: 1, x: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.4, delay: Math.min(i * 0.06, 0.5) }}
              >
                <td className="ab-muted">{p.createdAt.replace('T', ' ').slice(0, 16)}</td>
                <td className="ab-mono">{shortAddr(p.from, 6)}</td>
                <td><span className="ab-amount">{p.amount} {p.asset}</span></td>
                <td>{svc ? <span className={'ab-badge ab-svc-' + svc}>{svc}</span> : <span className="ab-faint">—</span>}</td>
                <td><span className="ab-status-ok">Confirmed</span></td>
                <td><a href={EXPLORER_URLS.transaction(p.txHash)} target="_blank" rel="noopener noreferrer">{shortAddr(p.txHash, 8)} ↗</a></td>
              </motion.tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
