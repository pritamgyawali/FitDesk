import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { format, parseISO } from 'date-fns';
import { api, apiErrorMessage } from '../lib/api.js';
import { Badge, Button, Card, PageHeader, Spinner } from '../components/ui.jsx';

const TYPE_LABEL = { payment_in: 'Money in', expense: 'Expense', salary_payment: 'Payroll expense', compensation: 'Compensation' };
const TYPE_COLOR = { payment_in: 'green', expense: 'red', salary_payment: 'red', compensation: 'amber' };

export default function TransactionsPage() {
  const [data, setData] = useState(null);
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    try { const res = await api.get('/transactions', { params: { page, limit: 30 } }); setData(res.data); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  }, [page]);

  useEffect(() => { load(); }, [load]);

  const tp = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;
  const t = data?.totals;

  return (
    <>
      <PageHeader title="Transactions" subtitle="Money in vs money out" />
      {t && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Card><p className="text-xs uppercase tracking-wide text-slate-400">Total received</p><p className="mt-1 text-2xl font-semibold text-green-600 dark:text-green-400">Rs. {Number(t.totalReceived).toLocaleString()}</p></Card>
          <Card><p className="text-xs uppercase tracking-wide text-slate-400">Total spent</p><p className="mt-1 text-2xl font-semibold text-red-600 dark:text-red-400">Rs. {Number(t.totalSpent).toLocaleString()}</p><p className="mt-1 text-xs text-slate-400">Expenses Rs. {Number(t.totalExpenses).toLocaleString()} · Salary Rs. {Number(t.totalSalary).toLocaleString()} · Compensation Rs. {Number(t.totalCompensation ?? 0).toLocaleString()}</p></Card>
          <Card><p className="text-xs uppercase tracking-wide text-slate-400">Net</p><p className={`mt-1 text-2xl font-semibold ${t.net >= 0 ? 'text-indigo-600 dark:text-indigo-400' : 'text-red-600 dark:text-red-400'}`}>Rs. {Number(t.net).toLocaleString()}</p></Card>
          <Card><p className="text-xs uppercase tracking-wide text-slate-400">Records</p><p className="mt-1 text-2xl font-semibold dark:text-white">{data.total}</p></Card>
        </div>
      )}

      <Card className="p-0">
        {!data ? <div className="flex justify-center py-16"><Spinner /></div> : (
          <table className="w-full text-sm">
            <thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800">
              <th className="px-5 py-3">Date</th><th className="px-5 py-3">Type</th><th className="px-5 py-3">Description</th><th className="px-5 py-3">Method</th><th className="px-5 py-3 text-right">In</th><th className="px-5 py-3 text-right">Out</th>
            </tr></thead>
            <tbody>
              {data.transactions.length === 0 && <tr><td colSpan={6} className="px-5 py-10 text-center text-slate-400">No transactions yet</td></tr>}
              {data.transactions.map((tx) => (
                <tr key={`${tx.type}-${tx.ref_id}-${tx.date}`} className="table-row-hover">
                  <td className="px-5 py-3 dark:text-slate-400">{format(parseISO(tx.date), 'dd MMM yyyy')}</td>
                  <td className="px-5 py-3"><Badge color={TYPE_COLOR[tx.type] ?? 'slate'}>{TYPE_LABEL[tx.type] ?? tx.type}</Badge></td>
                  <td className="px-5 py-3 dark:text-white">{tx.description}</td>
                  <td className="px-5 py-3 capitalize dark:text-slate-400">{String(tx.method || '').replace('_', ' ')}</td>
                  <td className="px-5 py-3 text-right font-medium text-green-600 dark:text-green-400">{Number(tx.amount_in) > 0 ? `Rs. ${Number(tx.amount_in).toLocaleString()}` : '—'}</td>
                  <td className="px-5 py-3 text-right font-medium text-red-600 dark:text-red-400">{Number(tx.amount_out) > 0 ? `Rs. ${Number(tx.amount_out).toLocaleString()}` : '—'}</td>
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