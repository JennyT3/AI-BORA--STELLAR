import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  WebAuthnError,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/browser';

interface PasskeyChallenge<Options> {
  challengeId: string;
  options: Options;
}

export type RegistrationChallenge = PasskeyChallenge<PublicKeyCredentialCreationOptionsJSON>;

type PasskeyRequest =
  | { action: 'register-options' | 'sign-in-options' }
  | { action: 'register-verify'; challengeId: string; response: RegistrationResponseJSON }
  | { action: 'sign-in-verify'; challengeId: string; response: AuthenticationResponseJSON };

class PasskeyRequestError extends Error {
  constructor(readonly status: number) {
    super('The passkey request did not succeed.');
  }
}

async function requestPasskey<Result>(body: PasskeyRequest, token?: string): Promise<Result> {
  const response = await fetch(`${import.meta.env.VITE_API_URL || ''}/api/staff-passkey`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    cache: 'no-store',
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new PasskeyRequestError(response.status);
  return response.json();
}

export function supportsStaffPasskeys(): boolean {
  return window.isSecureContext && browserSupportsWebAuthn();
}

export async function prepareStaffPasskey(token: string): Promise<RegistrationChallenge> {
  return requestPasskey({ action: 'register-options' }, token);
}

export async function registerStaffPasskey(
  { challengeId, options }: RegistrationChallenge,
  authorize: () => Promise<string>,
): Promise<void> {
  const response = await startRegistration({ optionsJSON: options });
  const result = await requestPasskey<{ success: boolean }>({ action: 'register-verify', challengeId, response }, await authorize());
  if (result.success !== true) throw new Error('Passkey registration was not confirmed.');
}

export async function authenticateStaffPasskey(): Promise<string> {
  const { challengeId, options } = await requestPasskey<PasskeyChallenge<PublicKeyCredentialRequestOptionsJSON>>({ action: 'sign-in-options' });
  const response = await startAuthentication({ optionsJSON: options });
  const { customToken } = await requestPasskey<{ customToken: string }>({ action: 'sign-in-verify', challengeId, response });
  if (!customToken) throw new Error('Passkey sign-in was not confirmed.');
  return customToken;
}

export function staffPasskeyError(error: unknown, action: 'register' | 'sign-in'): string {
  if (error instanceof PasskeyRequestError) {
    if (error.status === 429) return 'Too many passkey requests. Wait a moment and try again.';
    if (error.status === 503) return 'Passkeys are unavailable right now.';
    if (action === 'register' && (error.status === 401 || error.status === 403)) {
      return 'Sign in again before adding a passkey.';
    }
  }
  if (error instanceof WebAuthnError) {
    if (error.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED') return 'This passkey is already registered.';
    if (error.code === 'ERROR_CEREMONY_ABORTED' || (error.cause instanceof Error && error.cause.name === 'NotAllowedError')) {
      return 'The passkey prompt was cancelled or timed out.';
    }
  }
  return action === 'register' ? 'Could not add the passkey. Try again.' : 'Could not sign in with a passkey. Try again or use your password.';
}
