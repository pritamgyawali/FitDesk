import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { adminApi, getAdminGymId } from '../../lib/adminApi.js';
import { apiErrorMessage } from '../../lib/api.js';
import { useAdminAuth } from '../../context/AdminAuthContext.jsx';
import { Badge, Button, Card, Input, Label, Modal, PageHeader, Spinner } from '../../components/ui.jsx';

function StepUpModal({ open, onClose, onOk }) {
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [loading, setLoading] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setLoading(true);
    try { await adminApi.post('/admin/auth/step-up', { password: password || undefined, totp: totp || undefined }); setPassword(''); setTotp(''); onOk(); }
    catch (err) { toast.error(apiErrorMessage(err)); }
    finally { setLoading(false); }
  };
  return <Modal open={open} onClose={onClose} title="Step-up authentication"><form onSubmit={submit} className="space-y-3"><div><Label>Password (or use TOTP)</Label><Input type="password" value={password} onChange={(e)=>setPassword(e.target.value)} /></div><div><Label>TOTP</Label><Input value={totp} onChange={(e)=>setTotp(e.target.value)} /></div><Button type="submit" disabled={loading}>{loading?<Spinner/>:'Confirm'}</Button></form></Modal>;
}

export default function AdminDevicesPage() {
  const { admin } = useAdminAuth();
  const isPlatform = admin?.adminType === 'platform';
  const gymId = getAdminGymId();
  const [devices, setDevices] = useState(null);
  const [name, setName] = useState('');
  const [secretModal, setSecretModal] = useState(null);
  const [stepUp, setStepUp] = useState(null);

  const load = useCallback(async () => {
    if (!gymId) return;
    try { const res = await adminApi.get('/admin/devices'); setDevices(res.data.devices); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  }, [gymId]);
  useEffect(() => { load(); }, [load]);

  const withStepUp = (fn) => setStepUp(() => fn);
  const runStepUp = async () => { const fn = stepUp; setStepUp(null); if (fn) await fn(); };

  const create = async (e) => {
    e.preventDefault();
    withStepUp(async () => {
      try { const res = await adminApi.post('/admin/devices', { name }); setSecretModal({ name: res.data.device.name, secret: res.data.device.secret, action: 'created' }); setName(''); load(); }
      catch (err) { toast.error(apiErrorMessage(err)); }
    });
  };

  const regen = (d) => withStepUp(async () => {
    try { const res = await adminApi.post(`/admin/devices/${d.device_id}/regenerate-secret`); setSecretModal({ name: res.data.device.name, secret: res.data.device.secret, action: 'regenerated' }); load(); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  });

  const toggle = async (d) => {
    try { await adminApi.patch(`/admin/devices/${d.device_id}`, { isActive: !d.is_active }); load(); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  };

  const rename = async (d) => {
    const next = window.prompt('New device name', d.name);
    if (!next || next.trim() === d.name) return;
    try { await adminApi.patch(`/admin/devices/${d.device_id}`, { name: next.trim() }); load(); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  };

  if (!gymId) return <Card>Select a gym first.</Card>;
  return (
    <>
      <PageHeader title="Devices" subtitle="Admin device management" />
      {secretModal && <Modal open onClose={() => setSecretModal(null)} title={`Device secret ${secretModal.action}`}><p className="mb-2 text-sm text-amber-600 dark:text-amber-400">Copy this now. It will not be shown again. If regenerated, the physical device must be reflashed with the new secret.</p><code className="block break-all rounded bg-slate-100 p-2 text-xs dark:bg-slate-900 dark:text-slate-200">{secretModal.secret}</code><div className="mt-3 flex gap-2"><Button variant="secondary" onClick={() => navigator.clipboard.writeText(secretModal.secret)}>Copy</Button><Button onClick={() => setSecretModal(null)}>Close</Button></div></Modal>}
      <StepUpModal open={!!stepUp} onClose={() => setStepUp(null)} onOk={runStepUp} />
      {isPlatform && <Card className="mb-4"><form onSubmit={create} className="flex gap-2"><Input value={name} onChange={(e)=>setName(e.target.value)} placeholder="New device name" required /><Button type="submit">Add device</Button></form></Card>}
      <Card className="p-0 overflow-x-auto">{!devices ? <div className="flex justify-center py-16"><Spinner/></div> : (
        <table className="w-full text-sm"><thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800"><th className="px-4 py-3">Name</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Online</th><th className="px-4 py-3">Last seen</th><th className="px-4 py-3">Actions</th></tr></thead>
        <tbody>{devices.map((d) => <tr key={d.device_id} className="table-row-hover"><td className="px-4 py-3 dark:text-white">{d.name}</td><td className="px-4 py-3"><Badge color={d.is_active?'green':'red'}>{d.is_active?'active':'inactive'}</Badge></td><td className="px-4 py-3"><Badge color={d.online?'green':'slate'}>{d.online?'online':'offline'}</Badge></td><td className="px-4 py-3 dark:text-slate-300">{d.last_seen_at?new Date(d.last_seen_at).toLocaleString():'—'}</td><td className="px-4 py-3 flex gap-2"><Button variant="secondary" className="!px-2 !py-1 text-xs" onClick={()=>rename(d)}>Rename</Button><Button variant="secondary" className="!px-2 !py-1 text-xs" onClick={()=>toggle(d)}>{d.is_active?'Deactivate':'Activate'}</Button>{isPlatform && <Button variant="secondary" className="!px-2 !py-1 text-xs" onClick={()=>regen(d)}>Regenerate secret</Button>}</td></tr>)}</tbody></table>
      )}</Card>
    </>
  );
}