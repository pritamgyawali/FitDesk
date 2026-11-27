import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import toast from 'react-hot-toast';
import { format, parseISO, isBefore, addDays } from 'date-fns';
import { Plus, Wrench } from 'lucide-react';
import { api, apiErrorMessage } from '../lib/api.js';
import { Badge, Button, Card, Input, Label, Modal, PageHeader, Select, Spinner } from '../components/ui.jsx';

function dueBadge(dateStr) {
  if (!dateStr) return <Badge color="slate">no schedule</Badge>;
  const due = parseISO(dateStr);
  const today = new Date();
  if (isBefore(due, today)) return <Badge color="red">overdue</Badge>;
  if (isBefore(due, addDays(today, 7))) return <Badge color="amber">due soon</Badge>;
  return <Badge color="green">ok</Badge>;
}

export default function EquipmentPage() {
  const [data, setData] = useState(null);
  const [openAdd, setOpenAdd] = useState(false);
  const [maintFor, setMaintFor] = useState(null);
  const [page, setPage] = useState(1);
  const addForm = useForm({ defaultValues: { name: '', category: '', vendor: '', purchaseDate: '', warrantyExpiry: '', status: 'active', location: '', nextServiceDue: '' } });
  const maintForm = useForm({ defaultValues: { maintenanceDate: new Date().toISOString().slice(0, 10), type: 'routine', details: '', performedBy: '', cost: '', nextServiceDue: '' } });

  const load = useCallback(async () => {
    try { const res = await api.get('/equipment', { params: { page, limit: 20 } }); setData(res.data); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  }, [page]);

  useEffect(() => { load(); }, [load]);

  const onAdd = async (values) => {
    try {
      const payload = { ...values };
      ['category', 'vendor', 'purchaseDate', 'warrantyExpiry', 'location', 'nextServiceDue'].forEach((k) => { if (!payload[k]) delete payload[k]; });
      await api.post('/equipment', payload);
      toast.success('Equipment added'); setOpenAdd(false); addForm.reset(); load();
    } catch (err) { toast.error(apiErrorMessage(err)); }
  };

  const onMaint = async (values) => {
    try {
      await api.post('/equipment/maintenance/logs', {
        equipmentId: maintFor.equipment_id,
        maintenanceDate: values.maintenanceDate,
        type: values.type,
        details: values.details || undefined,
        performedBy: values.performedBy || undefined,
        cost: values.cost === '' ? undefined : Number(values.cost),
        nextServiceDue: values.nextServiceDue || undefined,
      });
      toast.success(values.cost && Number(values.cost) > 0 ? 'Maintenance logged and expense recorded' : 'Maintenance logged');
      setMaintFor(null); maintForm.reset({ maintenanceDate: new Date().toISOString().slice(0, 10), type: 'routine', details: '', performedBy: '', cost: '', nextServiceDue: '' }); load();
    } catch (err) { toast.error(apiErrorMessage(err)); }
  };

  const tp = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  return (
    <>
      <PageHeader title="Equipment" subtitle={data ? `${data.total} items` : undefined} actions={<Button onClick={() => setOpenAdd(true)}><Plus size={16} /> Add equipment</Button>} />
      <Card className="p-0">
        {!data ? <div className="flex justify-center py-16"><Spinner /></div> : (
          <table className="w-full text-sm">
            <thead><tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800">
              <th className="px-5 py-3">Name</th><th className="px-5 py-3">Category</th><th className="px-5 py-3">Location</th><th className="px-5 py-3">Status</th><th className="px-5 py-3">Next service</th><th className="px-5 py-3">Flag</th><th className="px-5 py-3" />
            </tr></thead>
            <tbody>
              {data.equipment.length === 0 && <tr><td colSpan={7} className="px-5 py-10 text-center text-slate-400">No equipment recorded</td></tr>}
              {data.equipment.map((e) => (
                <tr key={e.equipment_id} className="table-row-hover">
                  <td className="px-5 py-3 font-medium dark:text-white">{e.name}</td>
                  <td className="px-5 py-3 dark:text-slate-400">{e.category ?? '—'}</td>
                  <td className="px-5 py-3 dark:text-slate-400">{e.location ?? '—'}</td>
                  <td className="px-5 py-3 capitalize dark:text-slate-400">{e.status}</td>
                  <td className="px-5 py-3 dark:text-slate-400">{e.next_service_due ? format(parseISO(e.next_service_due), 'dd MMM yyyy') : '—'}</td>
                  <td className="px-5 py-3">{dueBadge(e.next_service_due)}</td>
                  <td className="px-5 py-3 text-right"><Button variant="secondary" className="!px-2.5 !py-1.5 text-xs" onClick={() => { setMaintFor(e); maintForm.reset({ maintenanceDate: new Date().toISOString().slice(0, 10), type: 'routine', details: '', performedBy: '', cost: '', nextServiceDue: e.next_service_due ?? '' }); }}><Wrench size={13} /> Log maintenance</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {tp > 1 && <div className="mt-4 flex items-center justify-end gap-2 text-sm"><Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-slate-500 dark:text-slate-400">Page {page} of {tp}</span><Button variant="secondary" disabled={page >= tp} onClick={() => setPage(page + 1)}>Next</Button></div>}

      <Modal open={openAdd} onClose={() => setOpenAdd(false)} title="Add equipment">
        <form onSubmit={addForm.handleSubmit(onAdd)} className="space-y-3">
          <div><Label>Name *</Label><Input {...addForm.register('name')} required /></div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Category</Label><Input {...addForm.register('category')} /></div>
            <div><Label>Location</Label><Input {...addForm.register('location')} /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Status</Label><Select {...addForm.register('status')}><option value="active">active</option><option value="maintenance">maintenance</option><option value="retired">retired</option></Select></div>
            <div><Label>Next service due</Label><Input type="date" {...addForm.register('nextServiceDue')} /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Purchase date</Label><Input type="date" {...addForm.register('purchaseDate')} /></div>
            <div><Label>Warranty expiry</Label><Input type="date" {...addForm.register('warrantyExpiry')} /></div>
          </div>
          <div><Label>Vendor</Label><Input {...addForm.register('vendor')} /></div>
          <Button type="submit" className="w-full" disabled={addForm.formState.isSubmitting}>{addForm.formState.isSubmitting ? <Spinner /> : 'Add equipment'}</Button>
        </form>
      </Modal>

      <Modal open={!!maintFor} onClose={() => setMaintFor(null)} title={`Log maintenance — ${maintFor?.name ?? ''}`}>
        <form onSubmit={maintForm.handleSubmit(onMaint)} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Maintenance date *</Label><Input type="date" {...maintForm.register('maintenanceDate')} required /></div>
            <div><Label>Type *</Label><Select {...maintForm.register('type')}><option value="routine">routine</option><option value="repair">repair</option><option value="inspection">inspection</option><option value="cleaning">cleaning</option><option value="other">other</option></Select></div>
          </div>
          <div><Label>Performed by</Label><Input {...maintForm.register('performedBy')} /></div>
          <div><Label>Details</Label><Input {...maintForm.register('details')} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Cost (NPR)</Label><Input type="number" min="0" step="0.01" {...maintForm.register('cost')} placeholder="Auto-recorded as expense" /></div>
            <div><Label>Next service due</Label><Input type="date" {...maintForm.register('nextServiceDue')} /></div>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">If cost is entered, it is automatically recorded in Expenses as maintenance.</p>
          <Button type="submit" className="w-full" disabled={maintForm.formState.isSubmitting}>{maintForm.formState.isSubmitting ? <Spinner /> : 'Log maintenance'}</Button>
        </form>
      </Modal>
    </>
  );
}