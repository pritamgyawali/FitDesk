import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../context/AuthContext.jsx';

export default function ServiceStatusBanner() {
  const { user } = useAuth();
  const [status, setStatus] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api.get('/service-status').then((res) => { if (!cancelled) setStatus(res.data.status); }).catch(() => {});
    return () => { cancelled = true; };
  }, [user?.user_id]);

  if (!status?.showBanner) return null;
  const msg = status.message || 'Service fee is due. Please review your billing status.';
  return (
    <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
      {msg}
    </div>
  );
}