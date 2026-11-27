import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { adminApi, getAdminGymId } from '../../lib/adminApi.js';
import { apiErrorMessage } from '../../lib/api.js';
import { Card, PageHeader, Spinner } from '../../components/ui.jsx';

export default function AdminOverviewPage() {
  const [data, setData] = useState(null);
  const gymId = getAdminGymId();
  useEffect(() => {
    if (!gymId) return;
    adminApi.get('/admin/overview').then((res) => setData(res.data.overview)).catch((err) => toast.error(apiErrorMessage(err)));
  }, [gymId]);
  if (!gymId) return <Card>Select a gym to view overview.</Card>;
  if (!data) return <div className="flex justify-center py-16"><Spinner /></div>;
  const cards = [
    ['Active members', data.activeMembers],
    ["Today's attendance", data.todayAttendance],
    ['Expiring soon', data.expiringSoon],
    ['Devices online', `${data.devicesOnline} / ${data.devicesTotal}`],
  ];
  return (
    <>
      <PageHeader title="Overview" subtitle="Gym summary" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(([label, value]) => (
          <Card key={label}><p className="text-xs uppercase tracking-wide text-slate-400">{label}</p><p className="mt-1 text-2xl font-semibold dark:text-white">{value}</p></Card>
        ))}
      </div>
    </>
  );
}