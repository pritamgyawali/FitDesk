import axios from 'axios';

export const adminApi = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? '/api',
  withCredentials: true,
});

adminApi.interceptors.request.use((config) => {
  const gymId = localStorage.getItem('admin_gym_id');
  if (gymId) config.headers['X-Gym-Id'] = gymId;
  return config;
});

adminApi.interceptors.response.use((r) => r, (err) => {
  const status = err?.response?.status;
  const msg = err?.response?.data?.error || '';
  if (status === 403 && /gym|X-Gym-Id/i.test(msg)) {
    localStorage.removeItem('admin_gym_id');
    if (window.location.pathname.startsWith('/admin')) window.location.href = '/admin';
  }
  return Promise.reject(err);
});

export function getAdminGymId() {
  return localStorage.getItem('admin_gym_id');
}
export function setAdminGymId(id) {
  if (id == null) localStorage.removeItem('admin_gym_id');
  else localStorage.setItem('admin_gym_id', String(id));
}