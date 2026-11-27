import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import toast from 'react-hot-toast';
import { Plus } from 'lucide-react';
import { api, apiErrorMessage } from '../lib/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Button, Card, FieldError, Input, Label, Modal, PageHeader, Spinner } from '../components/ui.jsx';

const planSchema = z.object({
  name: z.string().min(1, 'Required'),
  durationDays: z.coerce.number().int().min(1, 'At least 1 day'),
  price: z.coerce.number().min(0, 'Cannot be negative'),
});

function durationLabel(days) {
  if (days % 365 === 0) return `${days / 365} year${days > 365 ? 's' : ''}`;
  if (days % 30 === 0) return `${days / 30} month${days > 30 ? 's' : ''}`;
  return `${days} days`;
}

export default function PlansPage() {
  const { user } = useAuth();
  const canManage = ['owner', 'receptionist'].includes(user?.role_name);
  const [plans, setPlans] = useState(null);
  const [editing, setEditing] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const createForm = useForm({ resolver: zodResolver(planSchema) });
  const editForm = useForm({ resolver: zodResolver(planSchema) });

  const load = useCallback(async () => {
    try { const res = await api.get('/plans'); setPlans(res.data.plans); } catch (err) { toast.error(apiErrorMessage(err)); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const onCreate = async (values) => {
    try { await api.post('/plans', values); toast.success('Plan created'); setCreateOpen(false); createForm.reset(); load(); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  };

  const openEdit = (plan) => { setEditing(plan); editForm.reset({ name: plan.name, price: plan.price, durationDays: plan.duration_days }); };
  const onEdit = async (values) => {
    try { await api.patch(`/plans/${editing.plan_id}`, values); toast.success('Plan updated'); setEditing(null); load(); }
    catch (err) { toast.error(apiErrorMessage(err)); }
  };

  return (
    <>
      <PageHeader title="Membership plans"
        actions={canManage && <Button onClick={() => setCreateOpen(true)}><Plus size={16} /> New plan</Button>}
      />
      {!plans ? <div className="flex justify-center pt-20"><Spinner className="h-8 w-8" /></div> : plans.length === 0 ? <Card className="text-center text-slate-400">No plans yet.</Card> : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {plans.map((plan) => (
            <Card key={plan.plan_id}>
              <h3 className="font-semibold dark:text-white">{plan.name}</h3>
              <p className="mt-1 text-2xl font-bold dark:text-white">Rs. {Number(plan.price).toLocaleString()}<span className="ml-1 text-sm font-normal text-slate-400">/ {durationLabel(plan.duration_days)}</span></p>
              {canManage && <Button variant="secondary" className="mt-3" onClick={() => openEdit(plan)}>Edit</Button>}
            </Card>
          ))}
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="New plan">
        <form onSubmit={createForm.handleSubmit(onCreate)} className="space-y-3">
          <div><Label>Name *</Label><Input placeholder="e.g. Monthly" {...createForm.register('name')} /><FieldError message={createForm.formState.errors.name?.message} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Duration (days) *</Label><Input type="number" min="1" {...createForm.register('durationDays')} /><FieldError message={createForm.formState.errors.durationDays?.message} /></div>
            <div><Label>Price (NPR) *</Label><Input type="number" min="0" step="0.01" {...createForm.register('price')} /><FieldError message={createForm.formState.errors.price?.message} /></div>
          </div>
          <Button type="submit" className="w-full" disabled={createForm.formState.isSubmitting}>{createForm.formState.isSubmitting ? <Spinner /> : 'Create plan'}</Button>
        </form>
      </Modal>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={`Edit — ${editing?.name ?? ''}`}>
        <form onSubmit={editForm.handleSubmit(onEdit)} className="space-y-3">
          <div><Label>Name *</Label><Input {...editForm.register('name')} /><FieldError message={editForm.formState.errors.name?.message} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Duration (days) *</Label><Input type="number" min="1" {...editForm.register('durationDays')} /><FieldError message={editForm.formState.errors.durationDays?.message} /></div>
            <div><Label>Price (NPR) *</Label><Input type="number" min="0" step="0.01" {...editForm.register('price')} /><FieldError message={editForm.formState.errors.price?.message} /></div>
          </div>
          <Button type="submit" className="w-full" disabled={editForm.formState.isSubmitting}>{editForm.formState.isSubmitting ? <Spinner /> : 'Save changes'}</Button>
        </form>
      </Modal>
    </>
  );
}
