import type { Session } from '../db/types.ts';
import { AuthRequestError, MESSAGES, apiRequest, type ApiClientOptions } from './apiClient.ts';
import { isValidSession } from './sessionPersistence.ts';

const GOOGLE_PATH = '/api/v1/auth/google';

export type GoogleAuthResult =
  | { status: 'signed_in'; session: Session }
  | { status: 'registration_required'; email: string; suggested_name: string }
  | { status: 'linking_required'; email: string; linking_proof: string; expires_in: number };

function requireSession(body: unknown): Session {
  if (isValidSession(body) && body.token_type === 'bearer') return { ...body, token_type: body.token_type };
  throw new AuthRequestError(MESSAGES.unexpected, 'server');
}

export function createGoogleAuthApi(options: ApiClientOptions) {
  const post = (suffix: string, body: object) => {
    if (!options.baseUrl.startsWith('https://')) {
      throw new AuthRequestError('Google Sign-In requires an HTTPS Velnora server address.', 'config');
    }
    return apiRequest<unknown>({ ...options, sensitive: true }, GOOGLE_PATH + suffix, {
      method: 'POST', body: JSON.stringify(body),
    });
  };

  return {
    async start(idToken: string): Promise<GoogleAuthResult> {
      const body = await post('', { id_token: idToken });
      if (isValidSession(body)) return { status: 'signed_in', session: requireSession(body) };
      if (body && typeof body === 'object' && 'status' in body && 'email' in body && typeof body.email === 'string' && body.email) {
        if (body.status === 'registration_required' && 'suggested_name' in body && typeof body.suggested_name === 'string') {
          return { status: body.status, email: body.email, suggested_name: body.suggested_name };
        }
        if (body.status === 'linking_required' && 'linking_proof' in body && typeof body.linking_proof === 'string' && body.linking_proof
          && 'expires_in' in body && typeof body.expires_in === 'number' && Number.isInteger(body.expires_in) && body.expires_in > 0 && body.expires_in <= 300) {
          return { status: body.status, email: body.email, linking_proof: body.linking_proof, expires_in: body.expires_in };
        }
      }
      throw new AuthRequestError(MESSAGES.unexpected, 'server');
    },
    async register(idToken: string, name: string): Promise<Session> {
      return requireSession(await post('/register', { id_token: idToken, full_name: name, terms_accepted: true }));
    },
    async link(proof: string, password: string): Promise<Session> {
      return requireSession(await post('/link', { linking_proof: proof, password }));
    },
  };
}

export type GoogleAuthStep = 'start' | 'registration' | 'link';

export function googleAuthFailure(error: unknown, step: GoogleAuthStep) {
  if (!(error instanceof AuthRequestError)) return { message: 'Couldn’t sign in with Google. Try again.' };
  if (error.status === 429) {
    const retryAfter = error.retryAfterSeconds ?? 60;
    return { message: `Too many attempts. Try again in ${retryAfter} seconds.`, retryAfter };
  }
  if (error.status === 403) return { message: 'This Velnora account is unavailable.', restart: true };
  if (error.status === 409) return { message: 'Choose Continue with Google again to check the current account status.', restart: true };
  if (error.status === 401) {
    if (step === 'link' && error.message === 'Invalid email or password') return { message: 'Incorrect password. Try again.' };
    if (error.message === "Google couldn't verify this email") return { message: 'Google couldn’t verify this email.', restart: true };
    return { message: step === 'link' ? 'The link request expired. Choose Continue with Google again.' : 'Your Google sign-in expired or could not be verified. Choose Continue with Google again.', restart: true };
  }
  if (error.kind === 'connection' || error.kind === 'timeout' || error.kind === 'config') return { message: error.message };
  if (error.kind === 'server') return { message: 'Google Sign-In is temporarily unavailable. Try again.' };
  return { message: 'Please check the information and try again.' };
}
