import { useState } from 'react';
import QRCode from 'qrcode';
import toast from 'react-hot-toast';
import { adminApi } from '../../lib/adminApi.js';
import { apiErrorMessage } from '../../lib/api.js';
import { useAdminAuth } from '../../context/AdminAuthContext.jsx';
import { Button, Card, Input, Label, Spinner } from '../../components/ui.jsx';

export default function Admin2FASetupPage() {
  const { refresh, logout } = useAdminAuth();
  const [setup, setSetup] = useState(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(false);

  const start = async () => {
    setLoading(true);
    try {
      const res = await adminApi.post('/admin/auth/2fa/setup');
      setSetup(res.data);
      const url = await QRCode.toDataURL(res.data.otpauthUrl, { margin: 1, width: 220 });
      setQrDataUrl(url);
    } catch (err) { toast.error(apiErrorMessage(err)); }
    finally { setLoading(false); }
  };

  const enable = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      await adminApi.post('/admin/auth/2fa/enable', { token });
      toast.success('2FA enabled');
      await refresh();
    } catch (err) { toast.error(apiErrorMessage(err)); }
    finally { setLoading(false); }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4 dark:bg-slate-950">
      <Card className="w-full max-w-lg">
        <h1 className="mb-1 text-xl font-semibold dark:text-white">Set up two-factor authentication</h1>
        <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
          Admin accounts require 2FA. Scan the QR code with an authenticator app (Google Authenticator, Authy, 1Password, etc.), then enter the 6-digit code.
        </p>
        {!setup ? (
          <Button onClick={start} disabled={loading}>{loading ? <Spinner /> : 'Generate 2FA secret'}</Button>
        ) : (
          <div className="space-y-4">
            {qrDataUrl && (
              <div className="flex justify-center">
                <img src={qrDataUrl} alt="2FA QR code" className="rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-700" />
              </div>
            )}
            <div>
              <Label>Manual secret key (if you can&apos;t scan)</Label>
              <code className="block break-all rounded bg-slate-100 p-2 text-xs dark:bg-slate-900 dark:text-slate-200">{setup.secret}</code>
            </div>
            <form onSubmit={enable} className="space-y-3">
              <div>
                <Label>6-digit code from authenticator</Label>
                <Input value={token} onChange={(e) => setToken(e.target.value)} inputMode="numeric" autoComplete="one-time-code" placeholder="123456" required />
              </div>
              <Button type="submit" disabled={loading}>{loading ? <Spinner /> : 'Enable 2FA'}</Button>
            </form>
          </div>
        )}
        <div className="mt-4"><Button variant="secondary" onClick={logout}>Logout</Button></div>
      </Card>
    </div>
  );
}