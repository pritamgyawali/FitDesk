import { useCallback, useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import toast from 'react-hot-toast';
import { format, parseISO } from 'date-fns';
import { Plus, Search, RefreshCw, Pencil } from 'lucide-react';
import { api, apiErrorMessage } from '../lib/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, Button, Card, FieldError, Input, Label, Modal, PageHeader, Select, Spinner } from '../components/ui.jsx';

const memberSchema = z.object({
  fullName: z.string().min(2, 'Required'),
  email: z.string().email('Valid email required'),
  phone: z.string().min(10, 'Phone must be at least 10 digits').max(15).optional().or(z.literal('')),
  gender: z.preprocess((v) => (v === '' || v === undefined ? undefined : v), z.enum(['male', 'female', 'other']).optional()),
  dob: z.string().optional().or(z.literal('')),
  emergencyContact: z.string().optional().or(z.literal('')),
  rfidCardUid: z.string().optional().or(z.literal('')),
});

export default function MembersPage() {
  const { user } = useAuth();
  const canWrite = ['owner', 'receptionist'].includes(user?.role_name);
  const [data, setData] = useState(null);
  const [plans, setPlans] = useState([]);
  const [devices, setDevices] = useState([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [addOpen, setAddOpen] = useState(false);
  const [renewFor, setRenewFor] = useState(null);
  const [editFor, setEditFor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [scanDeviceId, setScanDeviceId] = useState('');
  const [scanning, setScanning] = useState(null); // {type, target:'add'|'edit'}
  const [scanCountdown, setScanCountdown] = useState(0);
  const [scanConflict, setScanConflict] = useState(null);
  const [pendingRfid, setPendingRfid] = useState(null); // {uid,on_conflict,enrollment_id}
  const [pendingFingerprint, setPendingFingerprint] = useState(null); // {device_id,slot_id,confirmed_flag,enrollment_id}
  const activeScanSessionRef = useRef(null);
  const cancelledScanRef = useRef(false);
  

  const form = useForm({ resolver: zodResolver(memberSchema), defaultValues: { fullName: '', email: '', phone: '', gender: '', dob: '', emergencyContact: '', rfidCardUid: '' } });
  const renewForm = useForm({ defaultValues: { planId: '', startDate: new Date().toISOString().slice(0, 10) } });
  const editForm = useForm({ resolver: zodResolver(memberSchema), defaultValues: { fullName: '', email: '', phone: '', gender: '', dob: '', emergencyContact: '', rfidCardUid: '' } });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/members', { params: { search, status, page, limit: 20 } });
      setData(res.data);
    } catch (err) { toast.error(apiErrorMessage(err)); }
    finally { setLoading(false); }
  }, [search, status, page]);

  useEffect(() => { const t = setTimeout(load, search ? 300 : 0); return () => clearTimeout(t); }, [load]);
  useEffect(() => { api.get('/plans').then((res) => setPlans(res.data.plans)).catch(() => {}); }, []);
  useEffect(() => { api.get('/devices').then((res) => setDevices((res.data.devices ?? []).filter((d) => d.is_active))).catch(() => {}); }, []);

  const onAdd = async (values) => {
    try {
      const payload = { ...values };
      if (!payload.phone) delete payload.phone;
      if (!payload.dob) delete payload.dob;
      if (!payload.emergencyContact) delete payload.emergencyContact;
      if (pendingRfid) { payload.rfid = { uid: pendingRfid.uid, on_conflict: pendingRfid.on_conflict }; delete payload.rfidCardUid; }
      else if (!payload.rfidCardUid) delete payload.rfidCardUid;
      if (pendingFingerprint) payload.fingerprint = { device_id: pendingFingerprint.device_id, slot_id: pendingFingerprint.slot_id, confirmed_flag: pendingFingerprint.confirmed_flag };
      await api.post('/members', payload);
      toast.success('Member added');
      setPendingRfid(null); setPendingFingerprint(null);
      setAddOpen(false);
      form.reset();
      load();
    } catch (err) { toast.error(apiErrorMessage(err)); }
  };

  const openRenew = (m) => { setRenewFor(m); renewForm.reset({ planId: m.active_plan_id ?? '', startDate: new Date().toISOString().slice(0, 10) }); };
  const onRenew = async (values) => {
    try {
      await api.post('/memberships', { memberId: renewFor.member_id, planId: Number(values.planId), startDate: values.startDate || undefined });
      toast.success(`Membership saved. Record payment in Payments.`);
      setRenewFor(null);
      load();
    } catch (err) { toast.error(apiErrorMessage(err)); }
  };

  const openEdit = (m) => {
    setPendingRfid(null); setPendingFingerprint(null); setScanConflict(null);
    setEditFor(m);
    editForm.reset({
      fullName: m.full_name ?? '',
      email: m.email ?? '',
      phone: m.phone ?? '',
      gender: m.gender ?? '',
      dob: m.dob ? String(m.dob).slice(0, 10) : '',
      emergencyContact: m.emergency_contact ?? '',
      rfidCardUid: m.rfid_card_uid ?? '',
    });
  };

  const resetEnrollmentState = useCallback(async (cancelRemote = false) => {
    cancelledScanRef.current = true;
    const sessionId = activeScanSessionRef.current;
    activeScanSessionRef.current = null;
    setScanning(null);
    setScanCountdown(0);
    setScanConflict(null);
    if (cancelRemote && sessionId) {
      try { await api.post(`/enrollments/${sessionId}/cancel`); } catch {}
    }
  }, []);

  useEffect(() => () => { void resetEnrollmentState(true); }, [resetEnrollmentState]);

  const closeAdd = async () => { await resetEnrollmentState(true); setPendingRfid(null); setPendingFingerprint(null); setAddOpen(false); form.reset(); };
  const closeEdit = async () => { await resetEnrollmentState(true); setPendingRfid(null); setPendingFingerprint(null); setEditFor(null); };

  const onEdit = async (values) => {
    try {
      const payload = { ...values };
      if (!payload.phone) payload.phone = null;
      if (!payload.dob) payload.dob = null;
      if (!payload.emergencyContact) payload.emergencyContact = null;
      if (!payload.gender) delete payload.gender;
      // RFID/fingerprint are applied atomically on save via enrollment payloads.
      if (pendingRfid) payload.rfid = { uid: pendingRfid.uid, on_conflict: pendingRfid.on_conflict };
      if (pendingFingerprint) payload.fingerprint = { device_id: pendingFingerprint.device_id, slot_id: pendingFingerprint.slot_id, confirmed_flag: pendingFingerprint.confirmed_flag };
      // If user typed a plain UID and no pending enrollment decision, send as rfidCardUid (server validates conflicts)
      if (!pendingRfid) payload.rfidCardUid = payload.rfidCardUid ? payload.rfidCardUid : null;
      else delete payload.rfidCardUid;
      await api.patch(`/members/${editFor.member_id}`, payload);
      toast.success('Member updated');
      setPendingRfid(null); setPendingFingerprint(null);
      setEditFor(null);
      load();
    } catch (err) { toast.error(apiErrorMessage(err)); }
  };

  const scanCredential = async (credentialType, target) => {
    if (!scanDeviceId) return toast.error('Select a device first');
    const device = devices.find((d) => String(d.device_id) === String(scanDeviceId));
    if (device && !device.online) return toast.error('Device is offline');
    if (device?.active_enrollment) return toast.error('Device already has an active enrollment session');
    try {
      cancelledScanRef.current = false;
      setScanConflict(null);
      setScanning({ type: credentialType, target });
      const createRes = await api.post('/enrollments', {
        device_id: Number(scanDeviceId),
        type: credentialType,
        member_id: target === 'edit' ? editFor?.member_id : undefined,
      });
      const sessionId = createRes.data.enrollment.enrollment_id;
      activeScanSessionRef.current = sessionId;
      const expiresAt = new Date(createRes.data.enrollment.expires_at).getTime();
      setScanCountdown(Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)));

      let enrollment = createRes.data.enrollment;
      for (let i = 0; i < 60; i++) {
        if (cancelledScanRef.current) return;
        setScanCountdown(Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)));
        await new Promise((r) => setTimeout(r, 1000));
        if (cancelledScanRef.current) return;
        const poll = await api.get(`/enrollments/${sessionId}`);
        enrollment = poll.data.enrollment;
        if (enrollment.status !== 'pending') break;
      }

      if (cancelledScanRef.current) return;
      if (enrollment.status === 'captured') {
        if (enrollment.flags?.same_member) {
          toast.success('This card is already assigned to this member.');
        } else if (credentialType === 'rfid') {
          const uid = enrollment.credential;
          if (target === 'edit') editForm.setValue('rfidCardUid', uid, { shouldDirty: true });
          else form.setValue('rfidCardUid', uid, { shouldDirty: true });
          setPendingRfid({ uid, enrollment_id: sessionId });
          toast.success('RFID captured. Save the member to assign it.');
        } else {
          setPendingFingerprint({ device_id: Number(scanDeviceId), slot_id: Number(enrollment.slot_id ?? enrollment.credential), enrollment_id: sessionId });
          toast.success('Fingerprint captured. Save the member to assign it.');
        }
      } else if (enrollment.status === 'conflict') {
        setScanConflict({ target, type: credentialType, enrollment, conflict_member: enrollment.conflict_member, allowed_actions: enrollment.allowed_actions ?? [] });
      } else if (enrollment.status === 'expired') {
        toast.error('Enrollment session expired. Try again.');
      } else if (enrollment.status === 'failed') {
        toast.error('Fingerprint enrollment failed. Try again.');
      } else if (enrollment.status === 'cancelled') {
        // user cancelled
      } else {
        toast.error('No scan received yet.');
      }
    } catch (err) {
      if (!cancelledScanRef.current) toast.error(apiErrorMessage(err));
    } finally {
      activeScanSessionRef.current = null;
      setScanning(null);
      setScanCountdown(0);
    }
  };

  const resolveConflict = async (action) => {
    const c = scanConflict;
    if (!c) return;
    if (action === 'cancel') {
      await resetEnrollmentState(true);
      return;
    }
    if (c.type === 'rfid') {
      const uid = c.enrollment.credential;
      if (c.target === 'edit') editForm.setValue('rfidCardUid', uid, { shouldDirty: true });
      else form.setValue('rfidCardUid', uid, { shouldDirty: true });
      setPendingRfid({ uid, on_conflict: action, enrollment_id: c.enrollment.enrollment_id });
      setScanConflict(null);
      toast.success(action === 'swap' ? 'Swap will be applied on Save.' : 'Card move will be applied on Save.');
    } else if (c.type === 'fingerprint') {
      // Fingerprint conflict = matched another member. Continue only after explicit confirmation.
      setPendingFingerprint({ device_id: Number(scanDeviceId), slot_id: Number(c.enrollment.slot_id ?? c.enrollment.credential), confirmed_flag: true, enrollment_id: c.enrollment.enrollment_id });
      setScanConflict(null);
      toast.success('Fingerprint will be assigned on Save (flagged continue).');
    }
  };

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  return (
    <>
      <PageHeader title="Members" subtitle={data ? `${data.total} total` : undefined}
        actions={canWrite && <Button onClick={() => setAddOpen(true)}><Plus size={16} /> Add member</Button>}
      />
      <div className="mb-4 flex flex-wrap gap-3">
        <div className="relative">
          <Search size={15} className="absolute left-3 top-2.5 text-slate-400" />
          <Input placeholder="Search name, email, phone..." value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="w-64 pl-8" />
        </div>
        <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-40">
          <option value="">All members</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </Select>
      </div>

      <Card className="p-0">
        {loading && !data ? <div className="flex justify-center py-16"><Spinner /></div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800">
                  <th className="px-5 py-3">ID</th>
                  <th className="px-5 py-3">Name</th>
                  <th className="px-5 py-3">Phone</th>
                  <th className="px-5 py-3">Email</th>
                  <th className="px-5 py-3">Membership</th>
                  <th className="px-5 py-3">Valid until</th>
                  {canWrite && <th className="px-5 py-3 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {data?.members.length === 0 && (
                  <tr><td colSpan={7} className="px-5 py-10 text-center text-slate-400">
                    {search ? 'No members match your search' : 'No members yet'}
                  </td></tr>
                )}
                {data?.members.map((m) => (
                  <tr key={m.member_id} className="table-row-hover border-b border-slate-100 dark:border-slate-800/50">
                    <td className="px-5 py-3 font-mono text-xs text-slate-500">#{String(m.member_id).padStart(4, '0')}</td>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300">
                          {m.full_name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase()}
                        </div>
                        <span className="font-medium dark:text-white">{m.full_name}</span>
                      </div>
                    </td>
                    <td className="px-5 py-3 dark:text-slate-400">{m.phone ?? '—'}</td>
                    <td className="px-5 py-3 text-slate-500 dark:text-slate-500">{m.email}</td>
                    <td className="px-5 py-3">
                      {m.is_active ? (
                        m.active_plan_name
                          ? <Badge color={m.active_paused ? 'amber' : 'green'}>{m.active_plan_name}{m.active_paused ? ' (paused)' : ''}</Badge>
                          : <Badge color="slate">no plan</Badge>
                      ) : (
                        <Badge color="red">inactive</Badge>
                      )}
                    </td>
                    <td className="px-5 py-3 dark:text-slate-400">
                      {m.active_until ? format(parseISO(m.active_until), 'dd MMM yyyy') : '—'}
                    </td>
                    {canWrite && (
                      <td className="px-5 py-3 text-right">
                        <div className="flex justify-end gap-2">
                          <Button variant="secondary" onClick={() => openEdit(m)} className="!px-2.5 !py-1.5 text-xs"><Pencil size={13} /> Edit</Button>
                          {m.is_active && <Button variant="secondary" onClick={() => openRenew(m)} className="!px-2.5 !py-1.5 text-xs"><RefreshCw size={13} /> Renew</Button>}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {data && totalPages > 1 && (
        <div className="mt-4 flex items-center justify-end gap-2 text-sm">
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className="text-slate-500 dark:text-slate-400">Page {page} of {totalPages}</span>
          <Button variant="secondary" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}

      <Modal open={addOpen} onClose={() => { void closeAdd(); }} title="Add New Member">
        <form onSubmit={form.handleSubmit(onAdd)} className="space-y-4">
          <div>
            <Label htmlFor="fullName">Full Name *</Label>
            <Input id="fullName" placeholder="e.g. Ram Bahadur" {...form.register('fullName')} />
            <FieldError message={form.formState.errors.fullName?.message} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="email">Email *</Label>
              <Input id="email" type="email" placeholder="ram@example.com" {...form.register('email')} />
              <FieldError message={form.formState.errors.email?.message} />
            </div>
            <div>
              <Label htmlFor="phone">Phone</Label>
              <Input id="phone" placeholder="9841XXXXXX" {...form.register('phone')} />
              <FieldError message={form.formState.errors.phone?.message} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="gender">Gender</Label>
              <Select id="gender" {...form.register('gender')}>
                <option value="">Select gender</option>
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="other">Other</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="dob">Date of Birth</Label>
              <Input id="dob" type="date" {...form.register('dob')} />
            </div>
          </div>
          <div>
            <Label htmlFor="emergencyContact">Emergency Contact</Label>
            <Input id="emergencyContact" placeholder="Name & phone" {...form.register('emergencyContact')} />
          </div>
          <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
            <Label>Device enrollment</Label>
            <div className="mb-2 flex gap-2">
              <Select value={scanDeviceId} onChange={(e) => setScanDeviceId(e.target.value)} className="flex-1">
                <option value="">Select device</option>
                {devices.map((d) => <option key={d.device_id} value={d.device_id}>{d.name} {d.online ? '• online' : '• offline'}{d.active_enrollment ? ' • in use' : ''}</option>)}
              </Select>
              <Button type="button" variant="secondary" disabled={!scanDeviceId || !!scanning} onClick={() => scanCredential('rfid', 'add')}>{scanning?.type === 'rfid' && scanning?.target === 'add' ? <Spinner /> : 'Scan RFID'}</Button>
              <Button type="button" variant="secondary" disabled={!scanDeviceId || !!scanning} onClick={() => scanCredential('fingerprint', 'add')}>{scanning?.type === 'fingerprint' && scanning?.target === 'add' ? <Spinner /> : 'Scan fingerprint'}</Button>
            </div>
            {scanning?.target === 'add' && <div className="mb-2 flex items-center gap-2 text-xs text-amber-600 dark:text-amber-400"><Spinner /> Waiting for {scanning.type}... {scanCountdown}s <Button type="button" variant="secondary" className="!px-2 !py-0.5 text-xs" onClick={() => resetEnrollmentState(true)}>Cancel</Button></div>}
            {scanConflict?.target === 'add' && scanConflict.type === 'rfid' && (
              <div className="mb-2 rounded border border-amber-300 bg-amber-50 p-2 text-xs dark:border-amber-800 dark:bg-amber-950/30">
                <div className="font-medium">Card already assigned to {scanConflict.conflict_member?.name} (#{scanConflict.conflict_member?.member_id}, {scanConflict.conflict_member?.status}{scanConflict.conflict_member?.plan ? `, ${scanConflict.conflict_member.plan}` : ''})</div>
                <div className="mt-2 flex gap-2">
                  <Button type="button" variant="secondary" className="!px-2 !py-1 text-xs" onClick={() => resolveConflict('cancel')}>Cancel scan</Button>
                  {scanConflict.allowed_actions?.includes('transfer') && <Button type="button" className="!px-2 !py-1 text-xs" onClick={() => resolveConflict('transfer')}>Move card</Button>}
                </div>
              </div>
            )}
            {scanConflict?.target === 'add' && scanConflict.type === 'fingerprint' && (
              <div className="mb-2 rounded border border-amber-300 bg-amber-50 p-2 text-xs dark:border-amber-800 dark:bg-amber-950/30">
                <div className="font-medium">This finger already matches {scanConflict.conflict_member?.name ?? 'another member'} (#{scanConflict.conflict_member?.member_id}).</div>
                <div className="mt-2 flex gap-2">
                  <Button type="button" variant="secondary" className="!px-2 !py-1 text-xs" onClick={() => resolveConflict('cancel')}>Cancel</Button>
                  <Button type="button" className="!px-2 !py-1 text-xs" onClick={() => resolveConflict('continue')}>Continue</Button>
                </div>
              </div>
            )}
            {pendingFingerprint && <p className="mb-2 text-xs text-green-600 dark:text-green-400">Fingerprint captured (slot {pendingFingerprint.slot_id}) — will be assigned on Save.{pendingFingerprint.confirmed_flag ? ' (flagged continue)' : ''}</p>}
            <Label htmlFor="rfidCardUid">RFID Card UID</Label>
            <Input id="rfidCardUid" placeholder="Scan card or enter UID" {...form.register('rfidCardUid')} />
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Scan fills the RFID field. Save member to assign it. Enroll fingerprint after saving.</p>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <Button type="button" variant="secondary" onClick={() => { void closeAdd(); }}>Cancel</Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? <Spinner /> : 'Add Member'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={!!renewFor} onClose={() => setRenewFor(null)} title={`Renew — ${renewFor?.full_name ?? ''}`}>
        <form onSubmit={renewForm.handleSubmit(onRenew)} className="space-y-4">
          <div>
            <Label>Plan *</Label>
            <Select {...renewForm.register('planId')} required>
              <option value="" disabled>Select plan</option>
              {plans.map((p) => (
                <option key={p.plan_id} value={p.plan_id}>
                  {p.name} — Rs. {Number(p.price).toLocaleString()} / {p.duration_days} days
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label>Start date</Label>
            <Input type="date" {...renewForm.register('startDate')} />
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <Button type="button" variant="secondary" onClick={() => setRenewFor(null)}>Cancel</Button>
            <Button type="submit" disabled={renewForm.formState.isSubmitting}>
              {renewForm.formState.isSubmitting ? <Spinner /> : 'Save Membership'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={!!editFor} onClose={() => { void closeEdit(); }} title={`Edit Member — ${editFor?.full_name ?? ''}`}>
        <form onSubmit={editForm.handleSubmit(onEdit)} className="space-y-4">
          <div>
            <Label htmlFor="edit-fullName">Full Name *</Label>
            <Input id="edit-fullName" {...editForm.register('fullName')} />
            <FieldError message={editForm.formState.errors.fullName?.message} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="edit-email">Email *</Label>
              <Input id="edit-email" type="email" {...editForm.register('email')} />
              <FieldError message={editForm.formState.errors.email?.message} />
            </div>
            <div>
              <Label htmlFor="edit-phone">Phone</Label>
              <Input id="edit-phone" {...editForm.register('phone')} />
              <FieldError message={editForm.formState.errors.phone?.message} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="edit-gender">Gender</Label>
              <Select id="edit-gender" {...editForm.register('gender')}>
                <option value="">Select gender</option>
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="other">Other</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="edit-dob">Date of Birth</Label>
              <Input id="edit-dob" type="date" {...editForm.register('dob')} />
            </div>
          </div>
          <div>
            <Label htmlFor="edit-emergencyContact">Emergency Contact</Label>
            <Input id="edit-emergencyContact" {...editForm.register('emergencyContact')} />
          </div>
          <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
            <Label>Device enrollment</Label>
            <div className="mb-2 flex gap-2">
              <Select value={scanDeviceId} onChange={(e) => setScanDeviceId(e.target.value)} className="flex-1">
                <option value="">Select device</option>
                {devices.map((d) => <option key={d.device_id} value={d.device_id}>{d.name} {d.online ? '• online' : '• offline'}{d.active_enrollment ? ' • in use' : ''}</option>)}
              </Select>
              <Button type="button" variant="secondary" disabled={!scanDeviceId || !!scanning} onClick={() => scanCredential('rfid', 'edit')}>{scanning?.type === 'rfid' && scanning?.target === 'edit' ? <Spinner /> : 'Scan RFID'}</Button>
              <Button type="button" variant="secondary" disabled={!scanDeviceId || !!scanning} onClick={() => scanCredential('fingerprint', 'edit')}>{scanning?.type === 'fingerprint' && scanning?.target === 'edit' ? <Spinner /> : 'Scan Fingerprint'}</Button>
            </div>
            {scanning?.target === 'edit' && <div className="mb-2 flex items-center gap-2 text-xs text-amber-600 dark:text-amber-400"><Spinner /> Waiting for {scanning.type}... {scanCountdown}s <Button type="button" variant="secondary" className="!px-2 !py-0.5 text-xs" onClick={() => resetEnrollmentState(true)}>Cancel</Button></div>}
            {scanConflict?.target === 'edit' && scanConflict.type === 'rfid' && (
              <div className="mb-2 rounded border border-amber-300 bg-amber-50 p-2 text-xs dark:border-amber-800 dark:bg-amber-950/30">
                <div className="font-medium">Card already assigned to {scanConflict.conflict_member?.name} (#{scanConflict.conflict_member?.member_id}, {scanConflict.conflict_member?.status}{scanConflict.conflict_member?.plan ? `, ${scanConflict.conflict_member.plan}` : ''})</div>
                <div className="mt-2 flex gap-2">
                  <Button type="button" variant="secondary" className="!px-2 !py-1 text-xs" onClick={() => resolveConflict('cancel')}>Cancel scan</Button>
                  {scanConflict.allowed_actions?.includes('transfer') && <Button type="button" className="!px-2 !py-1 text-xs" onClick={() => resolveConflict('transfer')}>Move card</Button>}
                  {scanConflict.allowed_actions?.includes('swap') && <Button type="button" className="!px-2 !py-1 text-xs" onClick={() => resolveConflict('swap')}>Swap cards</Button>}
                </div>
              </div>
            )}
            {scanConflict?.target === 'edit' && scanConflict.type === 'fingerprint' && (
              <div className="mb-2 rounded border border-amber-300 bg-amber-50 p-2 text-xs dark:border-amber-800 dark:bg-amber-950/30">
                <div className="font-medium">This finger already matches {scanConflict.conflict_member?.name ?? 'another member'} (#{scanConflict.conflict_member?.member_id}).</div>
                <p className="mt-1 text-slate-600 dark:text-slate-400">Continue only with explicit confirmation. This is audit logged. Cross-device duplicate detection is not possible.</p>
                <div className="mt-2 flex gap-2">
                  <Button type="button" variant="secondary" className="!px-2 !py-1 text-xs" onClick={() => resolveConflict('cancel')}>Cancel</Button>
                  <Button type="button" className="!px-2 !py-1 text-xs" onClick={() => resolveConflict('continue')}>Continue</Button>
                </div>
              </div>
            )}
            {pendingFingerprint && <p className="mb-2 text-xs text-green-600 dark:text-green-400">Fingerprint captured (slot {pendingFingerprint.slot_id}, device {pendingFingerprint.device_id}) — will be assigned on Save.{pendingFingerprint.confirmed_flag ? ' (flagged continue)' : ''}</p>}
            <Label htmlFor="edit-rfidCardUid">RFID Card UID</Label>
            <Input id="edit-rfidCardUid" placeholder="Scan card or enter UID" {...editForm.register('rfidCardUid')} />
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">RFID and fingerprint are applied when you press Save. Cancelling scan never cancels member edits. Fingerprint matching is limited to the selected device’s library.</p>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <Button type="button" variant="secondary" onClick={() => { void closeEdit(); }}>Cancel</Button>
            <Button type="submit" disabled={editForm.formState.isSubmitting}>
              {editForm.formState.isSubmitting ? <Spinner /> : 'Save Changes'}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
