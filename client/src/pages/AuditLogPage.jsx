import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { api, apiErrorMessage } from '../lib/api.js';
import { Card, PageHeader, Spinner } from '../components/ui.jsx';

export default function AuditLogPage() {
  const [data, setData] = useState(null);
  useEffect(() => {
    api.get('/audit-logs').then((res) => setData(res.data)).catch((err) => toast.error(apiErrorMessage(err)));
  }, []);
  if (!data) return <div className="flex justify-center py-16"><Spinner /></div>;
  const rows = data.logs ?? [];
  const cols = rows[0] ? Object.keys(rows[0]).slice(0, 8) : [];
  return (
    <>
      <PageHeader title="Audit Log" subtitle="Read-only gym activity log" />
      <Card className="overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800">{cols.map((c) => <th key={c} className="px-4 py-3">{c}</th>)}</tr></thead>
          <tbody>
            {rows.length === 0 ? <tr><td colSpan={cols.length || 1} className="px-4 py-10 text-center text-slate-400">No records</td></tr> :
              rows.map((r, i) => <tr key={r.audit_id ?? i} className="table-row-hover">{cols.map((c) => <td key={c} className="px-4 py-3 dark:text-slate-300">{typeof r[c] === 'object' && r[c] !== null ? JSON.stringify(r[c]) : String(r[c] ?? '—')}</td>)}</tr>)}
          </tbody>
        </table>
      </Card>
    </>
  );
}
