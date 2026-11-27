import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './context/AuthContext.jsx';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import LoginPage from './pages/LoginPage.jsx';
import ChangePasswordPage from './pages/ChangePasswordPage.jsx';
import DashboardLayout from './layouts/DashboardLayout.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import MembersPage from './pages/MembersPage.jsx';
import PlansPage from './pages/PlansPage.jsx';
import MembershipsPage from './pages/MembershipsPage.jsx';
import PaymentsPage from './pages/PaymentsPage.jsx';
import AttendancePage from './pages/AttendancePage.jsx';
import UsersPage from './pages/UsersPage.jsx';
import ExpensesPage from './pages/ExpensesPage.jsx';
import PayrollPage from './pages/PayrollPage.jsx';
import EquipmentPage from './pages/EquipmentPage.jsx';
import TransactionsPage from './pages/TransactionsPage.jsx';
import DevicesPage from './pages/DevicesPage.jsx';
import { AdminAuthProvider } from './context/AdminAuthContext.jsx';
import AdminGate from './pages/admin/AdminGate.jsx';
import AdminLoginPage from './pages/admin/AdminLoginPage.jsx';
import Admin2FASetupPage from './pages/admin/Admin2FASetupPage.jsx';
import AdminChangePasswordPage from './pages/admin/AdminChangePasswordPage.jsx';
import AdminLayout from './layouts/AdminLayout.jsx';
import AdminOverviewPage from './pages/admin/AdminOverviewPage.jsx';
import AdminUsersPage from './pages/admin/AdminUsersPage.jsx';
import AdminDevicesPage from './pages/admin/AdminDevicesPage.jsx';
import AdminReadonlyPage from './pages/admin/AdminReadonlyPage.jsx';
import AdminAdminsPage from './pages/admin/AdminAdminsPage.jsx';
import AdminPlatformPage from './pages/admin/AdminPlatformPage.jsx';
import AdminBillingPage from './pages/admin/AdminBillingPage.jsx';
import ServiceInvoicePrintPage from './pages/ServiceInvoicePrintPage.jsx';
import AuditLogPage from './pages/AuditLogPage.jsx';

export default function App() {
  const { user } = useAuth();

  if (user?.must_change_password) {
    return (
      <Routes>
        <Route path="/change-password" element={<ChangePasswordPage />} />
        <Route path="*" element={<Navigate to="/change-password" replace />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route
        element={
          <ProtectedRoute>
            <DashboardLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="/members" element={<ProtectedRoute roles={['owner', 'receptionist', 'trainer']}><MembersPage /></ProtectedRoute>} />
        <Route path="/memberships" element={<ProtectedRoute roles={['owner', 'receptionist']}><MembershipsPage /></ProtectedRoute>} />
        <Route path="/attendance" element={<ProtectedRoute roles={['owner', 'receptionist']}><AttendancePage /></ProtectedRoute>} />
        <Route path="/payments" element={<ProtectedRoute roles={['owner', 'receptionist']}><PaymentsPage /></ProtectedRoute>} />
        <Route path="/expenses" element={<ProtectedRoute permission="expenses.manage"><ExpensesPage /></ProtectedRoute>} />
        <Route path="/payroll" element={<ProtectedRoute permission="payroll.manage"><PayrollPage /></ProtectedRoute>} />
        <Route path="/equipment" element={<ProtectedRoute permission="equipment.manage"><EquipmentPage /></ProtectedRoute>} />
        <Route path="/transactions" element={<ProtectedRoute roles={['owner']}><TransactionsPage /></ProtectedRoute>} />
        <Route path="/devices" element={<ProtectedRoute roles={['owner']}><DevicesPage /></ProtectedRoute>} />
        <Route path="/plans" element={<ProtectedRoute roles={['owner', 'receptionist']}><PlansPage /></ProtectedRoute>} />
        <Route path="/users" element={<ProtectedRoute roles={['owner']}><UsersPage /></ProtectedRoute>} />
        <Route path="/audit-logs" element={<ProtectedRoute roles={['owner', 'receptionist']}><AuditLogPage /></ProtectedRoute>} />
        <Route path="/service-invoice/:id/print" element={<ProtectedRoute roles={['owner']}><ServiceInvoicePrintPage /></ProtectedRoute>} />
      </Route>
      <Route path="/admin/login" element={<AdminAuthProvider><AdminLoginPage /></AdminAuthProvider>} />
      <Route path="/admin" element={<AdminAuthProvider><AdminGate /></AdminAuthProvider>}>
        <Route path="2fa-setup" element={<Admin2FASetupPage />} />
        <Route path="change-password" element={<AdminChangePasswordPage />} />
        <Route element={<AdminLayout />}>
          <Route index element={<AdminOverviewPage />} />
          <Route path="users" element={<AdminUsersPage />} />
          <Route path="devices" element={<AdminDevicesPage />} />
          <Route path="members" element={<AdminReadonlyPage title="Members" endpoint="/admin/members" />} />
          <Route path="memberships" element={<AdminReadonlyPage title="Memberships" endpoint="/admin/memberships" />} />
          <Route path="payments" element={<AdminReadonlyPage title="Payments" endpoint="/admin/payments" />} />
          <Route path="attendance" element={<AdminReadonlyPage title="Attendance" endpoint="/admin/attendance" />} />
          <Route path="audit-logs" element={<AdminReadonlyPage title="Gym Audit Log" endpoint="/admin/audit-logs" />} />
          <Route path="admins" element={<AdminAdminsPage />} />
          <Route path="platform" element={<AdminPlatformPage />} />
          <Route path="billing" element={<AdminBillingPage />} />
          <Route path="billing/invoices/:id/print" element={<ServiceInvoicePrintPage />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
