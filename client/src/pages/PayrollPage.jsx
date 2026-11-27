import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import toast from 'react-hot-toast';
import { format, parseISO } from 'date-fns';
import { Plus } from 'lucide-react';
import { api, apiErrorMessage } from '../lib/api.js';
import { Badge, Button, Card, Input, Label, Modal, PageHeader, Select, Spinner } from '../components/ui.jsx';

export default function PayrollPage() {
  const [tab, setTab] = useState('compensation');
  const [comp, setComp] = useState(null);
  const [payments, setPayments] = useState(null);
  const [staffUsers, setStaffUsers] = useState([]);
  const [openComp, setOpenComp] = useState(false);
  const [openPay, setOpenPay] = useState(false);

  const compForm = useForm({ defaultValues: { userId: '', baseSalary: '', payFrequency: 'monthly', effectiveDate: new Date().toISOString().slice(0, 10), notes: '' } });
  const payForm = useForm({ defaultValues: { userId: '', amount: '', paymentDate: new Date().toISOString().slice(0, 10), method: 'cash', periodStart: '', periodEnd: '', referenceCode: '', notes: '' } });

  const load = useCallback(async () => {
    try {
      const [c, p] = await Promise.all([api.get('/payroll/compensation'), api.get('/payroll/salary-payments')]);
      setComp(c.data); setPayments(p.data);
    } catch (err) { toast.error(apiErrorMessage(err)); }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { api.get('/users').then((r) => setStaffUsers(r.data.users ?? [])).catch(() => {}); }, []);

  const onCreateComp = async (values) => {
    try {
      await api.post('/payroll/compensation', { ...values, userId: Number(values.userId), baseSalary: Number(values.baseSalary), notes: values.notes || undefined });
      toast.success('Compensation saved'); setOpenComp(false); load();
    } catch (err) { toast.error(apiErrorMessage(err)); }
  };

  const onCreatePay = async (values) => {
    try {
      await api.post('/payroll/salary-payments', {
        userId: Number(values.userId), amount: Number(values.amount), paymentDate: values.paymentDate, method: values.method,
        periodStart: values.periodStart || undefined, periodEnd: values.periodEnd || undefined, referenceCode: values.referenceCode || undefined, notes: values.notes || undefined,
      });
      toast.success('Salary payment recorded'); setOpenPay(false); load();
    } catch (err) { toast.error(apiErrorMessage(err)); }
  };

  return (
    <>
      <PageHeader title="Payroll" subtitle="Owner-only compensation and salary payments"
        actions={<div className="flex gap-2"><Button variant={tab === 'compensation' ? 'primary' : 'secondary'} onClick={() => setTab('compensation')}>Compensation</Button><Button variant={tab === 'payments' ? 'primary' : 'secondary'} onClick={() => setTab('payments')}>Salary Payments</Button></div>} />

      {tab === 'compensation' && (
        <>
          <div className="mb-4"><Button onClick={() => setOpenComp(true)}><Plus size={16} /> Add compensation</Button></div>
          <Card className="p-0">
            {!comp ? <div className="flex justify-center py-16"><Spinner /></div> : (
              <table className="w-full text-sm">
                <thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800">
                  <th className="px-5 py-3">Staff</th><th className="px-5 py-3">Role</th><th className="px-5 py-3">Base salary</th><th className="px-5 py-3">Frequency</th><th className="px-5 py-3">Effective</th>
                </tr></thead>
                <tbody>
                  {comp.compensation.length === 0 && <tr><td colSpan={5} className="px-5 py-10 text-center text-slate-400">No compensation records</td></tr>}
                  {comp.compensation.map((c) => (
                    <tr key={c.compensation_id} className="table-row-hover">
                      <td className="px-5 py-3 font-medium dark:text-white">{c.user_name} {!c.user_active && <Badge color="red">inactive</Badge>}</td>
                      <td className="px-5 py-3 capitalize dark:text-slate-400">{c.role_name}</td>
                      <td className="px-5 py-3 font-semibold dark:text-white">Rs. {Number(c.base_salary).toLocaleString()}</td>
                      <td className="px-5 py-3 capitalize dark:text-slate-400">{c.pay_frequency.replace('_', ' ')}</td>
                      <td className="px-5 py-3 dark:text-slate-400">{format(parseISO(c.effective_date), 'dd MMM yyyy')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </>
      )}

      {tab === 'payments' && (
        <>
          <div className="mb-4 flex items-center justify-between"><Button onClick={() => setOpenPay(true)}><Plus size={16} /> Record salary payment</Button>{payments && <span className="text-sm text-slate-500 dark:text-slate-400">Total: Rs. {Number(payments.totalAmount).toLocaleString()}</span>}</div>
          <Card className="p-0">
            {!payments ? <div className="flex justify-center py-16"><Spinner /></div> : (
              <table className="w-full text-sm">
                <thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800">
                  <th className="px-5 py-3">Date</th><th className="px-5 py-3">Staff</th><th className="px-5 py-3">Amount</th><th className="px-5 py-3">Method</th><th className="px-5 py-3">Period</th>
                </tr></thead>
                <tbody>
                  {payments.payments.length === 0 && <tr><td colSpan={5} className="px-5 py-10 text-center text-slate-400">No salary payments recorded</td></tr>}
                  {payments.payments.map((p) => (
                    <tr key={p.salary_payment_id} className="table-row-hover">
                      <td className="px-5 py-3 dark:text-slate-400">{format(parseISO(p.payment_date), 'dd MMM yyyy')}</td>
                      <td className="px-5 py-3 font-medium dark:text-white">{p.user_name} {!p.user_active && <Badge color="red">inactive</Badge>}</td>
                      <td className="px-5 py-3 font-semibold dark:text-white">Rs. {Number(p.amount).toLocaleString()}</td>
                      <td className="px-5 py-3 capitalize dark:text-slate-400">{p.method.replace('_', ' ')}</td>
                      <td className="px-5 py-3 dark:text-slate-400">{p.period_start ? `${p.period_start} → ${p.period_end ?? '—'}` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </>
      )}

      <Modal open={openComp} onClose={() => setOpenComp(false)} title="Add compensation">
        <form onSubmit={compForm.handleSubmit(onCreateComp)} className="space-y-3">
          <div><Label>Staff/Trainer *</Label><Select {...compForm.register('userId')} required><option value="" disabled>Select user</option>{staffUsers.filter((u) => ['receptionist', 'trainer'].includes(u.role_name)).map((u) => <option key={u.user_id} value={u.user_id}>{u.name} ({u.role_name}{u.is_active ? '' : ', inactive'})</option>)}</Select></div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Base salary (NPR) *</Label><Input type="number" min="0" step="0.01" {...compForm.register('baseSalary')} required /></div>
            <div><Label>Frequency *</Label><Select {...compForm.register('payFrequency')}><option value="monthly">Monthly</option><option value="weekly">Weekly</option><option value="biweekly">Biweekly</option><option value="daily">Daily</option><option value="per_session">Per session</option></Select></div>
          </div>
          <div><Label>Effective date *</Label><Input type="date" {...compForm.register('effectiveDate')} required /></div>
          <div><Label>Notes</Label><Input {...compForm.register('notes')} /></div>
          <Button type="submit" className="w-full" disabled={compForm.formState.isSubmitting}>{compForm.formState.isSubmitting ? <Spinner /> : 'Save compensation'}</Button>
        </form>
      </Modal>

      <Modal open={openPay} onClose={() => setOpenPay(false)} title="Record salary payment">
        <form onSubmit={payForm.handleSubmit(onCreatePay)} className="space-y-3">
          <div><Label>Staff/Trainer *</Label><Select {...payForm.register('userId')} required><option value="" disabled>Select user</option>{staffUsers.filter((u) => ['receptionist', 'trainer'].includes(u.role_name)).map((u) => <option key={u.user_id} value={u.user_id}>{u.name} ({u.role_name}{u.is_active ? '' : ', inactive'})</option>)}</Select></div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Amount (NPR) *</Label><Input type="number" min="1" step="0.01" {...payForm.register('amount')} required /></div>
            <div><Label>Payment date *</Label><Input type="date" {...payForm.register('paymentDate')} required /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Period start</Label><Input type="date" {...payForm.register('periodStart')} /></div>
            <div><Label>Period end</Label><Input type="date" {...payForm.register('periodEnd')} /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Method</Label><Select {...payForm.register('method')}><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="esewa">eSewa</option><option value="khalti">Khalti</option><option value="fonepay">Fonepay</option><option value="other">Other</option></Select></div>
            <div><Label>Reference</Label><Input {...payForm.register('referenceCode')} /></div>
          </div>
          <div><Label>Notes</Label><Input {...payForm.register('notes')} /></div>
          <Button type="submit" className="w-full" disabled={payForm.formState.isSubmitting}>{payForm.formState.isSubmitting ? <Spinner /> : 'Record payment'}</Button>
        </form>
      </Modal>
    </>
  );
}