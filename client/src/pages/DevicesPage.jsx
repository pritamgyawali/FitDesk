import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Plus, KeyRound, Power, RefreshCw, Copy } from 'lucide-react';
import { api, apiErrorMessage } from '../lib/api.js';
import { Badge, Button, Card, Input, Label, Modal, PageHeader, Spinner } from '../components/ui.jsx';

export default function DevicesPage() {
  const [devices, setDevices] = useState(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [newSecret, setNewSecret] = useState(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async (silent = false) => {
    try { const res = await api.get('/devices'); setDevices(res.data.devices); }
    catch (err) { if (!silent) toast.error(apiErrorMessage(err)); }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const t = setInterval(() => load(true), 15000);
    return () => clearInterval(t);
  }, [load]);

  const create = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    try {
      const res = await api.post('/devices', { name: name.trim() });
      setNewSecret({ name: res.data.device.name, secret: res.data.device.secret });
      setName(''); setOpen(false); load();
    } catch (err) { toast.error(apiErrorMessage(err)); }
    finally { setCreating(false); }
  };

  const deactivate = async (d) => {
    if (!window.confirm(`Deactivate device "${d.name}"? It will no longer be able to scan.`)) return;
    try { await api.post(`/devices/${d.device_id}/deactivate`); toast.success('Device deactivated'); load(); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  };

  return (
    <>
      <PageHeader title="Devices" subtitle="RFID/fingerprint scanners (view only)" actions={<div className="flex gap-2"><Button variant="secondary" onClick={() => load()}><RefreshCw size={16} /> Refresh</Button></div>} />

      {newSecret && (
        <Card className="mb-4 border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30">
          <div className="flex items-start gap-3">
            <KeyRound className="mt-0.5 text-amber-600 dark:text-amber-400" size={18} />
            <div className="min-w-0 flex-1">
              <p className="font-medium dark:text-white">Device secret for {newSecret.name}</p>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Copy this now. Only the SHA-256 hash is stored in the database.</p>
              <code className="mt-2 block break-all rounded bg-white p-2 text-xs dark:bg-slate-900 dark:text-slate-200">{newSecret.secret}</code>
              <div className="mt-2"><Button variant="secondary" onClick={() => setNewSecret(null)}>I’ve saved it</Button></div>
            </div>
          </div>
        </Card>
      )}

      <Card className="p-0">
        {!devices ? <div className="flex justify-center py-16"><Spinner /></div> : (
          <table className="w-full text-sm">
            <thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800">
              <th className="px-5 py-3">Name</th><th className="px-5 py-3">Status</th><th className="px-5 py-3">Online</th><th className="px-5 py-3">Last seen</th><th className="px-5 py-3">Created</th><th className="px-5 py-3" />
            </tr></thead>
            <tbody>
              {devices.length === 0 && <tr><td colSpan={6} className="px-5 py-10 text-center text-slate-400">No devices registered</td></tr>}
              {devices.map((d) => (
                <tr key={d.device_id} className="table-row-hover">
                  <td className="px-5 py-3 font-medium dark:text-white">{d.name}</td>
                  <td className="px-5 py-3"><Badge color={d.is_active ? 'green' : 'red'}>{d.is_active ? 'active' : 'inactive'}</Badge></td>
                  <td className="px-5 py-3"><Badge color={d.online ? 'green' : 'slate'}>{d.online ? 'online' : 'offline'}</Badge></td>
                  <td className="px-5 py-3 dark:text-slate-400">{d.last_seen_at ? new Date(d.last_seen_at).toLocaleString() : '—'}</td>
                  <td className="px-5 py-3 dark:text-slate-400">{d.created_at ? new Date(d.created_at).toLocaleString() : '—'}</td>
                  <td className="px-5 py-3 text-right"></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Add device">
        <form onSubmit={create} className="space-y-3">
          <div><Label>Device name *</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Front Desk Scanner" required /></div>
          <p className="text-xs text-slate-500 dark:text-slate-400">A secret will be generated once. Store it in the device/simulator config.</p>
          <Button type="submit" className="w-full" disabled={creating}>{creating ? <Spinner /> : 'Create device'}</Button>
        </form>
      </Modal>
    </>
  );
}