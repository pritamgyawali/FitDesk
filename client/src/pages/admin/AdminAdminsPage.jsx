import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { adminApi } from '../../lib/adminApi.js';
import { apiErrorMessage } from '../../lib/api.js';
import { Badge, Card, PageHeader, Spinner } from '../../components/ui.jsx';
import { useAdminAuth } from '../../context/AdminAuthContext.jsx';

export default function AdminAdminsPage() {
  const { admin } = useAdminAuth();
  const [rows, setRows] = useState(null);
  useEffect(() => { adminApi.get('/admin/platform/admins').then((res) => setRows(res.data.admins)).catch((err) => toast.error(apiErrorMessage(err))); }, []);
  if (!rows) return <div className="flex justify-center py-16"><Spinner /></div>;
  const recentCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const recent = rows.filter((r) => new Date(r.created_at).getTime() >= recentCutoff);
  const renderTable = (items) => (
    <Card className="overflow-x-auto p-0">
      <table className="w-full text-sm">
        <thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800"><th className="px-4 py-3">Name</th><th className="px-4 py-3">Email</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Franchise</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Last login</th></tr></thead>
        <tbody>{items.map((r) => (
          <tr key={r.admin_id} className="table-row-hover">
            <td className="px-4 py-3 dark:text-white">{r.name}</td><td className="px-4 py-3 dark:text-slate-300">{r.email}</td>
            <td className="px-4 py-3">{r.admin_type}</td><td className="px-4 py-3 dark:text-slate-300">{r.franchise_name ?? '—'}</td>
            <td className="px-4 py-3"><Badge color={r.is_active ? 'green' : 'red'}>{r.is_active ? 'active' : 'inactive'}</Badge></td>
            <td className="px-4 py-3 dark:text-slate-300">{r.last_login_at ? new Date(r.last_login_at).toLocaleString() : '—'}</td>
          </tr>
        ))}</tbody>
      </table>
    </Card>
  );
  return (
    <>
      <PageHeader title="Admins" subtitle={admin?.admin_type === 'platform' ? 'All admins (read-only actions limited)' : 'Admins in your franchise (read-only)'} />
      {recent.length > 0 && <div className="mb-4"><h2 className="mb-2 text-sm font-semibold text-amber-600 dark:text-amber-400">Recent changes (last 7 days)</h2>{renderTable(recent)}</div>}
      {renderTable(rows)}
    </>
  );
}