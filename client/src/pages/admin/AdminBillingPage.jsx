import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { adminApi } from '../../lib/adminApi.js';
import { apiErrorMessage } from '../../lib/api.js';
import { Badge, Button, Card, Input, Label, Modal, PageHeader, Select, Spinner } from '../../components/ui.jsx';

function fmtBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

function StepUpModal({ open, onClose, onOk }) {
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [loading, setLoading] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setLoading(true);
    try { await adminApi.post('/admin/auth/step-up', { password: password || undefined, totp: totp || undefined }); setPassword(''); setTotp(''); onOk(); }
    catch (err) { toast.error(apiErrorMessage(err)); } finally { setLoading(false); }
  };
  return <Modal open={open} onClose={onClose} title="Step-up authentication"><form onSubmit={submit} className="space-y-3"><div><Label>Password or TOTP</Label><Input type="password" value={password} onChange={(e)=>setPassword(e.target.value)} placeholder="Password" /></div><Input value={totp} onChange={(e)=>setTotp(e.target.value)} placeholder="TOTP code" /><Button type="submit" disabled={loading}>{loading?<Spinner/>:'Confirm'}</Button></form></Modal>;
}

const stateColor = { active: 'green', due_soon: 'amber', overdue: 'red', critical: 'red' };

export default function AdminBillingPage() {
  const [tab, setTab] = useState('accounts');
  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [stepUp, setStepUp] = useState(null);
  const [pricing, setPricing] = useState([]);
  const [quote, setQuote] = useState(null);
  const [qForm, setQForm] = useState({ outlets:'', devices:'', gb:'', period:'monthly', discountPercent:'0', customFee:'' });
  const [snoozeModal, setSnoozeModal] = useState(false);
  const [snoozeForm, setSnoozeForm] = useState({ until: '', reason: '' });
  const [upcoming, setUpcoming] = useState({ open: false, items: [], loading: false });
  const [subEdit, setSubEdit] = useState(null);
  const [newPricing, setNewPricing] = useState(null);

  const loadAccounts = async () => {
    setLoading(true);
    try {
      const res = await adminApi.get('/admin/billing/accounts', { params: { filter: filter || undefined, search: search || undefined } });
      setAccounts(res.data.accounts || []);
    } catch (err) { toast.error(apiErrorMessage(err)); }
    finally { setLoading(false); }
  };
  const loadPricing = async () => {
    try { const res = await adminApi.get('/admin/billing/pricing'); setPricing(res.data.configs || []); } catch (err) { toast.error(apiErrorMessage(err)); }
  };
  useEffect(() => { loadAccounts(); }, [filter]);
  useEffect(() => { if (tab === 'pricing') loadPricing(); }, [tab]);

  const openDetail = async (accountId) => {
    setDetailLoading(true);
    try {
      const res = await adminApi.get(`/admin/billing/accounts/${accountId}`);
      setDetail(res.data);
      setQuote(null);
      const m = res.data.metrics || {};
      setQForm({ outlets: String(m.outlets ?? 1), devices: String(m.devices ?? 0), gb: ((m.dataBytes ?? 0) / 1024 ** 3).toFixed(2), period: res.data.account?.billing_period || 'monthly', discountPercent: String(res.data.account?.discount_percent ?? 0), customFee: '' });
    } catch (err) { toast.error(apiErrorMessage(err)); }
    finally { setDetailLoading(false); }
  };

  const withStepUp = (fn) => setStepUp(() => fn);
  const runStepUp = async () => { const fn = stepUp; setStepUp(null); if (fn) await fn(); };

  const getQuote = async () => {
    if (!detail) return;
    try {
      const params = { outlets: qForm.outlets, devices: qForm.devices, dataBytes: Math.round(Number(qForm.gb || 0) * 1024 ** 3), period: qForm.period, discountPercent: qForm.discountPercent };
      if (qForm.customFee !== '') params.customFee = qForm.customFee;
      const res = await adminApi.get(`/admin/billing/accounts/${detail.account.account_id}/quote`, { params });
      setQuote(res.data);
    } catch (err) { toast.error(apiErrorMessage(err)); }
  };

  const createInvoice = async () => {
    if (!detail) return;
    try {
      const body = { period: qForm.period, overrides: { outlets: Number(qForm.outlets), devices: Number(qForm.devices), dataBytes: Math.round(Number(qForm.gb || 0) * 1024 ** 3), discountPercent: Number(qForm.discountPercent) } };
      if (qForm.customFee !== '') body.overrides.customFee = Number(qForm.customFee);
      await adminApi.post(`/admin/billing/accounts/${detail.account.account_id}/invoices/from-quote`, body);
      toast.success('Draft invoice created');
      openDetail(detail.account.account_id); loadAccounts();
    } catch (err) { toast.error(apiErrorMessage(err)); }
  };

  const issueInvoice = async (id) => { try { await adminApi.post(`/admin/billing/invoices/${id}/issue`); toast.success('Invoice issued'); openDetail(detail.account.account_id); } catch (err) { toast.error(apiErrorMessage(err)); } };

  const recordPayment = (invoice) => withStepUp(async () => {
    const amount = window.prompt('Amount (NPR)', invoice ? String(invoice.total) : '');
    if (!amount) return;
    const method = window.prompt('Method: cash, bank_transfer, cheque, esewa, khalti, other', 'cash');
    if (!method) return;
    try {
      await adminApi.post('/admin/billing/payments', { accountId: detail.account.account_id, invoiceId: invoice?.invoice_id, amount: Number(amount), method });
      toast.success('Payment recorded'); openDetail(detail.account.account_id); loadAccounts();
    } catch (err) { toast.error(apiErrorMessage(err)); }
  });

  const voidPayment = (p) => withStepUp(async () => {
    const reason = window.prompt('Void reason');
    if (!reason) return;
    try { await adminApi.post(`/admin/billing/payments/${p.payment_id}/void`, { reason }); toast.success('Payment voided'); openDetail(detail.account.account_id); loadAccounts(); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  });

  const openSnooze = () => {
    const maxDays = Number(detail?.config?.max_snooze_days ?? 30);
    const d = new Date(); d.setDate(d.getDate() + Math.min(7, maxDays));
    const until = d.toISOString().slice(0,10);
    setSnoozeForm({ until, reason: '' });
    setSnoozeModal(true);
  };

  const submitSnooze = () => {
    const { until, reason } = snoozeForm;
    if (!until || !reason.trim()) return toast.error('End date and reason are required');
    const maxDays = Number(detail?.config?.max_snooze_days ?? 30);
    const today = new Date().toISOString().slice(0,10);
    const maxUntil = new Date(); maxUntil.setDate(maxUntil.getDate() + maxDays);
    const maxStr = maxUntil.toISOString().slice(0,10);
    if (until < today) return toast.error('End date must be today or later');
    if (until > maxStr) return toast.error(`End date cannot exceed ${maxStr} (max ${maxDays} days)`);
    setSnoozeModal(false);
    withStepUp(async () => {
      try { await adminApi.post(`/admin/billing/accounts/${detail.account.account_id}/snooze`, { until, reason: reason.trim() }); toast.success('Snoozed'); openDetail(detail.account.account_id); loadAccounts(); }
      catch (err) { toast.error(apiErrorMessage(err)); }
    });
  };

  const clearSnooze = () => withStepUp(async () => {
    try { await adminApi.post(`/admin/billing/accounts/${detail.account.account_id}/clear-snooze`); toast.success('Snooze cleared'); openDetail(detail.account.account_id); loadAccounts(); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  });

  const previewUpcoming = async () => {
    setUpcoming({ open: true, items: [], loading: true });
    try { const res = await adminApi.post('/admin/billing/invoices/generate-upcoming', { days: 14, dryRun: true }); setUpcoming({ open: true, items: res.data.invoices || [], loading: false }); }
    catch (err) { toast.error(apiErrorMessage(err)); setUpcoming({ open: false, items: [], loading: false }); }
  };
  const confirmUpcoming = async () => {
    try { const res = await adminApi.post('/admin/billing/invoices/generate-upcoming', { days: 14, dryRun: false }); toast.success(`Created ${res.data.invoices?.length ?? 0} draft invoice(s)`); setUpcoming({ open:false, items:[], loading:false }); loadAccounts(); if (detail) openDetail(detail.account.account_id); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  };

  return (
    <>
      <PageHeader title="Service Billing" subtitle="Platform service fees (separate from member payments)" />
      <StepUpModal open={!!stepUp} onClose={() => setStepUp(null)} onOk={runStepUp} />
      <Modal open={!!subEdit} onClose={() => setSubEdit(null)} title="Edit subscription">
        {subEdit && <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div><Label>Billing period</Label><Select value={subEdit.billingPeriod} onChange={(e)=>setSubEdit({...subEdit,billingPeriod:e.target.value})}><option value="monthly">monthly</option><option value="quarterly">quarterly</option><option value="yearly">yearly</option></Select></div>
            <div><Label>Grace days</Label><Input value={subEdit.graceDays} onChange={(e)=>setSubEdit({...subEdit,graceDays:e.target.value})} /></div>
            <div><Label>Discount %</Label><Input value={subEdit.discountPercent} onChange={(e)=>setSubEdit({...subEdit,discountPercent:e.target.value})} /></div>
            <div><Label>Custom fee (NPR, blank=none)</Label><Input value={subEdit.customFee} onChange={(e)=>setSubEdit({...subEdit,customFee:e.target.value})} /></div>
          </div>
          <div><Label>Custom fee reason (required if custom fee set)</Label><Input value={subEdit.customFeeReason} onChange={(e)=>setSubEdit({...subEdit,customFeeReason:e.target.value})} /></div>
          <div className="text-xs text-slate-500">Before: period {detail.account.billing_period}, grace {detail.account.grace_days}, discount {detail.account.discount_percent}%, custom fee {detail.account.custom_fee ?? 'none'}</div>
          <div className="flex gap-2"><Button onClick={() => { const body = { billingPeriod: subEdit.billingPeriod, graceDays: Number(subEdit.graceDays), discountPercent: Number(subEdit.discountPercent), customFee: subEdit.customFee === '' ? null : Number(subEdit.customFee), customFeeReason: subEdit.customFeeReason || null }; if (body.customFee !== null && !body.customFeeReason) return toast.error('Custom fee reason required'); setSubEdit(null); withStepUp(async () => { try { await adminApi.post(`/admin/billing/accounts/${detail.account.account_id}/subscription`, body); toast.success('Subscription updated'); openDetail(detail.account.account_id); loadAccounts(); } catch (err) { toast.error(apiErrorMessage(err)); } }); }}>Save (step-up)</Button><Button variant="secondary" onClick={()=>setSubEdit(null)}>Cancel</Button></div>
        </div>}
      </Modal>
      <Modal open={upcoming.open} onClose={() => setUpcoming({ open:false, items:[], loading:false })} title="Generate upcoming invoices">
        {upcoming.loading ? <Spinner/> : (
          <div className="space-y-3">
            <p className="text-sm text-slate-500 dark:text-slate-400">Preview of draft invoices to create (next 14 days, duplicates skipped).</p>
            {upcoming.items.length === 0 ? <p className="text-sm text-slate-500">No upcoming invoices to create.</p> : upcoming.items.map((i, idx) => <div key={idx} className="rounded border border-slate-200 p-2 text-sm dark:border-slate-800"><div className="dark:text-white">{i.account_name || i.account_id}</div><div className="text-xs text-slate-500">{String(i.period_start).slice(0,10)} → {String(i.period_end).slice(0,10)} · NPR {i.total}</div></div>)}
            <div className="flex gap-2"><Button onClick={confirmUpcoming} disabled={upcoming.items.length===0}>Confirm create drafts</Button><Button variant="secondary" onClick={() => setUpcoming({ open:false, items:[], loading:false })}>Cancel</Button></div>
          </div>
        )}
      </Modal>
      <Modal open={snoozeModal} onClose={() => setSnoozeModal(false)} title="Snooze billing flag">
        <div className="space-y-3">
          <p className="text-sm text-slate-500 dark:text-slate-400">Temporarily hide the due banner for gym users/franchise admins. The real due state and paid-until do not change. Platform admins still see the real state.</p>
          {detail?.account?.snoozed && <div className="rounded bg-amber-50 p-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">Current snooze until {String(detail.account.flag_snoozed_until).slice(0,10)}{detail.account.flag_snooze_reason ? ` — ${detail.account.flag_snooze_reason}` : ''}</div>}
          <div><Label>End date (max {detail?.config?.max_snooze_days ?? 30} days from today)</Label><Input type="date" value={snoozeForm.until} onChange={(e)=>setSnoozeForm({...snoozeForm, until: e.target.value})} /></div>
          <div><Label>Reason (required)</Label><Input value={snoozeForm.reason} onChange={(e)=>setSnoozeForm({...snoozeForm, reason: e.target.value})} placeholder="Why is this snoozed?" /></div>
          <div className="flex gap-2"><Button onClick={submitSnooze}>Apply snooze (step-up required)</Button><Button variant="secondary" onClick={() => setSnoozeModal(false)}>Cancel</Button></div>
        </div>
      </Modal>
      <div className="mb-4 flex flex-wrap gap-2">
        <Button variant={tab==='accounts'?'primary':'secondary'} onClick={()=>setTab('accounts')}>Accounts</Button>
        <Button variant={tab==='pricing'?'primary':'secondary'} onClick={()=>setTab('pricing')}>Pricing</Button>
      </div>

      {tab === 'pricing' ? (
        <div className="space-y-4">
          <Card>
            <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold dark:text-white">Pricing configs (versioned)</h2><Button variant="secondary" onClick={() => setNewPricing(newPricing ? null : { baseFeePerOutlet:'999', includedDevicesPerOutlet:'1', perExtraDeviceFee:'111', includedGb:'1', perExtraGbFee:'11', perExtraOutletFee:'555', monthly:'0', quarterly:'5', yearly:'10', taxPercent:'13', minFee:'999', roundingStep:'1', notes:'' })}>{newPricing ? 'Cancel' : 'New version'}</Button></div>
            {newPricing && <form className="grid gap-2 md:grid-cols-3" onSubmit={(e)=>{ e.preventDefault(); const body = { baseFeePerOutlet:Number(newPricing.baseFeePerOutlet), includedDevicesPerOutlet:Number(newPricing.includedDevicesPerOutlet), perExtraDeviceFee:Number(newPricing.perExtraDeviceFee), includedGb:Number(newPricing.includedGb), perExtraGbFee:Number(newPricing.perExtraGbFee), perExtraOutletFee:Number(newPricing.perExtraOutletFee), periodDiscounts:{monthly:Number(newPricing.monthly),quarterly:Number(newPricing.quarterly),yearly:Number(newPricing.yearly)}, taxPercent:Number(newPricing.taxPercent), minFee:Number(newPricing.minFee), roundingStep:Number(newPricing.roundingStep), notes:newPricing.notes }; if (Object.values(body).some((v)=>typeof v==='number' && v<0)) return toast.error('No negative values'); setNewPricing(null); withStepUp(async()=>{ try { await adminApi.post('/admin/billing/pricing', body); toast.success('Pricing config created'); loadPricing(); } catch(err){ toast.error(apiErrorMessage(err)); } }); }}>
              {[['baseFeePerOutlet','Base/outlet'],['includedDevicesPerOutlet','Included devices/outlet'],['perExtraDeviceFee','Extra device fee'],['includedGb','Included GB'],['perExtraGbFee','Extra GB fee'],['perExtraOutletFee','Extra outlet fee'],['monthly','Monthly discount %'],['quarterly','Quarterly discount %'],['yearly','Yearly discount %'],['taxPercent','Tax %'],['minFee','Min fee'],['roundingStep','Rounding step']].map(([k,l])=><div key={k}><Label>{l}</Label><Input value={newPricing[k]} onChange={(e)=>setNewPricing({...newPricing,[k]:e.target.value})} /></div>)}
              <div className="md:col-span-3"><Label>Notes</Label><Input value={newPricing.notes} onChange={(e)=>setNewPricing({...newPricing,notes:e.target.value})} /></div>
              <div className="md:col-span-3 text-xs text-slate-500">Creates a new version. Old invoices remain reproducible. Step-up required.</div>
              <div className="md:col-span-3"><Button type="submit">Create pricing version</Button></div>
            </form>}
          </Card>
          <Card className="overflow-x-auto p-0">
            <table className="w-full text-sm"><thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800"><th className="px-4 py-3">ID</th><th className="px-4 py-3">Effective</th><th className="px-4 py-3">Base/outlet</th><th className="px-4 py-3">Tax</th><th className="px-4 py-3">Notes</th></tr></thead>
            <tbody>{pricing.map((p) => <tr key={p.config_id} className="table-row-hover"><td className="px-4 py-3">{p.config_id}</td><td className="px-4 py-3">{String(p.effective_from).slice(0,10)}</td><td className="px-4 py-3">{p.base_fee_per_outlet}</td><td className="px-4 py-3">{p.tax_percent}%</td><td className="px-4 py-3 text-slate-500">{p.notes}</td></tr>)}</tbody></table>
          </Card>
        </div>
      ) : (
        <div className="space-y-4">
          <Card className="flex flex-wrap gap-2">
            <Input placeholder="Search name" value={search} onChange={(e)=>setSearch(e.target.value)} />
            <Button variant="secondary" onClick={loadAccounts}>Search</Button>
            <Select value={filter} onChange={(e)=>setFilter(e.target.value)}><option value="">All</option><option value="overdue">Overdue</option><option value="due_soon">Due soon</option><option value="snoozed">Snoozed</option><option value="franchise">Franchise</option><option value="independent">Independent</option></Select>
            <Button variant="secondary" onClick={previewUpcoming}>Generate upcoming invoices</Button>
            <div className="w-full text-xs text-slate-500">Auto-suspend (`service_config.auto_suspend_after_days`) is reserved and not active; overdue accounts are flagged only.</div>
          </Card>
          <div className="grid gap-4 xl:grid-cols-[1.2fr_1fr]">
            <Card className="overflow-x-auto p-0">
              {loading ? <div className="flex justify-center py-16"><Spinner/></div> : (
                <table className="w-full text-sm"><thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800"><th className="px-4 py-3">Account</th><th className="px-4 py-3">Paid until</th><th className="px-4 py-3">State</th><th className="px-4 py-3">Usage</th></tr></thead>
                <tbody>{accounts.map((a) => (
                  <tr key={a.account_id} className="table-row-hover cursor-pointer" onClick={() => openDetail(a.account_id)}>
                    <td className="px-4 py-3 dark:text-white"><div>{a.name}</div><div className="text-xs text-slate-400">{a.accountType}</div></td>
                    <td className="px-4 py-3 dark:text-slate-300">{String(a.paid_until || '').slice(0,10)}</td>
                    <td className="px-4 py-3"><Badge color={stateColor[a.state] || 'slate'}>{a.state}</Badge>{a.snoozed && <Badge color="amber">Active snooze</Badge>}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{a.outlets} outlets, {a.devices} devices</td>
                  </tr>
                ))}</tbody></table>
              )}
            </Card>

            <Card>
              {!detail ? <p className="text-sm text-slate-500">Select an account for details.</p> : detailLoading ? <Spinner/> : (
                <div className="space-y-3 text-sm">
                  <div className="flex items-center justify-between"><h2 className="font-semibold dark:text-white">{detail.account.franchise_name || detail.account.gym_name}</h2><Badge color={stateColor[detail.account.state] || 'slate'}>{detail.account.state}</Badge></div>
                  <div className="text-slate-500 dark:text-slate-400">Paid until {String(detail.account.paid_until).slice(0,10)} ({detail.account.daysLeft} days left)</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">{detail.account.snoozed ? `Active snooze until ${String(detail.account.flag_snoozed_until).slice(0,10)}${detail.account.flag_snooze_reason ? ` — ${detail.account.flag_snooze_reason}` : ''}` : 'No active snooze'}</div>
                  <div className="flex flex-wrap gap-2"><Button variant="secondary" className="!px-2 !py-1 text-xs" onClick={openSnooze}>Snooze</Button><Button variant="secondary" className="!px-2 !py-1 text-xs" onClick={clearSnooze} disabled={!detail.account.snoozed}>End snooze now</Button><Button variant="secondary" className="!px-2 !py-1 text-xs" onClick={() => setSubEdit({ billingPeriod: detail.account.billing_period, graceDays: String(detail.account.grace_days ?? 7), discountPercent: String(detail.account.discount_percent ?? 0), customFee: detail.account.custom_fee ?? '', customFeeReason: detail.account.custom_fee_reason ?? '' })}>Edit subscription</Button><Button variant="secondary" className="!px-2 !py-1 text-xs" onClick={() => recordPayment(null)}>Record payment</Button></div>

                  <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
                    <h3 className="mb-2 font-medium dark:text-white">Quote calculator</h3>
                    <div className="grid grid-cols-2 gap-2">
                      <div><Label>Outlets</Label><Input value={qForm.outlets} onChange={(e)=>setQForm({...qForm,outlets:e.target.value})} /></div>
                      <div><Label>Devices</Label><Input value={qForm.devices} onChange={(e)=>setQForm({...qForm,devices:e.target.value})} /></div>
                      <div><Label>GB (estimated)</Label><Input value={qForm.gb} onChange={(e)=>setQForm({...qForm,gb:e.target.value})} /></div>
                      <div><Label>Period</Label><Select value={qForm.period} onChange={(e)=>setQForm({...qForm,period:e.target.value})}><option value="monthly">monthly</option><option value="quarterly">quarterly</option><option value="yearly">yearly</option></Select></div>
                      <div><Label>Discount %</Label><Input value={qForm.discountPercent} onChange={(e)=>setQForm({...qForm,discountPercent:e.target.value})} /></div>
                      <div><Label>Custom fee</Label><Input value={qForm.customFee} onChange={(e)=>setQForm({...qForm,customFee:e.target.value})} placeholder="optional" /></div>
                    </div>
                    <div className="mt-2 flex gap-2"><Button variant="secondary" className="!px-2 !py-1 text-xs" onClick={getQuote}>Calculate</Button><Button className="!px-2 !py-1 text-xs" onClick={createInvoice}>Create invoice from quote</Button></div>
                    {quote && <div className="mt-2 rounded bg-slate-50 p-2 text-xs dark:bg-slate-900"><div>Total: NPR {quote.fee.total}</div><div>Subtotal: {quote.fee.subtotalBeforeDiscounts} · Tax: {quote.fee.taxAmount} · Discount: {quote.fee.periodDiscountAmount + quote.fee.manualDiscountAmount}</div></div>}
                  </div>

                  <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
                    <h3 className="mb-2 font-medium dark:text-white">Invoices</h3>
                    {detail.invoices.map((inv) => (
                      <div key={inv.invoice_id} className="mb-2 flex items-center justify-between rounded border border-slate-200 p-2 dark:border-slate-800">
                        <div><div>#{inv.invoice_id} · NPR {inv.total} · {inv.status}</div><div className="text-xs text-slate-400">{String(inv.period_start).slice(0,10)} → {String(inv.period_end).slice(0,10)}</div></div>
                        <div className="flex gap-1"><Link to={`/admin/billing/invoices/${inv.invoice_id}/print`} className="rounded border border-slate-300 px-2 py-1 text-xs dark:border-slate-700 dark:text-slate-200">Print</Link>{inv.status==='draft' && <Button variant="secondary" className="!px-2 !py-1 text-xs" onClick={()=>issueInvoice(inv.invoice_id)}>Issue</Button>}{inv.status!=='paid' && inv.status!=='void' && <Button variant="secondary" className="!px-2 !py-1 text-xs" onClick={()=>recordPayment(inv)}>Pay</Button>}{inv.status!=='paid' && inv.status!=='void' && <Button variant="secondary" className="!px-2 !py-1 text-xs" disabled title="eSewa/Khalti integration coming soon">Pay with QR (coming soon)</Button>}</div>
                      </div>
                    ))}
                  </div>

                  <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
                    <h3 className="mb-2 font-medium dark:text-white">Payments</h3>
                    {detail.payments.map((p) => (
                      <div key={p.payment_id} className="mb-2 flex items-center justify-between rounded border border-slate-200 p-2 dark:border-slate-800">
                        <div><div>#{p.payment_id} · NPR {p.amount} · {p.status}</div><div className="text-xs text-slate-400">{p.method} · {String(p.paid_on).slice(0,10)}</div></div>
                        {p.status!=='void' && <Button variant="secondary" className="!px-2 !py-1 text-xs" onClick={()=>voidPayment(p)}>Void</Button>}
                      </div>
                    ))}
                  </div>

                  <div className="border-t border-slate-200 pt-3 dark:border-slate-800 text-xs text-slate-500">Data estimate: {fmtBytes(detail.metrics?.dataBytes)} ({detail.metrics?.outlets} outlets, {detail.metrics?.devices} devices, {detail.metrics?.members} members, {detail.metrics?.attendanceRows} attendance rows). Estimate uses pg_stats avg row width × row count; not exact storage.</div>
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}