import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { adminApi, getAdminGymId } from '../../lib/adminApi.js';
import { apiErrorMessage } from '../../lib/api.js';
import { Card, PageHeader, Spinner } from '../../components/ui.jsx';

export default function AdminReadonlyPage({ title, endpoint }) {
  const [data, setData] = useState(null);
  const gymId = getAdminGymId();
  useEffect(() => {
    if (!gymId) return;
    setData(null);
    adminApi.get(endpoint).then((res) => setData(res.data)).catch((err) => toast.error(apiErrorMessage(err)));
  }, [endpoint, gymId]);
  if (!gymId) return <Card>Select a gym first.</Card>;
  if (!data) return <div className="flex justify-center py-16"><Spinner /></div>;
  const rows = data.members ?? data.memberships ?? data.payments ?? data.attendance ?? data.logs ?? data.devices ?? [];
  const cols = rows[0] ? Object.keys(rows[0]).slice(0, 8) : [];
  return (
    <>
      <PageHeader title={title} subtitle="Read-only" />
      <Card className="overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800">{cols.map((c) => <th key={c} className="px-4 py-3">{c}</th>)}</tr></thead>
          <tbody>
            {rows.length === 0 ? <tr><td colSpan={cols.length || 1} className="px-4 py-10 text-center text-slate-400">No records</td></tr> :
              rows.map((r, i) => <tr key={r.id ?? r.audit_id ?? r.member_id ?? r.payment_id ?? r.attendance_id ?? r.membership_id ?? i} className="table-row-hover">{cols.map((c) => <td key={c} className="px-4 py-3 dark:text-slate-300">{String(r[c] ?? '—')}</td>)}</tr>)}
          </tbody>
        </table>
      </Card>
    </>
  );
}