import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import toast from 'react-hot-toast';
import { format, parseISO } from 'date-fns';
import { Plus, RotateCcw, Ban } from 'lucide-react';
import { api, apiErrorMessage } from '../lib/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, Button, Card, Input, Label, Modal, PageHeader, Select, Spinner } from '../components/ui.jsx';

export default function PaymentsPage() {
  const { user } = useAuth();
  const canRecord = ['owner', 'receptionist'].includes(user?.role_name);
  const canManage = ['owner', 'receptionist'].includes(user?.role_name);
  const [data, setData] = useState(null);
  const [members, setMembers] = useState([]);
  const [method, setMethod] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const form = useForm({ defaultValues: { memberId: '', amount: '', method: 'cash', referenceCode: '' } });

  const load = useCallback(async () => {
    try { const res = await api.get('/payments', { params: { method, page, limit: 20 } }); setData(res.data); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  }, [method, page]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { api.get('/members', { params: { status: 'active', limit: 100 } }).then((res) => setMembers(res.data.members)).catch(() => {}); }, []);

  const onRecord = async (values) => {
    try {
      await api.post('/payments', { memberId: Number(values.memberId), amount: Number(values.amount), method: values.method, referenceCode: values.referenceCode || undefined });
      toast.success('Payment recorded'); setOpen(false); form.reset(); load();
    } catch (err) { toast.error(apiErrorMessage(err)); }
  };

  const voidPayment = async (pm) => {
    const reason = window.prompt(`Void payment #${pm.payment_id}? Optional reason:` , '');
    if (reason === null) return;
    try { await api.post(`/payments/${pm.payment_id}/void`, { reason: reason || undefined }); toast.success('Payment voided'); load(); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  };

  const refundPayment = async (pm) => {
    const remaining = Number(pm.amount) - Number(pm.refunded_amount ?? 0);
    const amountStr = window.prompt(`Refund amount for payment #${pm.payment_id} (max Rs. ${remaining.toLocaleString()}):`, String(remaining));
    if (amountStr === null) return;
    const amount = Number(amountStr);
    if (!Number.isFinite(amount) || amount <= 0) return toast.error('Enter a valid refund amount');
    const reason = window.prompt('Refund reason (optional):', '') ?? undefined;
    try { await api.post(`/payments/${pm.payment_id}/refund`, { amount, reason: reason || undefined }); toast.success('Payment refunded'); load(); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  };

  const statusColor = (s) => s === 'completed' ? 'green' : s === 'pending' ? 'amber' : s === 'partially_refunded' ? 'amber' : s === 'refunded' ? 'slate' : 'red';
  const tp = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  return (
    <>
      <PageHeader title="Payments" subtitle={data ? `${data.total} total` : undefined}
        actions={canRecord && <Button onClick={() => setOpen(true)}><Plus size={16} /> Record payment</Button>}
      />
      <Card className="p-0">
        {!data ? <div className="flex justify-center py-16"><Spinner /></div> : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800">
                <th className="px-5 py-3">ID</th><th className="px-5 py-3">Member</th><th className="px-5 py-3">Amount</th><th className="px-5 py-3">Method</th><th className="px-5 py-3">Date</th><th className="px-5 py-3">Status</th>{canManage && <th className="px-5 py-3" />}
              </tr>
            </thead>
            <tbody>
              {data.payments.length === 0 && <tr><td colSpan={canManage ? 7 : 6} className="px-5 py-10 text-center text-slate-400">No payments recorded</td></tr>}
              {data.payments.map((pm) => (
                <tr key={pm.payment_id} className="table-row-hover">
                  <td className="px-5 py-3 font-mono text-xs">#{pm.payment_id}</td>
                  <td className="px-5 py-3 font-medium dark:text-white">{pm.member_name ?? '—'}</td>
                  <td className="px-5 py-3 font-semibold dark:text-white">
                    Rs. {Number(pm.amount).toLocaleString()}
                    {Number(pm.refunded_amount) > 0 && <div className="text-xs font-normal text-slate-400">Refunded Rs. {Number(pm.refunded_amount).toLocaleString()}</div>}
                  </td>
                  <td className="px-5 py-3 capitalize dark:text-slate-400">{pm.method}</td>
                  <td className="px-5 py-3 dark:text-slate-400">{format(parseISO(pm.date), 'dd MMM yyyy')}</td>
                  <td className="px-5 py-3"><Badge color={statusColor(pm.status)}>{pm.status.replace('_', ' ')}</Badge></td>
                  {canManage && (
                    <td className="px-5 py-3">
                      <div className="flex justify-end gap-1.5">
                        {['completed', 'partially_refunded'].includes(pm.status) && (
                          <>
                            <Button variant="secondary" className="!px-2 !py-1.5" title="Refund" onClick={() => refundPayment(pm)}><RotateCcw size={14} /></Button>
                            <Button variant="danger" className="!px-2 !py-1.5" title="Void" onClick={() => voidPayment(pm)}><Ban size={14} /></Button>
                          </>
                        )}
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

      <Modal open={open} onClose={() => setOpen(false)} title="Record payment">
        <form onSubmit={form.handleSubmit(onRecord)} className="space-y-3">
          <div><Label>Member *</Label><Select {...form.register('memberId')} required><option value="" disabled>Select member</option>{members.map((m) => <option key={m.member_id} value={m.member_id}>#{String(m.member_id).padStart(4, '0')} — {m.full_name}</option>)}</Select></div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Amount (NPR) *</Label><Input type="number" min="1" step="0.01" {...form.register('amount')} required /></div>
            <div><Label>Method</Label><Select {...form.register('method')}><option value="cash">Cash</option><option value="esewa">eSewa</option><option value="khalti">Khalti</option><option value="fonepay">Fonepay</option></Select></div>
          </div>
          <div><Label>Reference (optional)</Label><Input {...form.register('referenceCode')} placeholder="Transaction ID for online payments" /></div>
          <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>{form.formState.isSubmitting ? <Spinner /> : 'Save payment'}</Button>
        </form>
      </Modal>
    </>
  );
}