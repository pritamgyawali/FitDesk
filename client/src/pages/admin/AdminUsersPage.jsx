import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { adminApi, getAdminGymId } from '../../lib/adminApi.js';
import { apiErrorMessage } from '../../lib/api.js';
import { Badge, Button, Card, Input, Label, Modal, PageHeader, Select, Spinner } from '../../components/ui.jsx';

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

export default function AdminUsersPage() {
  const gymId = getAdminGymId();
  const [users, setUsers] = useState(null);
  const [form, setForm] = useState({ name: '', email: '', role: 'staff', password: '' });
  const [tempPw, setTempPw] = useState(null);
  const [stepUp, setStepUp] = useState(null);
  const load = useCallback(async () => {
    if (!gymId) return;
    try { const res = await adminApi.get('/admin/users'); setUsers(res.data.users); } catch (err) { toast.error(apiErrorMessage(err)); }
  }, [gymId]);
  useEffect(() => { load(); }, [load]);

  const withStepUp = (fn) => setStepUp(() => fn);
  const runStepUp = async () => { const fn = stepUp; setStepUp(null); if (fn) await fn(); };

  const create = async (e) => {
    e.preventDefault();
    try {
      const res = await adminApi.post('/admin/users', { ...form, password: form.password || undefined });
      if (res.data.tempPassword) setTempPw({ name: res.data.user.name, password: res.data.tempPassword });
      setForm({ name: '', email: '', role: 'staff', password: '' });
      toast.success('User created'); load();
    } catch (err) { toast.error(apiErrorMessage(err)); }
  };

  const toggle = async (u) => {
    try { await adminApi.patch(`/admin/users/${u.user_id}`, { isActive: !u.is_active }); load(); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  };

  const resetPw = (u) => withStepUp(async () => {
    try { const res = await adminApi.post(`/admin/users/${u.user_id}/reset-password`); setTempPw({ name: u.name, password: res.data.tempPassword }); load(); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  });

  if (!gymId) return <Card>Select a gym first.</Card>;
  return (
    <>
      <PageHeader title="Users" subtitle="Manage owners and staff" />
      {tempPw && <Modal open onClose={() => setTempPw(null)} title="Temporary password"><p className="mb-2 text-sm text-amber-600 dark:text-amber-400">Copy this now. It will not be shown again. The user must change password on next login.</p><p className="mb-2 text-sm dark:text-slate-300">User: {tempPw.name}</p><code className="block break-all rounded bg-slate-100 p-2 text-xs dark:bg-slate-900 dark:text-slate-200">{tempPw.password}</code><div className="mt-3 flex gap-2"><Button variant="secondary" onClick={() => navigator.clipboard.writeText(tempPw.password)}>Copy</Button><Button onClick={() => setTempPw(null)}>Close</Button></div></Modal>}
      <StepUpModal open={!!stepUp} onClose={() => setStepUp(null)} onOk={runStepUp} />
      <Card className="mb-4"><form onSubmit={create} className="grid gap-2 md:grid-cols-4"><Input placeholder="Name" value={form.name} onChange={(e)=>setForm({...form,name:e.target.value})} required /><Input placeholder="Email" type="email" value={form.email} onChange={(e)=>setForm({...form,email:e.target.value})} required /><Select value={form.role} onChange={(e)=>setForm({...form,role:e.target.value})}><option value="owner">owner</option><option value="receptionist">receptionist</option><option value="trainer">trainer</option></Select><Button type="submit">Create user</Button></form></Card>
      <Card className="p-0 overflow-x-auto">{!users ? <div className="flex justify-center py-16"><Spinner/></div> : (
        <table className="w-full text-sm"><thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800"><th className="px-4 py-3">Name</th><th className="px-4 py-3">Email</th><th className="px-4 py-3">Role</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Actions</th></tr></thead>
        <tbody>{users.map((u) => <tr key={u.user_id} className="table-row-hover"><td className="px-4 py-3 dark:text-white">{u.name}</td><td className="px-4 py-3 dark:text-slate-300">{u.email}</td><td className="px-4 py-3 dark:text-slate-300">{u.role_name}</td><td className="px-4 py-3"><Badge color={u.is_active?'green':'red'}>{u.is_active?'active':'inactive'}</Badge></td><td className="px-4 py-3 flex gap-2"><Button variant="secondary" className="!px-2 !py-1 text-xs" onClick={()=>toggle(u)}>{u.is_active?'Deactivate':'Activate'}</Button><Button variant="secondary" className="!px-2 !py-1 text-xs" onClick={()=>resetPw(u)}>Reset password</Button></td></tr>)}</tbody></table>
      )}</Card>
    </>
  );
}