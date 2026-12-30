import { isPlan, MAX_PLANS, type Plan } from './domain';

const DB_NAME = 'eazo-ideal-day-lab';
const GUEST = 'plans';
const ACCOUNT = 'accountPlans';

export type Failure = 'AUTH' | 'NETWORK' | 'SERVER' | 'PLAN_LIMIT' | 'INVALID' | 'QUOTA' | 'STORAGE' | 'CONFLICT';
export type Result<T = void> = { ok: true; value: T } | { ok: false; code: Failure };
export type Inventory = { plans: Plan[]; damaged: number };
export type Scope = { owner: string | null; cloud: boolean; signal: AbortSignal };
type Operation = { method: 'GET' } | { method: 'PUT'; plan: Plan; create?: boolean } | { method: 'DELETE'; id: string };

const failed = (code: Failure) => ({ ok: false as const, code });
const success = <T>(value: T) => ({ ok: true as const, value });

function inventory(values: unknown[]): Inventory {
  const plans = values.filter(isPlan).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { plans, damaged: values.length - plans.length };
}

const openDatabase = () => new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open(DB_NAME, 3);
  let blocked = false;
  request.onupgradeneeded = () => {
    const db = request.result;
    // Keep v2 guest records in place, including damaged entries.
    if (!db.objectStoreNames.contains(GUEST)) db.createObjectStore(GUEST, { keyPath: 'planId' });
    if (!db.objectStoreNames.contains(ACCOUNT)) {
      db.createObjectStore(ACCOUNT, { keyPath: ['owner', 'plan.planId'] }).createIndex('owner', 'owner');
    }
  };
  request.onblocked = () => { blocked = true; reject(new Error('DB blocked')); };
  request.onsuccess = () => {
    const db = request.result;
    db.onversionchange = () => db.close();
    if (blocked) db.close();
    else resolve(db);
  };
  request.onerror = () => reject(request.error);
});

function storageError(error: unknown) {
  return failed(error instanceof DOMException && error.name === 'QuotaExceededError' ? 'QUOTA' : 'STORAGE');
}

async function local(scope: Scope, action: Operation): Promise<Result<Inventory>> {
  const { owner, signal } = scope;
  const db = await openDatabase();
  try {
    if (signal.aborted) return failed('AUTH');
    const name = owner ? ACCOUNT : GUEST;
    return await new Promise<Result<Inventory>>((resolve) => {
      const tx = db.transaction(name, action.method === 'GET' ? 'readonly' : 'readwrite');
      const store = tx.objectStore(name);
      const abort = () => { try { tx.abort(); } catch { /* already completed */ } };
      signal.addEventListener('abort', abort, { once: true });
      let result: Result<Inventory> = failed('STORAGE');
      const finish = (response: Result<Inventory>) => {
        signal.removeEventListener('abort', abort);
        resolve(signal.aborted ? failed('AUTH') : response);
      };
      tx.oncomplete = () => finish(result);
      let aborted: Result<Inventory> | undefined;
      tx.onabort = () => finish(aborted ?? storageError(tx.error));
      // Read, check the cap and write in a single serialized transaction.
      const request = owner ? store.index('owner').getAll(owner) : store.getAll();
      const apply = () => {
        const values: unknown[] = owner ? request.result.map(row => row.plan) : request.result;
        if (action.method === 'GET') { result = success(inventory(values)); return; }
        const id = action.method === 'PUT' ? action.plan.planId : action.id;
        const index = values.findIndex(row => (row as Plan | null)?.planId === id);
        if (index >= 0 && !isPlan(values[index])) { result = failed('INVALID'); return; }
        if (action.method === 'PUT') {
          if (index >= 0 && action.create) { result = failed('CONFLICT'); return; }
          if (index < 0 && values.length >= MAX_PLANS) { result = failed('PLAN_LIMIT'); return; }
          store.put(owner ? { owner, plan: action.plan } : action.plan);
          values[index < 0 ? values.length : index] = action.plan;
        } else {
          if (index < 0) { result = failed('CONFLICT'); return; }
          store.delete(owner ? [owner, id] : id);
          values.splice(index, 1);
        }
        result = success(inventory(values));
      };
      request.onsuccess = () => {
        try { apply(); }
        catch (error) { aborted = storageError(error); abort(); }
      };
    });
  } finally { db.close(); }
}

async function remote({ owner, signal }: Scope, action: Operation): Promise<Result<Inventory | null>> {
  if (!owner || signal.aborted) return failed('AUTH');
  const { auth } = await import('@eazo/sdk');
  if (auth.loading || auth.user?.id !== owner) return failed('AUTH');
  const session = await auth.getSessionHeader();
  if (!session || signal.aborted || auth.loading || auth.user?.id !== owner) return failed('AUTH');
  const id = action.method === 'GET' ? '' : action.method === 'PUT' ? action.plan.planId : action.id;
  const response = await fetch('/api/plans' + (id ? '/' + encodeURIComponent(id) : ''), {
    method: action.method, cache: 'no-store', signal,
    headers: { 'x-eazo-session': session, 'content-type': 'application/json',
      ...(action.method === 'PUT' && action.create ? { 'If-None-Match': '*' } : {}) },
    ...(action.method === 'PUT' ? { body: JSON.stringify(action.plan) } : {}),
  });
  if (signal.aborted || auth.user?.id !== owner || response.status === 401 || response.status === 403) return failed('AUTH');
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    if (body?.code === 'PLAN_LIMIT') return failed('PLAN_LIMIT');
    if (response.status === 409 || response.status === 412) return failed('CONFLICT');
    if (response.status === 400 || response.status === 422) return failed('INVALID');
    return failed('SERVER');
  }
  if (action.method !== 'GET') return success(null);
  const values: unknown = await response.json().catch(() => null);
  return Array.isArray(values) ? success(inventory(values)) : failed('INVALID');
}

async function run(scope: Scope, action: Operation): Promise<Result<Inventory | null>> {
  if (scope.signal.aborted) return failed('AUTH');
  if (action.method === 'PUT' && !isPlan(action.plan)) return failed('INVALID');
  try {
    return await (scope.cloud ? remote(scope, action) : local(scope, action));
  } catch (error) {
    if (scope.signal.aborted) return failed('AUTH');
    return scope.cloud ? failed('NETWORK') : storageError(error);
  }
}

export async function listPlans(scope: Scope): Promise<Result<Inventory>> {
  const result = await run(scope, { method: 'GET' });
  return result.ok ? result.value ? success(result.value) : failed('INVALID') : result;
}
export const savePlan = (scope: Scope, plan: Plan, create = false) => run(scope, { method: 'PUT', plan, create });
export const removePlan = (scope: Scope, id: string) => run(scope, { method: 'DELETE', id });
