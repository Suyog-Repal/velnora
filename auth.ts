import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import { deleteUserLocalData, getLocalDataSummary } from './src/services/localDataService.ts';
import { purgeStagedSmsForUser } from './src/services/smsStagingService.ts';
import type { AuthUser, Session } from './src/db/types.ts';
import { resolveApiUrl } from './src/services/apiConfig.ts';
import { createSharedRefresh } from './src/services/sessionRefresh.ts';
import { createSessionStore, createWriteFailureInjector, isValidSession, parseDebugFailCount } from './src/services/sessionPersistence.ts';
import { diag } from './src/services/diagnostics.ts';
import { AUTH_PATHS, AuthRequestError, apiRequest, expectSession, registerBody, type RequestErrorKind } from './src/services/apiClient.ts';

export type { AuthUser, Session };
export type SyncTransaction = {
  amount: number;
  direction: 'income' | 'expense';
  counterparty: string;
  category: string;
  description: string;
  reference_id?: string;
};
export { AuthRequestError, type RequestErrorKind };

const SESSION_KEY = 'velnora.session.v1';

/**
 * The single place the backend URL is decided (rules in src/services/apiConfig.ts):
 * `EXPO_PUBLIC_API_URL` (inlined at build time) → Expo dev-server host in development → cloud sync disabled in a
 * release build that has no URL. Auth, sync, receipts and every other caller share this value.
 */
const apiResolution = resolveApiUrl({
  envUrl: process.env.EXPO_PUBLIC_API_URL,
  hostUri: Constants.expoConfig?.hostUri,
  isDev: typeof __DEV__ !== 'undefined' && __DEV__,
});
export const API_URL = apiResolution.url;
/** Non-null when the API URL is missing/invalid for this build (also logged once at start-up). */
export const API_CONFIG_PROBLEM = apiResolution.problem;
if (apiResolution.problem) console.warn(`[Velnora] ${apiResolution.problem}`);
configureApiBaseUrl(API_URL); // sync requests that pass no explicit URL now use this same value

// Reads and writes of the session go through one store: a refreshed session that secure storage refuses to write is kept in
// memory and retried (see sessionPersistence.ts), never dropped.
// DEBUG ONLY: EXPO_PUBLIC_DEBUG_FAIL_SESSION_SAVES=N makes the first N session writes after the first refresh fail, to test the
// keep-in-memory-and-retry path on a device. Honoured only in a development build (__DEV__); a release build ignores it entirely.
const failureInjector = createWriteFailureInjector(typeof __DEV__ !== 'undefined' && __DEV__ ? parseDebugFailCount(process.env.EXPO_PUBLIC_DEBUG_FAIL_SESSION_SAVES) : 0);
if (failureInjector.enabled) console.warn('[Velnora] DEBUG: session saves are set to fail after the first refresh (EXPO_PUBLIC_DEBUG_FAIL_SESSION_SAVES). Development builds only.');

const sessionStore = createSessionStore<Session>(failureInjector.wrap({
  read: () => SecureStore.getItemAsync(SESSION_KEY),
  write: (value) => SecureStore.setItemAsync(SESSION_KEY, value),
  remove: () => SecureStore.deleteItemAsync(SESSION_KEY),
}), {
  validate: (value): value is Session => isValidSession(value),
  // Event names and a result word only; never the session (diagnostics.ts refuses anything else).
  onEvent: (event, detail) => diag(event, event === 'load_session' ? { result: detail?.result } : { retry: detail?.retry }),
});

let sessionVersion = 0;
let sessionClearsInProgress = 0;
export const saveSession = (session: Session): Promise<void> => { sessionVersion += 1; return sessionStore.save(session); };
/** The stored session, or null for any reason it cannot be had. Never deletes anything (safe for background tasks). */
export const loadSession = (): Promise<Session | null> => sessionStore.load();
/** Like loadSession, but says why there is none (missing, read_error, parse_error, invalid_shape) so the app can explain. */
export const loadSessionDetailed = () => sessionStore.loadDetailed();
/** `site` names the call site (e.g. 'logout', 'launch_expired') so diagnostics can say WHY a session ended. */
export const clearSession = async (site: string): Promise<void> => {
  sessionVersion += 1;
  sessionClearsInProgress += 1;
  diag('session_cleared', { site });
  try { await sessionStore.clear(); } finally { sessionClearsInProgress -= 1; }
};
/** Tries a deferred session write again now (call when the app returns to the foreground). */
export const flushPendingSession = (): Promise<boolean> => sessionStore.flushPending();

// One log line at start-up says where this build will send requests (the host is not a secret; no credentials are involved).
console.log(`[Velnora API] base URL: ${API_URL || '(not configured)'} (source: ${apiResolution.source})`);

