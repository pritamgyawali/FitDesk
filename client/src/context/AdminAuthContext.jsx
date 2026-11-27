import { createContext, useContext, useEffect, useState } from 'react';
import { adminApi, setAdminGymId } from '../lib/adminApi';

const AdminAuthContext = createContext(null);

export function AdminAuthProvider({ children }) {
  const [admin, setAdmin] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    adminApi.get('/admin/auth/me')
      .then((res) => setAdmin(res.data.admin))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const login = async (email, password, totp) => {
    const res = await adminApi.post('/admin/auth/login', { email, password, totp });
    setAdmin(res.data.admin);
    return res.data.admin;
  };
  const logout = async () => {
    try { await adminApi.post('/admin/auth/logout'); }
    finally { setAdmin(null); setAdminGymId(null); }
  };
  const refresh = async () => {
    const res = await adminApi.get('/admin/auth/me');
    setAdmin(res.data.admin);
    return res.data.admin;
  };

  return (
    <AdminAuthContext.Provider value={{ admin, setAdmin, loading, login, logout, refresh }}>
      {children}
    </AdminAuthContext.Provider>
  );
}

export function useAdminAuth() {
  return useContext(AdminAuthContext);
}