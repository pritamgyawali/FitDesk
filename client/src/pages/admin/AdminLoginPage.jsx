import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAdminAuth } from '../../context/AdminAuthContext.jsx';
import { apiErrorMessage } from '../../lib/api.js';
import { Button, Card, Input, Label, Spinner } from '../../components/ui.jsx';

export default function AdminLoginPage() {
  const { admin, loading, login } = useAdminAuth();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (loading) return <div className="flex min-h-screen items-center justify-center"><Spinner /></div>;
  if (admin) return <Navigate to="/admin" replace />;

  const onSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await login(email, password, totp || undefined);
      nav('/admin', { replace: true });
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally { setSubmitting(false); }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4 dark:bg-slate-950">
      <Card className="w-full max-w-md">
        <h1 className="mb-1 text-xl font-semibold dark:text-white">Admin sign in</h1>
        <p className="mb-6 text-sm text-slate-500 dark:text-slate-400">Franchise/platform admin access</p>
        <form onSubmit={onSubmit} className="space-y-3">
          <div><Label>Email</Label><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
          <div><Label>Password</Label><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></div>
          <div><Label>2FA code (if enabled)</Label><Input value={totp} onChange={(e) => setTotp(e.target.value)} placeholder="123456" /></div>
          <Button type="submit" className="w-full" disabled={submitting}>{submitting ? <Spinner /> : 'Sign in'}</Button>
        </form>
      </Card>
    </div>
  );
}