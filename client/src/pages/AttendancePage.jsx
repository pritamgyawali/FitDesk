import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import toast from 'react-hot-toast';
import { LogIn } from 'lucide-react';
import { api, apiErrorMessage } from '../lib/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, Button, Card, Input, Label, PageHeader, Spinner } from '../components/ui.jsx';

export default function AttendancePage() {
  const { user } = useAuth();
  const canScan = ['owner', 'receptionist'].includes(user?.role_name);
  const [data, setData] = useState(null);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const form = useForm({ defaultValues: { query: '' } });

  const load = useCallback(async () => {
    try { const res = await api.get('/attendance', { params: { date, limit: 100 } }); setData(res.data); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  }, [date]);

  useEffect(() => { load(); }, [load]);

  const onScan = async ({ query }) => {
    const value = query.trim();
    if (!value) return;
    try {
      const payload = /^\d+$/.test(value) ? { memberId: Number(value) } : { cardUid: value };
      const res = await api.post('/attendance/scan', payload);
      toast.success(`${res.data.action.replace('_', ' ')} — ${res.data.member_name}`); form.reset(); load();
    } catch (err) { toast.error(apiErrorMessage(err)); }
  };

  return (
    <>
      <PageHeader title="Attendance" subtitle={`${date} · ${data?.total ?? 0} visits`}
        actions={canScan && <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-44" />}
      />
      {canScan && (
        <Card className="mb-5">
          <form onSubmit={form.handleSubmit(onScan)} className="flex items-end gap-3">
            <div className="flex-1">
              <Label><span className="inline-flex items-center gap-1.5">Scan RFID card or type member ID</span></Label>
              <Input placeholder="Card UID or member ID" autoFocus {...form.register('query')} className="max-w-md" />
            </div>
            <Button type="submit" disabled={form.formState.isSubmitting}>Check in / out</Button>
          </form>
          <p className="mt-2 text-xs text-slate-400">First scan = check in, second scan = check out. This is the endpoint your front-desk RFID reader will call.</p>
        </Card>
      )}

      <Card className="p-0">
        {!data ? <div className="flex justify-center py-16"><Spinner /></div> : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800">
                <th className="px-5 py-3">Member</th><th className="px-5 py-3">Check-in</th><th className="px-5 py-3">Check-out</th><th className="px-5 py-3">Source</th><th className="px-5 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {data.attendance.length === 0 && <tr><td colSpan={5} className="px-5 py-10 text-center text-slate-400">No visits on this date</td></tr>}
              {data.attendance.map((a) => (
                <tr key={a.attendance_id} className="table-row-hover">
                  <td className="px-5 py-3 font-medium dark:text-white">{a.member_name}</td>
                  <td className="px-5 py-3 dark:text-slate-400">{a.check_in?.slice(0, 5)}</td>
                  <td className="px-5 py-3 dark:text-slate-400">{a.check_out?.slice(0, 5) ?? '—'}</td>
                  <td className="px-5 py-3 uppercase text-xs dark:text-slate-400">{a.source}</td>
                  <td className="px-5 py-3">{a.check_out ? <Badge color="slate">left</Badge> : <Badge color="green"><LogIn size={11} className="mr-1 inline" />in gym</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
