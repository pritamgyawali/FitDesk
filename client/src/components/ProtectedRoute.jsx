import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { Spinner } from './ui.jsx';

const ROUTE_ACTIONS = {
  '/': null,
  '/members': 'members.view',
  '/memberships': 'memberships.view',
  '/attendance': 'attendance.view',
  '/payments': 'payments.view',
  '/expenses': 'expenses.view',
  '/payroll': 'salary.view',
  '/equipment': 'equipment.manage',
  '/transactions': 'billing.view',
  '/devices': 'devices.view',
  '/plans': 'plans.view',
  '/users': 'users.view',
  '/audit-logs': 'audit.view',
};

function NotAllowed() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center">
      <div className="text-center">
        <h1 className="text-xl font-semibold text-slate-800 dark:text-slate-100">Not allowed</h1>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">You do not have permission to access this page.</p>
      </div>
    </div>
  );
}

export default function ProtectedRoute({ children, roles, permission, action }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 dark:bg-slate-900">
        <Spinner className="h-8 w-8" />
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;

  const allowedActions = user.allowedActions;
  const requiredAction = action ?? ROUTE_ACTIONS[location.pathname];

  if (Array.isArray(allowedActions)) {
    if (requiredAction && !allowedActions.includes(requiredAction)) return <NotAllowed />;
    if (permission && !(user.permissions ?? []).includes(permission)) return <NotAllowed />;
    return children;
  }

  if (permission) {
    if (!(user.permissions ?? []).includes(permission)) return <NotAllowed />;
    return children;
  }

  const allowed = roles;
  if (allowed && !allowed.includes(user.role_name)) return <NotAllowed />;
  return children;
}
