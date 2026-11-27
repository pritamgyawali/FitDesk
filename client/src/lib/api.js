import axios from 'axios';

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? '/api',
  withCredentials: true,
});

export function apiErrorMessage(err) {
  const details = err.response?.data?.details;
  if (details && typeof details === 'object') {
    const first = Object.values(details)[0];
    if (first) return Array.isArray(first) ? first[0] : String(first);
  }
  return err.response?.data?.error ?? err.message ?? 'Something went wrong';
}
