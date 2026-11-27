import { Router } from 'express';
import { pool } from '../db/pool.js';
import authRoutes from './auth.routes.js';
import memberRoutes from './members.routes.js';
import planRoutes from './plans.routes.js';
import membershipRoutes from './memberships.routes.js';
import paymentRoutes from './payments.routes.js';
import attendanceRoutes from './attendance.routes.js';
import statsRoutes from './stats.routes.js';
import usersRoutes from './users.routes.js';
import expensesRoutes from './expenses.routes.js';
import payrollRoutes from './payroll.routes.js';
import equipmentRoutes from './equipment.routes.js';
import transactionsRoutes from './transactions.routes.js';
import deviceRoutes from './device.routes.js';
import devicesRoutes from './devices.routes.js';
import scanSessionsRoutes from './scanSessions.routes.js';
import enrollmentsRoutes from './enrollments.routes.js';
import adminAuthRoutes from './adminAuth.routes.js';
import adminRoutes from './admin.routes.js';
import platformRoutes from './platform.routes.js';
import serviceBillingRoutes from './serviceBilling.routes.js';
import serviceStatusRoutes from './serviceStatus.routes.js';
import auditLogsRoutes from './auditLogs.routes.js';

const router = Router();

router.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', db: 'up' });
  } catch {
    res.json({ status: 'ok', db: 'unreachable' });
  }
});

router.use('/auth', authRoutes);
router.use('/members', memberRoutes);
router.use('/plans', planRoutes);
router.use('/memberships', membershipRoutes);
router.use('/payments', paymentRoutes);
router.use('/attendance', attendanceRoutes);
router.use('/stats', statsRoutes);
router.use('/users', usersRoutes);
router.use('/expenses', expensesRoutes);
router.use('/payroll', payrollRoutes);
router.use('/equipment', equipmentRoutes);
router.use('/transactions', transactionsRoutes);
router.use('/device', deviceRoutes);
router.use('/devices', devicesRoutes);
router.use('/scan-sessions', scanSessionsRoutes);
router.use('/enrollments', enrollmentsRoutes);
router.use('/admin/auth', adminAuthRoutes);
router.use('/admin/platform', platformRoutes);
router.use('/admin/billing', serviceBillingRoutes);
router.use('/admin', adminRoutes);
router.use('/service-status', serviceStatusRoutes);
router.use('/audit-logs', auditLogsRoutes);

export default router;
