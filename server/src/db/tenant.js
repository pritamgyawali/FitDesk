import { AsyncLocalStorage } from 'node:async_hooks';

export const tenantStorage = new AsyncLocalStorage();

export function getTenant() {
  return tenantStorage.getStore() ?? null;
}

export function runWithTenant(store, fn) {
  return tenantStorage.run(store, fn);
}