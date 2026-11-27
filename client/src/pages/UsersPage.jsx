import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import toast from 'react-hot-toast';
import { format, parseISO } from 'date-fns';
import { Plus, Pencil, UserX } from 'lucide-react';
import { api, apiErrorMessage } from '../lib/api.js';
import { Badge, Button, Card, FieldError, Input, Label, Modal, PageHeader, Select, Spinner } from '../components/ui.jsx';

const ROLES = ['owner', 'receptionist', 'trainer'];
const ROLE_BADGE = { owner: 'indigo', receptionist: 'green', trainer: 'amber' };

const createSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email(),
  phone: z.string().max(20).optional(),
  role: z.enum(ROLES),
  password: z.string().min(8).max(72),
});

const editSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  phone: z.string().max(20).optional(),
  role: z.enum(ROLES).optional(),
  password: z.string().optional(),
}).refine((v) => !v.password || v.password.length >= 8, { path: ['password'], message: 'Password must be at least 8 characters' });

export default function UsersPage() {
  const [users, setUsers] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState(null);

  const createForm = useForm({ resolver: zodResolver(createSchema), defaultValues: { role: 'staff' } });
  const editForm = useForm({ resolver: zodResolver(editSchema) });

  const load = useCallback(async () => {
    try {
      const res = await api.get('/users');
      setUsers(res.data.users);
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const onCreate = async (values) => {
    try {
      await api.post('/users', values);
      toast.success('User created');
      setCreateOpen(false);
      createForm.reset({ role: 'staff' });
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  const openEdit = (u) => {
    setEditing(u);
    editForm.reset({ name: u.name, phone: u.phone ?? '', role: u.role_name, password: '' });
  };

  const onEdit = async (values) => {
    try {
      const payload = { ...values };
      const passwordReset = Boolean(payload.password);
      if (!payload.password) delete payload.password;
      await api.patch(`/users/${editing.user_id}`, payload);
      toast.success(passwordReset ? 'User updated; they must change password on next login' : 'User updated');
      setEditing(null);
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  const deactivate = async (u) => {
    if (!window.confirm(`Deactivate ${u.name}? They will no longer be able to log in.`)) return;
    try {
      await api.delete(`/users/${u.user_id}`);
      toast.success('User deactivated');
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  return (
    <>
      <PageHeader
        title="Staff management"
        subtitle={users ? `${users.length} users` : undefined}
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus size={16} /> Add user
          </Button>
        }
      />

      <Card className="p-0">
        {!users ? (
          <div className="flex justify-center py-16"><Spinner /></div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800">
                <th className="px-5 py-3">Name</th>
                <th className="px-5 py-3">Email</th>
                <th className="px-5 py-3">Phone</th>
                <th className="px-5 py-3">Role</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.user_id} className="table-row-hover">
                  <td className="px-5 py-3 font-medium dark:text-white">{u.name}</td>
                  <td className="px-5 py-3 text-slate-600 dark:text-slate-400">{u.email}</td>
                  <td className="px-5 py-3 text-slate-600 dark:text-slate-400">{u.phone ?? '—'}</td>
                  <td className="px-5 py-3"><Badge color={ROLE_BADGE[u.role_name]}>{u.role_name}</Badge></td>
                  <td className="px-5 py-3">
                    <Badge color={u.is_active ? 'green' : 'red'}>{u.is_active ? 'active' : 'inactive'}</Badge>
                  </td>
                  <td className="px-5 py-3">
                    <div className="flex justify-end gap-1.5">
                      <Button variant="secondary" className="!px-2 !py-1.5" onClick={() => openEdit(u)}>
                        <Pencil size={14} />
                      </Button>
                      <Button variant="danger" className="!px-2 !py-1.5" onClick={() => deactivate(u)}>
                        <UserX size={14} />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Add user">
        <form onSubmit={createForm.handleSubmit(onCreate)} className="space-y-3">
          <div>
            <Label>Name *</Label>
            <Input {...createForm.register('name')} />
            <FieldError message={createForm.formState.errors.name?.message} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Email *</Label>
              <Input type="email" {...createForm.register('email')} />
              <FieldError message={createForm.formState.errors.email?.message} />
            </div>
            <div>
              <Label>Phone</Label>
              <Input {...createForm.register('phone')} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Role *</Label>
              <Select {...createForm.register('role')}>
                {ROLES.map((r) => <option key={r} value={r}>{r.charAt(0).toUpperCase() + r.slice(1)}</option>)}
              </Select>
            </div>
            <div>
              <Label>Password *</Label>
              <Input type="password" {...createForm.register('password')} />
              <FieldError message={createForm.formState.errors.password?.message} />
            </div>
          </div>
          <Button type="submit" className="w-full" disabled={createForm.formState.isSubmitting}>
            {createForm.formState.isSubmitting ? <Spinner /> : 'Create user'}
          </Button>
        </form>
      </Modal>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={`Edit — ${editing?.name ?? ''}`}>
        <form onSubmit={editForm.handleSubmit(onEdit)} className="space-y-3">
          <div>
            <Label>Name</Label>
            <Input {...editForm.register('name')} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Phone</Label>
              <Input {...editForm.register('phone')} />
            </div>
            <div>
              <Label>Role</Label>
              <Select {...editForm.register('role')}>
                {ROLES.map((r) => <option key={r} value={r}>{r.charAt(0).toUpperCase() + r.slice(1)}</option>)}
              </Select>
            </div>
          </div>
          {editing?.role_name !== 'owner' && (
            <div>
              <Label>Reset password (optional)</Label>
              <Input type="password" placeholder="Leave blank to keep current password" {...editForm.register('password')} />
              <FieldError message={editForm.formState.errors.password?.message} />
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">If set, the user must change this password on next login.</p>
            </div>
          )}
          <Button type="submit" className="w-full" disabled={editForm.formState.isSubmitting}>
            {editForm.formState.isSubmitting ? <Spinner /> : 'Save changes'}
          </Button>
        </form>
      </Modal>
    </>
  );
}
