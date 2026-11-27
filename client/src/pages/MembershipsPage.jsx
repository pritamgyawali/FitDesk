import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { format, parseISO } from 'date-fns';
import { Pause, Play, Trash2 } from 'lucide-react';
import { api, apiErrorMessage } from '../lib/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, Button, Card, PageHeader, Select, Spinner } from '../components/ui.jsx';

export default function MembershipsPage() {
  const { user } = useAuth();
  const canWrite = ['owner', 'receptionist'].includes(user?.role_name);
  const canDelete = ['owner', 'receptionist'].includes(user?.role_name);
  const [data, setData] = useState(null);
  const [status, setStatus] = useState('');
  const [expiringSoon, setExpiringSoon] = useState(false);
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    try {
      const params = { status, page, limit: 20 };
      if (expiringSoon) params.expiringWithinDays = 7;
      const res = await api.get('/memberships', { params });
      setData(res.data);
    }
    catch (err) { toast.error(apiErrorMessage(err)); }
  }, [status, expiringSoon, page]);

  useEffect(() => { load(); }, [load]);

  const pause = async (ms) => { try { await api.post(`/memberships/${ms.membership_id}/pause`); toast.success(`Paused ${ms.member_name}`); load(); } catch (err) { toast.error(apiErrorMessage(err)); } };
  const resume = async (ms) => { try { await api.post(`/memberships/${ms.membership_id}/resume`); toast.success(`Resumed ${ms.member_name}`); load(); } catch (err) { toast.error(apiErrorMessage(err)); } };
  const remove = async (ms) => {
    const reason = window.prompt(`Cancel membership for ${ms.member_name}? Optional reason:`,'');
    if (reason === null) return;
    try { await api.delete(`/memberships/${ms.membership_id}`, { data: { reason: reason || undefined } }); toast.success('Membership cancelled'); load(); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  };

  const sc = (s) => s === 'active' ? 'green' : s === 'paused' ? 'amber' : s === 'cancelled' ? 'red' : 'slate';
  const tp = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  return (
    <>
      <PageHeader title="Memberships" subtitle={data ? `${data.total} total` : undefined}
        actions={<div className="flex gap-2"><Button variant={expiringSoon ? 'primary' : 'secondary'} onClick={() => { setExpiringSoon((v) => !v); setPage(1); }}>Expiring in 7 days</Button><Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-40"><option value="">All</option><option value="active">Active</option><option value="paused">Paused</option><option value="expired">Expired</option><option value="cancelled">Cancelled</option></Select></div>}
      />
      <Card className="p-0">
        {!data ? <div className="flex justify-center py-16"><Spinner /></div> : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800">
                <th className="px-5 py-3">Member</th><th className="px-5 py-3">Plan</th><th className="px-5 py-3">Start</th><th className="px-5 py-3">Expiry</th><th className="px-5 py-3">Status</th>
                {(canWrite || canDelete) && <th className="px-5 py-3" />}
              </tr>
            </thead>
            <tbody>
              {data.memberships.length === 0 && <tr><td colSpan={6} className="px-5 py-10 text-center text-slate-400">No memberships found</td></tr>}
              {data.memberships.map((ms) => (
                <tr key={ms.membership_id} className="table-row-hover">
                  <td className="px-5 py-3 font-medium dark:text-white">{ms.member_name}</td>
                  <td className="px-5 py-3">{ms.plan_name} <span className="ml-1 text-xs text-slate-400">Rs. {Number(ms.plan_price).toLocaleString()}</span></td>
                  <td className="px-5 py-3 dark:text-slate-400">{format(parseISO(ms.start_date), 'dd MMM yyyy')}</td>
                  <td className="px-5 py-3 dark:text-slate-400">{format(parseISO(ms.expiry_date), 'dd MMM yyyy')}</td>
                  <td className="px-5 py-3"><Badge color={sc(ms.status)}>{ms.status}</Badge>{ms.paused_days > 0 && <span className="ml-2 text-xs text-slate-400">{ms.paused_days}d paused</span>}</td>
                  {(canWrite || canDelete) && (
                    <td className="px-5 py-3">
                      <div className="flex justify-end gap-1.5">
                        {canWrite && ms.status === 'active' && <Button variant="secondary" className="!px-2 !py-1.5" onClick={() => pause(ms)}><Pause size={14} /></Button>}
                        {canWrite && ms.status === 'paused' && <Button variant="secondary" className="!px-2 !py-1.5" onClick={() => resume(ms)}><Play size={14} /></Button>}
                        {canDelete && ms.status !== 'cancelled' && <Button variant="danger" className="!px-2 !py-1.5" title="Cancel membership" onClick={() => remove(ms)}><Trash2 size={14} /></Button>}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {tp > 1 && <div className="mt-4 flex items-center justify-end gap-2 text-sm"><Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-slate-500 dark:text-slate-400">Page {page} of {tp}</span><Button variant="secondary" disabled={page >= tp} onClick={() => setPage(page + 1)}>Next</Button></div>}
    </>
  );
}
