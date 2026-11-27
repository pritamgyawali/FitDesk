import { useState } from 'react';
import toast from 'react-hot-toast';
import { adminApi } from '../../lib/adminApi.js';
import { apiErrorMessage } from '../../lib/api.js';
import { useAdminAuth } from '../../context/AdminAuthContext.jsx';
import { Button, Card, Input, Label, Spinner } from '../../components/ui.jsx';

export default function AdminChangePasswordPage() {
  const { refresh, logout } = useAdminAuth();
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [loading, setLoading] = useState(false);

  const onSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      await adminApi.post('/admin/auth/change-password', { currentPassword, newPassword });
      toast.success('Password changed');
      await refresh();
    } catch (err) { toast.error(apiErrorMessage(err)); }
    finally { setLoading(false); }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4 dark:bg-slate-950">
      <Card className="w-full max-w-md">
        <h1 className="mb-4 text-xl font-semibold dark:text-white">Change admin password</h1>
        <form onSubmit={onSubmit} className="space-y-3">
          <div><Label>Current password</Label><Input type="password" value={currentPassword} onChange={(e) => setCurrent(e.target.value)} required /></div>
          <div><Label>New password</Label><Input type="password" value={newPassword} onChange={(e) => setNew(e.target.value)} required minLength={8} /></div>
          <Button type="submit" className="w-full" disabled={loading}>{loading ? <Spinner /> : 'Change password'}</Button>
        </form>
        <div className="mt-4"><Button variant="secondary" onClick={logout}>Logout</Button></div>
      </Card>
    </div>
  );
}