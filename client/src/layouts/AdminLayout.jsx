import { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAdminAuth } from '../context/AdminAuthContext.jsx';
import { adminApi, getAdminGymId, setAdminGymId } from '../lib/adminApi.js';
import { apiErrorMessage } from '../lib/api.js';
import { Button, Select, Spinner } from '../components/ui.jsx';

const nav = [
  { to: '/admin', label: 'Overview', end: true },
  { to: '/admin/users', label: 'Users' },
  { to: '/admin/devices', label: 'Devices' },
  { to: '/admin/members', label: 'Members' },
  { to: '/admin/memberships', label: 'Memberships' },
  { to: '/admin/payments', label: 'Payments' },
  { to: '/admin/attendance', label: 'Attendance' },
  { to: '/admin/audit-logs', label: 'Audit Log' },
  { to: '/admin/admins', label: 'Admins' },
];

export default function AdminLayout() {
  const { admin, logout } = useAdminAuth();
  const navigate = useNavigate();
  const [gyms, setGyms] = useState([]);
  const [gymId, setGymId] = useState(getAdminGymId() || '');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    adminApi.get('/admin/gyms')
      .then((res) => {
        setGyms(res.data.gyms || []);
        const current = getAdminGymId();
        const valid = res.data.gyms?.some((g) => String(g.gym_id) === String(current));
        if (!valid && res.data.gyms?.[0]) {
          setAdminGymId(res.data.gyms[0].gym_id);
          setGymId(String(res.data.gyms[0].gym_id));
        }
      })
      .catch((err) => toast.error(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  const onGymChange = (e) => {
    const id = e.target.value;
    setGymId(id);
    setAdminGymId(id);
    navigate('/admin');
  };

  if (loading) return <div className="flex min-h-screen items-center justify-center"><Spinner /></div>;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      <header className="border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3">
          <div className="font-semibold dark:text-white">Admin Console</div>
          <div className="text-xs text-slate-500 dark:text-slate-400">{admin?.email} ({admin?.admin_type})</div>
          <div className="ml-auto flex items-center gap-2">
            <Select value={gymId} onChange={onGymChange} className="w-64">
              <option value="">Select gym</option>
              {gyms.map((g) => <option key={g.gym_id} value={g.gym_id}>{g.name} ({g.slug})</option>)}
            </Select>
            <Button variant="secondary" onClick={logout}>Logout</Button>
          </div>
        </div>
        <nav className="mx-auto mt-3 flex max-w-7xl flex-wrap gap-2 text-sm">
          {nav.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `rounded px-2 py-1 ${isActive ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}>{n.label}</NavLink>
          ))}
          {admin?.admin_type === 'platform' && <NavLink to="/admin/platform" className={({ isActive }) => `rounded px-2 py-1 ${isActive ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}>Platform</NavLink>}
          {admin?.admin_type === 'platform' && <NavLink to="/admin/billing" className={({ isActive }) => `rounded px-2 py-1 ${isActive ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}>Billing</NavLink>}
        </nav>
      </header>
      <main className="mx-auto max-w-7xl p-4"><Outlet context={{ gyms, gymId }} /></main>
    </div>
  );
}