/** All auth calls go through the shared client: failures are classified (config / connection / timeout / 4xx / 5xx) and logged safely. */
function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  return apiRequest<T>({ baseUrl: API_URL }, path, init);
}

export async function register(fullName: string, email: string, password: string): Promise<Session> {
  return expectSession<Session>(await request<unknown>(AUTH_PATHS.register, { method: 'POST', body: JSON.stringify(registerBody(fullName, email, password)) }));
}

export async function login(email: string, password: string): Promise<Session> {
  return expectSession<Session>(await request<unknown>(AUTH_PATHS.login, { method: 'POST', body: JSON.stringify({ email, password }) }));
}

export async function refreshSession(session: Session): Promise<Session> {
  const startedVersion = sessionVersion;
  const active = await loadSession();
  if (!active || active.user.id !== session.user.id || startedVersion !== sessionVersion || sessionClearsInProgress > 0) {
    throw new Error('Session changed during refresh');
  }
  let next: Session;
  try {
    next = expectSession<Session>(await request<unknown>(AUTH_PATHS.refresh, { method: 'POST', body: JSON.stringify({ refresh_token: session.refresh_token }) }));
    diag('refresh_http', { status: 200 });
  } catch (err) {
    // The HTTP status when the server answered, otherwise what kind of failure it was (timeout / connection / config).
    diag('refresh_http', err instanceof AuthRequestError ? { status: err.status, kind: err.kind } : { kind: 'unknown' });
    if (startedVersion !== sessionVersion || sessionClearsInProgress > 0) throw new Error('Session changed during refresh');
    throw err;
  }
  // A refresh started before sign-out or a different sign-in must not restore the old account.
  if (startedVersion !== sessionVersion || sessionClearsInProgress > 0) throw new Error('Session changed during refresh');
  // The server has already rotated the token: these are the only valid tokens now. A failed write must not lose them.
  failureInjector.arm(); // debug builds only: no effect otherwise
  await sessionStore.persistIssued(next);
  return next;
}

/**
 * Refresh tokens ROTATE on the server: the old one is revoked the moment it is used. Three callers need a fresh session (launch
 * restore, the offline retry, a sync that got 401) and they used to call refreshSession separately, so two of them could spend the
 * same token, the loser got "revoked" (401), and that was read as "the session ended". Every caller must come through here:
 * one request at a time, and a token that was already rotated by someone else is never sent again (the stored session wins).
 * Errors keep their HTTP status so callers can tell a rejected token from a network failure.
 */
export const refreshSessionShared = createSharedRefresh<Session>({ loadStored: loadSession, refresh: refreshSession });

/**
 * Returns count of unsynchronized transactions for a given user.
 * Throws on failure (a failed count must never be shown as "0 unsynchronized").
 */
export async function getUnsyncedTransactionCount(userId: string): Promise<number> {
  return (await getLocalDataSummary(userId)).unsyncedCount;
}

/**
 * Explicit user-initiated local data purge for a specific user account.
 * Callers must obtain explicit confirmation after warning about unsynchronized records.
 */
export async function clearUserLocalDataWithWarning(userId: string): Promise<{ cleared: boolean; unsyncedCount: number }> {
  const { cleared, unsyncedCount } = await deleteUserLocalData(userId, undefined, purgeStagedSmsForUser);
  return { cleared, unsyncedCount };
}

export async function clearLocalUserData(): Promise<void> {
  // Deprecated for automatic calls: preserves local records across logouts
}

export async function logout(session: Session): Promise<void> {
  await clearSession('logout');
  // Server revocation is best effort. A sleeping or unreachable server must not hold the sign-out screen open.
  void request(AUTH_PATHS.logout, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify({ refresh_token: session.refresh_token }),
  }).catch(() => undefined);
  // Local SQLite records and sync_queue remain owned by this account.
}

export function requestPasswordReset(email: string): Promise<{ detail: string }> {
  return request<{ detail: string }>(AUTH_PATHS.forgotPassword, { method: 'POST', body: JSON.stringify({ email }) });
}

export function createTransaction(session: Session, transaction: SyncTransaction): Promise<unknown> {
  return request('/api/v1/transactions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify(transaction),
  });
}

import { pushSync, pullSync, getSyncStatus, configureApiBaseUrl } from './src/services/syncApi.ts';

export function apiPushSync<T = unknown>(session: Session, body: unknown): Promise<T> {
  return pushSync<T>(session.access_token, body, API_URL);
}

export function apiPullSync<T = unknown>(session: Session, sinceCursor?: string | null, limit = 100): Promise<T> {
  return pullSync<T>(session.access_token, sinceCursor, limit, API_URL);
}

export function apiGetSyncStatus<T = unknown>(session: Session): Promise<T> {
  return getSyncStatus<T>(session.access_token, API_URL);
}
