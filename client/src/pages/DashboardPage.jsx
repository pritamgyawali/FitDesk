import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Users, BadgeCheck, CalendarClock, Wallet, ScanLine, AlertTriangle } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { api, apiErrorMessage } from '../lib/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Card, PageHeader, Spinner, Badge, Input } from '../components/ui.jsx';

const STAT_CARDS = {
  owner: [
    { key: 'totalMembers', label: 'Active members', icon: Users, to: '/members' },
    { key: 'activeSubscriptions', label: 'Active memberships', icon: BadgeCheck, to: '/memberships' },
    { key: 'expiringSoon', label: 'Expiring in 7 days', icon: CalendarClock },
    { key: 'revenueThisMonth', label: 'Revenue', icon: Wallet, to: '/payments', format: 'currency' },
    { key: 'todayCheckIns', label: "Today's check-ins", icon: ScanLine, to: '/attendance' },
  ],
  manager: [
    { key: 'totalMembers', label: 'Active members', icon: Users, to: '/members' },
    { key: 'activeSubscriptions', label: 'Active memberships', icon: BadgeCheck, to: '/memberships' },
    { key: 'revenueThisMonth', label: 'Revenue this month', icon: Wallet, to: '/payments', format: 'currency' },
    { key: 'todayCheckIns', label: "Today's check-ins", icon: ScanLine, to: '/attendance' },
  ],
  staff: [
    { key: 'todayCheckIns', label: "Today's check-ins", icon: ScanLine, to: '/attendance' },
    { key: 'expiringSoon', label: 'Expiring in 7 days', icon: CalendarClock },
  ],
  trainer: [
    { key: 'totalMembers', label: 'Active members', icon: Users, to: '/members' },
  ],
};

export default function DashboardPage() {
  const { user } = useAuth();
  const [stats, setStats] = useState(null);
  const [error, setError] = useState(null);
  const [serviceStatus, setServiceStatus] = useState(null);

  useEffect(() => {
    api.get('/stats').then((res) => setStats(res.data)).catch((err) => setError(apiErrorMessage(err)));
  }, []);

  useEffect(() => {
    if (user?.role_name === 'owner') {
      api.get('/service-status').then((res) => setServiceStatus(res.data.status)).catch(() => {});
    }
  }, [user?.role_name]);

  if (error) return <p className="text-sm text-red-500">{error}</p>;
  if (!stats)
    return (
      <div className="flex justify-center pt-20">
        <Spinner className="h-8 w-8" />
      </div>
    );

  const cards = STAT_CARDS[user?.role_name] ?? STAT_CARDS.staff;
  const greeting = { owner: 'Welcome back', receptionist: 'Ready for the day', trainer: 'Let\'s train' };

  return (
    <>
      <PageHeader
        title={`${greeting[user?.role_name] ?? 'Hello'}, ${user?.name?.split(' ')[0] ?? ''}`}
        subtitle={`Overview for ${stats.month}`}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
        {cards.map(({ key, label, icon: Icon, to, format: fmt }) => (
          <Card key={key}>
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-slate-500 dark:text-slate-400">{label}</p>
              <Icon size={18} className="text-indigo-500 dark:text-indigo-400" />
            </div>
            <p className="mt-2 text-3xl font-bold dark:text-white">
              {fmt === 'currency' ? `Rs. ${Number(stats[key]).toLocaleString()}` : stats[key]}
            </p>
            {to && (
              <Link to={to} className="mt-1 inline-block text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
                View all →
              </Link>
            )}
          </Card>
        ))}
      </div>

      {user?.role_name === 'owner' && serviceStatus && (
        <Card className="mt-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium dark:text-white">Service subscription</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Service active until {String(serviceStatus.paidUntil || '').slice(0,10)} ({serviceStatus.daysLeft} days left) · {serviceStatus.state}
              </p>
            </div>
            <Badge color={serviceStatus.state === 'active' ? 'green' : serviceStatus.state === 'due_soon' ? 'amber' : 'red'}>{serviceStatus.state}</Badge>
          </div>
          {Array.isArray(serviceStatus.invoices) && (
            <div className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800">
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-400">Invoices</p>
              {serviceStatus.invoices.length === 0 ? <p className="text-xs text-slate-400">No invoices</p> : serviceStatus.invoices.slice(0,5).map((inv) => (
                <div key={inv.invoice_id} className="flex justify-between text-xs text-slate-600 dark:text-slate-300"><span>#{inv.invoice_id} {String(inv.period_end).slice(0,10)} <Link to={`/service-invoice/${inv.invoice_id}/print`} className="text-indigo-600 hover:underline dark:text-indigo-400">Print</Link></span><span>NPR {inv.total} · {inv.status}</span></div>
              ))}
            </div>
          )}
        </Card>
      )}

      {user?.role_name === 'receptionist' && (
        <Card className="mt-6">
          <div className="flex items-center gap-3">
            <AlertTriangle size={20} className="text-amber-500" />
            <div>
              <p className="text-sm font-medium dark:text-white">Quick check-in</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">Go to Attendance to scan member cards or type IDs.</p>
            </div>
            <Link to="/attendance" className="ml-auto">
              <span className="text-sm font-medium text-indigo-600 hover:underline dark:text-indigo-400">Open →</span>
            </Link>
          </div>
        </Card>
      )}
    </>
  );
}
