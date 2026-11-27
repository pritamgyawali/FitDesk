import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { LayoutDashboard, Users, Layers, LogOut, Dumbbell, BadgeCheck, Wallet, ScanLine, Shield, Sun, Moon, Receipt, Banknote, Wrench, ArrowLeftRight, Router, ScrollText } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext.jsx';
import { useTheme } from '../context/ThemeContext.jsx';
import ServiceStatusBanner from '../components/ServiceStatusBanner.jsx';

const NAV_CONFIG = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true, action: null },
  { to: '/members', label: 'Members', icon: Users, action: 'members.view' },
  { to: '/memberships', label: 'Memberships', icon: BadgeCheck, action: 'memberships.view' },
  { to: '/attendance', label: 'Attendance', icon: ScanLine, action: 'attendance.view' },
  { to: '/payments', label: 'Payments', icon: Wallet, action: 'payments.view' },
  { to: '/expenses', label: 'Expenses', icon: Receipt, action: 'expenses.view' },
  { to: '/payroll', label: 'Payroll', icon: Banknote, action: 'salary.view' },
  { to: '/equipment', label: 'Equipment', icon: Wrench, permission: 'equipment.manage' },
  { to: '/transactions', label: 'Transactions', icon: ArrowLeftRight, action: 'billing.view' },
  { to: '/devices', label: 'Devices', icon: Router, action: 'devices.view' },
  { to: '/plans', label: 'Plans', icon: Layers, action: 'plans.view' },
  { to: '/users', label: 'Users', icon: Shield, action: 'users.view' },
  { to: '/audit-logs', label: 'Audit Log', icon: ScrollText, action: 'audit.view' },
];

const ROLE_LABELS = { owner: 'Owner', receptionist: 'Receptionist', trainer: 'Trainer' };
const ROLE_COLORS = {
  owner: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300',
  receptionist: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
  trainer: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
};

export default function DashboardLayout() {
  const { user, logout } = useAuth();
  const { dark, toggle } = useTheme();
  const navigate = useNavigate();

  const navItems = NAV_CONFIG.filter((item) => {
    const allowedActions = user?.allowedActions;
    if (Array.isArray(allowedActions)) {
      if (item.action === null) return true;
      if (item.action) return allowedActions.includes(item.action);
      if (item.permission) return (user?.permissions ?? []).includes(item.permission);
      return false;
    }
    if (item.permission) return (user?.permissions ?? []).includes(item.permission);
    return item.roles?.includes(user?.role_name);
  });

  const handleLogout = async () => {
    await logout();
    toast.success('Signed out');
    navigate('/login');
  };

  return (
    <div className="flex min-h-screen">
      <aside className="flex w-56 shrink-0 flex-col border-r border-slate-200 bg-white transition-colors dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2.5 px-5 py-5">
          <Dumbbell className="text-indigo-600 dark:text-indigo-400" size={22} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold dark:text-white">Gym Manager</p>
            <span className={`mt-0.5 inline-block rounded-full px-2 py-px text-[10px] font-semibold uppercase tracking-wider ${ROLE_COLORS[user?.role_name] ?? ''}`}>
              {ROLE_LABELS[user?.role_name] ?? user?.role_name}
            </span>
          </div>
        </div>

        <nav className="flex-1 space-y-1 px-3">
          {navItems.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300'
                    : 'text-slate-600 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-800/50'
                }`
              }
            >
              <Icon size={17} />
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-slate-200 p-3 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <p className="min-w-0 flex-1 truncate px-2 text-sm font-medium dark:text-slate-200">{user?.name}</p>
            <button
              onClick={toggle}
              className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
              title={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {dark ? <Sun size={16} /> : <Moon size={16} />}
            </button>
          </div>
          <button
            onClick={handleLogout}
            className="mt-1 flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-slate-500 transition-colors hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-800/50"
          >
            <LogOut size={16} /> Sign out
          </button>
        </div>
      </aside>

      <main className="flex-1 overflow-x-auto p-8">
        <ServiceStatusBanner />
        <Outlet />
      </main>
    </div>
  );
}
