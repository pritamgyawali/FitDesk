import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAdminAuth } from '../../context/AdminAuthContext.jsx';
import { Spinner } from '../../components/ui.jsx';

export default function AdminGate() {
  const { admin, loading } = useAdminAuth();
  const loc = useLocation();
  if (loading) return <div className="flex min-h-screen items-center justify-center"><Spinner /></div>;
  if (!admin) return <Navigate to="/admin/login" replace />;
  if (!admin.twofa_enabled) {
    if (loc.pathname !== '/admin/2fa-setup') return <Navigate to="/admin/2fa-setup" replace />;
  } else if (admin.must_change_password) {
    if (loc.pathname !== '/admin/change-password') return <Navigate to="/admin/change-password" replace />;
  }
  return <Outlet />;
}