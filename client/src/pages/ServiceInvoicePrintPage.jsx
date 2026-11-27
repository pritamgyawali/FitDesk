import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { adminApi } from '../lib/adminApi.js';
import { api } from '../lib/api.js';
import { Button, Card, Spinner } from '../components/ui.jsx';

export default function ServiceInvoicePrintPage() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Try platform admin endpoint first, then service-status endpoint
        let res;
        try { res = await adminApi.get(`/admin/billing/invoices/${id}`); }
        catch { res = await api.get(`/service-status/invoices/${id}`); }
        if (!cancelled) setData(res.data);
      } catch (err) { if (!cancelled) setError(err?.response?.data?.error || 'Failed to load invoice'); }
    })();
    return () => { cancelled = true; };
  }, [id]);
  if (error) return <div className="p-8 text-red-600">{error}</div>;
  if (!data) return <div className="flex justify-center p-16"><Spinner /></div>;
  const { invoice, payments, balance } = data;
  const items = Array.isArray(invoice.line_items) ? invoice.line_items : [];
  return (
    <div className="mx-auto max-w-3xl p-6 print:p-0">
      <style>{`@media print { .no-print { display:none !important; } body { background:white; } }`}</style>
      <div className="no-print mb-4 flex gap-2"><Button onClick={() => window.print()}>Print / Save PDF</Button></div>
      <Card className="print:shadow-none print:border-black">
        <div className="mb-4 flex justify-between">
          <div>
            <h1 className="text-xl font-bold">Service Invoice</h1>
            <p className="text-sm text-slate-500">Invoice #{invoice.invoice_id} · {invoice.status}</p>
            <p className="text-sm text-slate-500">Account: {invoice.franchise_name || invoice.gym_name}</p>
          </div>
          <div className="text-right text-sm">
            <div className="font-semibold">Platform Operator (EDIT ME)</div>
            <div>Operator Name</div>
            <div>Address, City</div>
            <div>PAN/VAT: EDIT ME</div>
          </div>
        </div>
        <div className="mb-4 grid grid-cols-2 gap-2 text-sm">
          <div>Period: {String(invoice.period_start).slice(0,10)} to {String(invoice.period_end).slice(0,10)}</div>
          <div>Issue date: {String(invoice.issue_date).slice(0,10)}</div>
          <div>Due date: {String(invoice.due_date).slice(0,10)}</div>
          <div>Status: {invoice.status}</div>
        </div>
        <table className="mb-4 w-full text-sm"><thead><tr className="border-b"><th className="py-2 text-left">Item</th><th className="py-2 text-right">Qty</th><th className="py-2 text-right">Amount (NPR)</th></tr></thead>
          <tbody>{items.map((li, i) => <tr key={i} className="border-b border-slate-100"><td className="py-1">{li.label}</td><td className="py-1 text-right">{li.quantity ?? ''}</td><td className="py-1 text-right">{li.amount}</td></tr>)}</tbody>
        </table>
        <div className="ml-auto w-64 text-sm">
          <div className="flex justify-between"><span>Subtotal</span><span>{invoice.subtotal}</span></div>
          <div className="flex justify-between"><span>Discount</span><span>{invoice.discount}</span></div>
          <div className="flex justify-between"><span>Tax</span><span>{invoice.tax}</span></div>
          <div className="flex justify-between font-semibold"><span>Total</span><span>NPR {invoice.total}</span></div>
          <div className="flex justify-between"><span>Payments received</span><span>NPR {payments.reduce((s,p)=>s+Number(p.amount),0).toFixed(2)}</span></div>
          <div className="flex justify-between font-semibold"><span>Balance</span><span>NPR {Number(balance).toFixed(2)}</span></div>
        </div>
        <div className="mt-6">
          <h2 className="text-sm font-semibold">Payments</h2>
          {payments.length === 0 ? <p className="text-xs text-slate-400">No completed payments</p> : payments.map((p) => <div key={p.payment_id} className="text-xs text-slate-600">#{p.payment_id} {String(p.paid_on).slice(0,10)} {p.method} NPR {p.amount} {p.reference_code ? `(${p.reference_code})` : ''}</div>)}
        </div>
      </Card>
    </div>
  );
}