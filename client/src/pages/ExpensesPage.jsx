import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import toast from 'react-hot-toast';
import { format, parseISO } from 'date-fns';
import { Plus, Trash2 } from 'lucide-react';
import { api, apiErrorMessage } from '../lib/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, Button, Card, Input, Label, Modal, PageHeader, Select, Spinner } from '../components/ui.jsx';

const CATEGORIES = ['rent', 'electricity', 'water', 'internet', 'supplies', 'maintenance', 'marketing', 'salary_misc', 'other'];

export default function ExpensesPage() {
  const { user } = useAuth();
  const canSeePayroll = (user?.permissions ?? []).includes('payroll.manage');
  const [tab, setTab] = useState('expenses');
  const [data, setData] = useState(null);
  const [salary, setSalary] = useState(null);
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const form = useForm({ defaultValues: { category: 'rent', amount: '', expenseDate: new Date().toISOString().slice(0, 10), vendor: '', notes: '', referenceCode: '' } });

  const load = useCallback(async () => {
    try {
      const reqs = [api.get('/expenses', { params: { page, limit: 20 } })];
      if (canSeePayroll) reqs.push(api.get('/payroll/salary-payments', { params: { page: 1, limit: 20 } }));
      const [expRes, salRes] = await Promise.all(reqs);
      setData(expRes.data);
      if (salRes) setSalary(salRes.data);
    } catch (err) { toast.error(apiErrorMessage(err)); }
  }, [page, canSeePayroll]);

  useEffect(() => { load(); }, [load]);

  const onCreate = async (values) => {
    try {
      await api.post('/expenses', { ...values, amount: Number(values.amount), vendor: values.vendor || undefined, notes: values.notes || undefined, referenceCode: values.referenceCode || undefined });
      toast.success('Expense recorded'); setOpen(false); form.reset({ category: 'rent', amount: '', expenseDate: new Date().toISOString().slice(0, 10), vendor: '', notes: '', referenceCode: '' }); load();
    } catch (err) { toast.error(apiErrorMessage(err)); }
  };

  const remove = async (e) => {
    if (!window.confirm(`Delete ${e.category} expense Rs. ${Number(e.amount).toLocaleString()}?`)) return;
    try { await api.delete(`/expenses/${e.expense_id}`); toast.success('Expense deleted'); load(); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  };

  const tp = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;
  const totalOut = Number(data?.totalAmount ?? 0) + (canSeePayroll ? Number(salary?.totalAmount ?? 0) : 0);

  return (
    <>
      <PageHeader
        title="Expenses"
        subtitle={data ? `${data.total} expense records${canSeePayroll && salary ? ` · Salary Rs. ${Number(salary.totalAmount).toLocaleString()}` : ''} · Total out Rs. ${totalOut.toLocaleString()}` : undefined}
        actions={<div className="flex gap-2">{canSeePayroll && <><Button variant={tab === 'expenses' ? 'primary' : 'secondary'} onClick={() => setTab('expenses')}>Expenses</Button><Button variant={tab === 'salary' ? 'primary' : 'secondary'} onClick={() => setTab('salary')}>Salary payments</Button></>}<Button onClick={() => setOpen(true)}><Plus size={16} /> Add expense</Button></div>}
      />

      {tab === 'expenses' && (
        <>
          <Card className="p-0">
            {!data ? <div className="flex justify-center py-16"><Spinner /></div> : (
              <table className="w-full text-sm">
                <thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800">
                  <th className="px-5 py-3">Date</th><th className="px-5 py-3">Category</th><th className="px-5 py-3">Vendor</th><th className="px-5 py-3">Amount</th><th className="px-5 py-3">Notes</th><th className="px-5 py-3" />
                </tr></thead>
                <tbody>
                  {data.expenses.length === 0 && <tr><td colSpan={6} className="px-5 py-10 text-center text-slate-400">No expenses recorded</td></tr>}
                  {data.expenses.map((e) => (
                    <tr key={e.expense_id} className="table-row-hover">
                      <td className="px-5 py-3 dark:text-slate-400">{format(parseISO(e.expense_date), 'dd MMM yyyy')}</td>
                      <td className="px-5 py-3 capitalize font-medium dark:text-white">{e.category.replace('_', ' ')}</td>
                      <td className="px-5 py-3 dark:text-slate-400">{e.vendor ?? '—'}</td>
                      <td className="px-5 py-3 font-semibold dark:text-white">Rs. {Number(e.amount).toLocaleString()}</td>
                      <td className="px-5 py-3 text-slate-500 dark:text-slate-400">{e.notes ?? '—'}</td>
                      <td className="px-5 py-3 text-right"><Button variant="danger" className="!px-2 !py-1.5" onClick={() => remove(e)}><Trash2 size={14} /></Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          {tp > 1 && <div className="mt-4 flex items-center justify-end gap-2 text-sm"><Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-slate-500 dark:text-slate-400">Page {page} of {tp}</span><Button variant="secondary" disabled={page >= tp} onClick={() => setPage(page + 1)}>Next</Button></div>}
        </>
      )}

      {tab === 'salary' && canSeePayroll && (
        <Card className="p-0">
          {!salary ? <div className="flex justify-center py-16"><Spinner /></div> : (
            <table className="w-full text-sm">
              <thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800">
                <th className="px-5 py-3">Date</th><th className="px-5 py-3">Staff</th><th className="px-5 py-3">Amount</th><th className="px-5 py-3">Method</th><th className="px-5 py-3">Status</th>
              </tr></thead>
              <tbody>
                {salary.payments.length === 0 && <tr><td colSpan={5} className="px-5 py-10 text-center text-slate-400">No salary payments recorded</td></tr>}
                {salary.payments.map((p) => (
                  <tr key={p.salary_payment_id} className="table-row-hover">
                    <td className="px-5 py-3 dark:text-slate-400">{format(parseISO(p.payment_date), 'dd MMM yyyy')}</td>
                    <td className="px-5 py-3 font-medium dark:text-white">{p.user_name} {!p.user_active && <Badge color="red">inactive</Badge>}</td>
                    <td className="px-5 py-3 font-semibold dark:text-white">Rs. {Number(p.amount).toLocaleString()}</td>
                    <td className="px-5 py-3 capitalize dark:text-slate-400">{String(p.method || '').replace('_', ' ')}</td>
                    <td className="px-5 py-3"><Badge color="amber">paid</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Add expense">
        <form onSubmit={form.handleSubmit(onCreate)} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Category *</Label><Select {...form.register('category')}>{CATEGORIES.map((c) => <option key={c} value={c}>{c.replace('_', ' ')}</option>)}</Select></div>
            <div><Label>Amount (NPR) *</Label><Input type="number" min="1" step="0.01" {...form.register('amount')} required /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Date *</Label><Input type="date" {...form.register('expenseDate')} required /></div>
            <div><Label>Vendor</Label><Input {...form.register('vendor')} /></div>
          </div>
          <div><Label>Reference</Label><Input {...form.register('referenceCode')} /></div>
          <div><Label>Notes</Label><Input {...form.register('notes')} /></div>
          <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>{form.formState.isSubmitting ? <Spinner /> : 'Save expense'}</Button>
        </form>
      </Modal>
    </>
  );
}