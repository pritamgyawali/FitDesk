import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { adminApi } from '../../lib/adminApi.js';
import { apiErrorMessage } from '../../lib/api.js';
import { useAdminAuth } from '../../context/AdminAuthContext.jsx';
import { Badge, Button, Card, Input, Label, Modal, PageHeader, Select, Spinner } from '../../components/ui.jsx';

function StepUpModal({ open, onClose, onOk }) {
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [loading, setLoading] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setLoading(true);
    try {
      await adminApi.post('/admin/auth/step-up', { password: password || undefined, totp: totp || undefined });
      setPassword(''); setTotp(''); onOk();
    } catch (err) { toast.error(apiErrorMessage(err)); }
    finally { setLoading(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Step-up authentication">
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-slate-500 dark:text-slate-400">Enter your password or TOTP to confirm this sensitive action.</p>
        <div><Label>Password (or use TOTP)</Label><Input type="password" value={password} onChange={(e)=>setPassword(e.target.value)} /></div>
        <div><Label>TOTP</Label><Input value={totp} onChange={(e)=>setTotp(e.target.value)} inputMode="numeric" /></div>
        <div className="flex gap-2"><Button type="submit" disabled={loading}>{loading?<Spinner/>:'Confirm'}</Button><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button></div>
      </form>
    </Modal>
  );
}

function SecretModal({ secretInfo, onClose }) {
  if (!secretInfo) return null;
  return (
    <Modal open onClose={onClose} title="One-time credentials">
      <p className="mb-3 text-sm text-amber-600 dark:text-amber-400">Copy these now. They will not be shown again.</p>
      {secretInfo.tempPassword && (
        <div className="mb-3">
          <Label>Owner temp password ({secretInfo.ownerEmail})</Label>
          <code className="block break-all rounded bg-slate-100 p-2 text-xs dark:bg-slate-900 dark:text-slate-200">{secretInfo.tempPassword}</code>
        </div>
      )}
      {secretInfo.deviceSecret && (
        <div className="mb-3">
          <Label>Device secret ({secretInfo.deviceName}) - reflash device if regenerated</Label>
          <code className="block break-all rounded bg-slate-100 p-2 text-xs dark:bg-slate-900 dark:text-slate-200">{secretInfo.deviceSecret}</code>
        </div>
      )}
      <div className="flex gap-2">
        <Button variant="secondary" onClick={() => navigator.clipboard.writeText([secretInfo.tempPassword, secretInfo.deviceSecret].filter(Boolean).join('\n'))}>Copy</Button>
        <Button onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}

const emptyGymForm = {
  name: '', slug: '', franchiseMode: 'existing', franchiseId: '',
  newFranchiseName: '', newFranchiseSlug: '',
  ownerName: '', ownerEmail: '', ownerPhone: '', ownerPassword: '',
  deviceName: '',
};

export default function AdminPlatformPage() {
  const { admin } = useAdminAuth();
  const [tab, setTab] = useState('gyms');
  const [franchises, setFranchises] = useState([]);
  const [gyms, setGyms] = useState([]);
  const [admins, setAdmins] = useState([]);
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [stepUp, setStepUp] = useState(null);
  const [secretInfo, setSecretInfo] = useState(null);

  const [fName, setFName] = useState(''); const [fSlug, setFSlug] = useState('');
  const [aForm, setAForm] = useState({ name:'', email:'', adminType:'franchise', franchiseId:'', password:'' });
  const [gForm, setGForm] = useState(emptyGymForm);
  const [transfer, setTransfer] = useState({ gymId: '', franchiseMode: 'existing', franchiseId: '', newFranchiseName: '', newFranchiseSlug: '' });
  const [transferConfirm, setTransferConfirm] = useState(null);

  const load = async () => {
    if (admin?.admin_type !== 'platform') return;
    setLoading(true);
    try {
      const [f, g, a, l] = await Promise.all([
        adminApi.get('/admin/platform/franchises'),
        adminApi.get('/admin/platform/gyms'),
        adminApi.get('/admin/platform/admins'),
        adminApi.get('/admin/platform/audit-logs'),
      ]);
      setFranchises(f.data.franchises || []);
      setGyms(g.data.gyms || []);
      setAdmins(a.data.admins || []);
      setLogs(l.data.logs || []);
    } catch (err) { toast.error(apiErrorMessage(err)); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [admin?.admin_type]);

  if (admin?.admin_type !== 'platform') return <Card>Platform admin access required.</Card>;

  const withStepUp = (fn) => setStepUp(() => fn);
  const runStepUp = async () => { const fn = stepUp; setStepUp(null); if (fn) await fn(); };

  const createFranchise = async (e) => {
    e.preventDefault();
    withStepUp(async () => {
      try {
        await adminApi.post('/admin/platform/franchises', { name: fName, slug: fSlug });
        setFName(''); setFSlug(''); toast.success('Franchise created'); load();
      } catch (err) { toast.error(apiErrorMessage(err)); }
    });
  };

  const createGym = async (e) => {
    e.preventDefault();
    withStepUp(async () => {
      try {
        const payload = { name: gForm.name, slug: gForm.slug };
        if (gForm.franchiseMode === 'existing') payload.franchiseId = gForm.franchiseId ? Number(gForm.franchiseId) : null;
        if (gForm.franchiseMode === 'new') payload.newFranchise = { name: gForm.newFranchiseName, slug: gForm.newFranchiseSlug };
        if (gForm.franchiseMode === 'independent') payload.franchiseId = null;
        if (gForm.ownerEmail && gForm.ownerName) {
          payload.owner = { name: gForm.ownerName, email: gForm.ownerEmail, phone: gForm.ownerPhone || undefined, password: gForm.ownerPassword || undefined };
        }
        if (gForm.deviceName) payload.device = { name: gForm.deviceName };
        const res = await adminApi.post('/admin/platform/gyms', payload);
        const info = {};
        if (res.data.tempPassword) { info.tempPassword = res.data.tempPassword; info.ownerEmail = res.data.owner?.email; }
        if (res.data.deviceSecret) { info.deviceSecret = res.data.deviceSecret; info.deviceName = res.data.device?.name; }
        if (info.tempPassword || info.deviceSecret) setSecretInfo(info);
        toast.success(`Gym created (ID: ${res.data.gym?.gym_id})`);
        setGForm(emptyGymForm);
        load();
      } catch (err) { toast.error(apiErrorMessage(err)); }
    });
  };

  const doTransfer = async (e) => {
    e.preventDefault();
    if (!transfer.gymId) return toast.error('Select a gym');
    try {
      const [gymsRes, acctRes] = await Promise.all([adminApi.get('/admin/platform/gyms'), adminApi.get('/admin/billing/accounts')]);
      const gym = (gymsRes.data.gyms || []).find((g) => String(g.gym_id) === String(transfer.gymId));
      const accounts = acctRes.data.accounts || [];
      const oldAcct = accounts.find((a) => (gym?.franchise_id && a.franchise_id === gym.franchise_id) || (!gym?.franchise_id && a.gym_id === gym.gym_id));
      const newAcct = transfer.franchiseMode === 'existing'
        ? accounts.find((a) => a.franchise_id === Number(transfer.franchiseId))
        : transfer.franchiseMode === 'independent'
          ? accounts.find((a) => a.gym_id === Number(transfer.gymId))
          : null;
      setTransferConfirm({ gym, oldAcct, newAcct, transfer: { ...transfer } });
    } catch (err) { toast.error(apiErrorMessage(err)); }
  };

  const executeTransfer = () => {
    const t = transferConfirm?.transfer;
    if (!t) return;
    setTransferConfirm(null);
    withStepUp(async () => {
      try {
        const payload = {};
        if (t.franchiseMode === 'existing') payload.franchiseId = t.franchiseId ? Number(t.franchiseId) : null;
        if (t.franchiseMode === 'new') payload.newFranchise = { name: t.newFranchiseName, slug: t.newFranchiseSlug };
        if (t.franchiseMode === 'independent') payload.franchiseId = null;
        const res = await adminApi.post(`/admin/platform/gyms/${t.gymId}/transfer`, payload);
        const w = res.data.billingWarning;
        toast.success(w ? 'Gym transferred (billing warning logged)' : 'Gym transferred');
        if (w) window.alert(`Billing warning:\n${w.message}\nOld: ${JSON.stringify(w.oldAccount)}\nNew: ${JSON.stringify(w.newAccount)}`);
        setTransfer({ gymId:'', franchiseMode:'existing', franchiseId:'', newFranchiseName:'', newFranchiseSlug:'' }); load();
      } catch (err) { toast.error(apiErrorMessage(err)); }
    });
  };

  const toggleGym = (gym) => withStepUp(async () => {
    try {
      await adminApi.post(`/admin/platform/gyms/${gym.gym_id}/active`, { isActive: !gym.is_active });
      toast.success(gym.is_active ? 'Gym suspended' : 'Gym reactivated'); load();
    } catch (err) { toast.error(apiErrorMessage(err)); }
  });

  const createAdmin = async (e) => {
    e.preventDefault();
    withStepUp(async () => {
      try {
        const payload = { ...aForm, franchiseId: aForm.adminType === 'franchise' ? Number(aForm.franchiseId) : undefined, password: aForm.password || undefined };
        const res = await adminApi.post('/admin/platform/admins', payload);
        if (res.data.tempPassword) setSecretInfo({ tempPassword: res.data.tempPassword, ownerEmail: res.data.admin?.email });
        setAForm({ name:'', email:'', adminType:'franchise', franchiseId:'', password:'' });
        toast.success('Admin created'); load();
      } catch (err) { toast.error(apiErrorMessage(err)); }
    });
  };

  return (
    <>
      <PageHeader title="Platform" subtitle="Franchises, gyms, and platform admins" />
      <StepUpModal open={!!stepUp} onClose={() => setStepUp(null)} onOk={runStepUp} />
      <SecretModal secretInfo={secretInfo} onClose={() => setSecretInfo(null)} />
      <Modal open={!!transferConfirm} onClose={() => setTransferConfirm(null)} title="Confirm gym transfer">
        {transferConfirm && <div className="space-y-3 text-sm">
          <p className="text-amber-600 dark:text-amber-400">Transferring a gym changes its billing account. Review due states before confirming.</p>
          <div><strong>Gym:</strong> {transferConfirm.gym?.name} (#{transferConfirm.gym?.gym_id})</div>
          <div className="rounded border border-slate-200 p-2 dark:border-slate-800"><div className="font-medium">Current billing account</div><div>{transferConfirm.oldAcct ? `${transferConfirm.oldAcct.name} · paid until ${String(transferConfirm.oldAcct.paid_until||'').slice(0,10)} · ${transferConfirm.oldAcct.state}` : 'None found'}</div></div>
          <div className="rounded border border-slate-200 p-2 dark:border-slate-800"><div className="font-medium">Target billing account</div><div>{transferConfirm.newAcct ? `${transferConfirm.newAcct.name} · paid until ${String(transferConfirm.newAcct.paid_until||'').slice(0,10)} · ${transferConfirm.newAcct.state}` : transferConfirm.transfer.franchiseMode === 'new' ? 'New franchise billing account will be created' : 'Independent gym billing account will be used/created'}</div></div>
          <div className="flex gap-2"><Button onClick={executeTransfer}>Confirm transfer (step-up required)</Button><Button variant="secondary" onClick={() => setTransferConfirm(null)}>Cancel</Button></div>
        </div>}
      </Modal>

      <div className="mb-4 flex flex-wrap gap-2">
        {['gyms','franchises','admins','audit'].map((t) => (
          <Button key={t} variant={tab===t?'primary':'secondary'} onClick={()=>setTab(t)}>{t[0].toUpperCase()+t.slice(1)}</Button>
        ))}
      </div>

      {loading ? <div className="flex justify-center py-16"><Spinner/></div> : tab === 'gyms' ? (
        <div className="space-y-4">
          <Card>
            <h2 className="mb-3 text-sm font-semibold dark:text-white">Create new gym</h2>
            <form onSubmit={createGym} className="grid gap-3 md:grid-cols-2">
              <div><Label>Gym name</Label><Input value={gForm.name} onChange={(e)=>setGForm({...gForm,name:e.target.value})} required /></div>
              <div><Label>Gym slug</Label><Input value={gForm.slug} onChange={(e)=>setGForm({...gForm,slug:e.target.value})} required /></div>
              <div><Label>Franchise assignment</Label>
                <Select value={gForm.franchiseMode} onChange={(e)=>setGForm({...gForm,franchiseMode:e.target.value})}>
                  <option value="existing">Existing franchise</option>
                  <option value="new">Create new franchise</option>
                  <option value="independent">Independent (no franchise)</option>
                </Select>
              </div>
              {gForm.franchiseMode === 'existing' && (
                <div><Label>Franchise</Label><Select value={gForm.franchiseId} onChange={(e)=>setGForm({...gForm,franchiseId:e.target.value})}><option value="">Select franchise</option>{franchises.map((f)=><option key={f.franchise_id} value={f.franchise_id}>{f.name} ({f.slug})</option>)}</Select></div>
              )}
              {gForm.franchiseMode === 'new' && (<>
                <div><Label>New franchise name</Label><Input value={gForm.newFranchiseName} onChange={(e)=>setGForm({...gForm,newFranchiseName:e.target.value})} required /></div>
                <div><Label>New franchise slug</Label><Input value={gForm.newFranchiseSlug} onChange={(e)=>setGForm({...gForm,newFranchiseSlug:e.target.value})} required /></div>
              </>)}
              <div className="md:col-span-2 border-t border-slate-200 pt-3 dark:border-slate-800"><p className="text-xs font-medium text-slate-500 dark:text-slate-400">Optional first owner (temp password shown once)</p></div>
              <div><Label>Owner name</Label><Input value={gForm.ownerName} onChange={(e)=>setGForm({...gForm,ownerName:e.target.value})} /></div>
              <div><Label>Owner email</Label><Input type="email" value={gForm.ownerEmail} onChange={(e)=>setGForm({...gForm,ownerEmail:e.target.value})} /></div>
              <div><Label>Owner phone</Label><Input value={gForm.ownerPhone} onChange={(e)=>setGForm({...gForm,ownerPhone:e.target.value})} /></div>
              <div><Label>Owner password (optional)</Label><Input type="text" value={gForm.ownerPassword} onChange={(e)=>setGForm({...gForm,ownerPassword:e.target.value})} placeholder="Auto-generate if empty" /></div>
              <div className="md:col-span-2 border-t border-slate-200 pt-3 dark:border-slate-800"><p className="text-xs font-medium text-slate-500 dark:text-slate-400">Optional first device (secret shown once)</p></div>
              <div><Label>Device name</Label><Input value={gForm.deviceName} onChange={(e)=>setGForm({...gForm,deviceName:e.target.value})} /></div>
              <div className="md:col-span-2"><Button type="submit">Create gym</Button></div>
            </form>
          </Card>

          <Card>
            <h2 className="mb-3 text-sm font-semibold dark:text-white">Transfer existing gym to franchise</h2>
            <form onSubmit={doTransfer} className="grid gap-3 md:grid-cols-2">
              <div><Label>Gym</Label><Select value={transfer.gymId} onChange={(e)=>setTransfer({...transfer,gymId:e.target.value})} required><option value="">Select gym</option>{gyms.map((g)=><option key={g.gym_id} value={g.gym_id}>{g.name} ({g.slug}) #{g.gym_id}</option>)}</Select></div>
              <div><Label>Target</Label>
                <Select value={transfer.franchiseMode} onChange={(e)=>setTransfer({...transfer,franchiseMode:e.target.value})}>
                  <option value="existing">Existing franchise</option>
                  <option value="new">Create new franchise</option>
                  <option value="independent">Independent (no franchise)</option>
                </Select>
              </div>
              {transfer.franchiseMode==='existing' && <div><Label>Franchise</Label><Select value={transfer.franchiseId} onChange={(e)=>setTransfer({...transfer,franchiseId:e.target.value})}><option value="">Select franchise</option>{franchises.map((f)=><option key={f.franchise_id} value={f.franchise_id}>{f.name}</option>)}</Select></div>}
              {transfer.franchiseMode==='new' && (<>
                <div><Label>New franchise name</Label><Input value={transfer.newFranchiseName} onChange={(e)=>setTransfer({...transfer,newFranchiseName:e.target.value})} required /></div>
                <div><Label>New franchise slug</Label><Input value={transfer.newFranchiseSlug} onChange={(e)=>setTransfer({...transfer,newFranchiseSlug:e.target.value})} required /></div>
              </>)}
              <div className="md:col-span-2"><Button type="submit">Transfer gym</Button></div>
            </form>
          </Card>

          <Card className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800"><th className="px-4 py-3">ID</th><th className="px-4 py-3">Name</th><th className="px-4 py-3">Slug</th><th className="px-4 py-3">Franchise</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Actions</th></tr></thead>
              <tbody>
                {gyms.length === 0 ? <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">No gyms</td></tr> :
                  gyms.map((g) => (
                    <tr key={g.gym_id} className="table-row-hover">
                      <td className="px-4 py-3 dark:text-slate-300">{g.gym_id}</td>
                      <td className="px-4 py-3 dark:text-white">{g.name}</td>
                      <td className="px-4 py-3 dark:text-slate-300">{g.slug}</td>
                      <td className="px-4 py-3 dark:text-slate-300">{g.franchise_name ?? <span className="text-slate-400">Independent</span>}</td>
                      <td className="px-4 py-3"><Badge color={g.is_active?'green':'red'}>{g.is_active?'active':'suspended'}</Badge></td>
                      <td className="px-4 py-3"><Button variant="secondary" className="!px-2 !py-1 text-xs" onClick={() => toggleGym(g)}>{g.is_active?'Suspend':'Reactivate'}</Button></td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </Card>
        </div>
      ) : tab==='franchises' ? (
        <>
          <Card className="mb-4"><form onSubmit={createFranchise} className="flex flex-wrap gap-2"><Input placeholder="Franchise name" value={fName} onChange={(e)=>setFName(e.target.value)} required /><Input placeholder="slug" value={fSlug} onChange={(e)=>setFSlug(e.target.value)} required /><Button type="submit">Create franchise</Button></form></Card>
          <Card className="p-0 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800"><th className="px-4 py-3">ID</th><th className="px-4 py-3">Name</th><th className="px-4 py-3">Slug</th><th className="px-4 py-3">Status</th></tr></thead><tbody>{franchises.map((f)=><tr key={f.franchise_id} className="table-row-hover"><td className="px-4 py-3 dark:text-slate-300">{f.franchise_id}</td><td className="px-4 py-3 dark:text-white">{f.name}</td><td className="px-4 py-3 dark:text-slate-300">{f.slug}</td><td className="px-4 py-3"><Badge color={f.is_active?'green':'red'}>{f.is_active?'active':'inactive'}</Badge></td></tr>)}</tbody></table></Card>
        </>
      ) : tab==='admins' ? (
        <>
          <Card className="mb-4"><form onSubmit={createAdmin} className="grid gap-2 md:grid-cols-5"><Input placeholder="Name" value={aForm.name} onChange={(e)=>setAForm({...aForm,name:e.target.value})} required /><Input placeholder="Email" type="email" value={aForm.email} onChange={(e)=>setAForm({...aForm,email:e.target.value})} required /><Select value={aForm.adminType} onChange={(e)=>setAForm({...aForm,adminType:e.target.value})}><option value="franchise">franchise</option><option value="platform">platform</option></Select><Select value={aForm.franchiseId} onChange={(e)=>setAForm({...aForm,franchiseId:e.target.value})} disabled={aForm.adminType!=='franchise'}><option value="">Franchise</option>{franchises.map((f)=><option key={f.franchise_id} value={f.franchise_id}>{f.name}</option>)}</Select><Button type="submit">Create admin</Button></form></Card>
          <Card className="p-0 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800"><th className="px-4 py-3">Name</th><th className="px-4 py-3">Email</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Franchise</th><th className="px-4 py-3">Status</th></tr></thead><tbody>{admins.map((a)=><tr key={a.admin_id} className="table-row-hover"><td className="px-4 py-3 dark:text-white">{a.name}</td><td className="px-4 py-3 dark:text-slate-300">{a.email}</td><td className="px-4 py-3">{a.admin_type}</td><td className="px-4 py-3 dark:text-slate-300">{a.franchise_name ?? '—'}</td><td className="px-4 py-3"><Badge color={a.is_active?'green':'red'}>{a.is_active?'active':'inactive'}</Badge></td></tr>)}</tbody></table></Card>
        </>
      ) : (
        <Card className="p-0 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800"><th className="px-4 py-3">Time</th><th className="px-4 py-3">Admin</th><th className="px-4 py-3">Action</th><th className="px-4 py-3">Target</th></tr></thead><tbody>{logs.map((l)=><tr key={l.id} className="table-row-hover"><td className="px-4 py-3 dark:text-slate-300">{new Date(l.created_at).toLocaleString()}</td><td className="px-4 py-3 dark:text-slate-300">{l.admin_name ?? l.admin_id}</td><td className="px-4 py-3 dark:text-white">{l.action}</td><td className="px-4 py-3 dark:text-slate-300">{l.target_type}:{l.target_id}</td></tr>)}</tbody></table></Card>
      )}
    </>
  );
}