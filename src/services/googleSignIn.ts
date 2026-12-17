import { Platform } from 'react-native';

const webClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim();
export const googleSignInEnabled = Platform.OS === 'android' && !!webClientId;

let configured = false;
let clearing: Promise<void> | undefined;

async function loadGoogle() {
  // This package needs a native Android build. Lazy loading keeps other builds usable.
  const google = await import('react-native-nitro-google-signin');
  if (!configured) {
    google.GoogleOneTapSignIn.configure({ webClientId: webClientId!, offlineAccess: false, autoSelectOnSignIn: false });
    configured = true;
  }
  return google;
}

type ChooserResult = { status: 'selected'; idToken: string } | { status: 'cancelled' } | { status: 'error'; message: string };

export async function chooseGoogleAccount(): Promise<ChooserResult> {
  if (!googleSignInEnabled) return { status: 'error', message: 'Google Sign-In is unavailable in this build.' };
  await clearing;
  let google: Awaited<ReturnType<typeof loadGoogle>>;
  try {
    google = await loadGoogle();
  } catch {
    return { status: 'error', message: 'Google Sign-In is unavailable in this build.' };
  }
  try {
    await google.GoogleOneTapSignIn.checkPlayServices(false);
    const result = await google.GoogleOneTapSignIn.presentExplicitSignIn();
    if (google.isCancelledResponse(result)) return { status: 'cancelled' };
    if (google.isNoSavedCredentialFoundResponse(result)) return { status: 'error', message: 'No Google account found on this phone.' };
    if (google.isSuccessResponse(result) && result.data.idToken) return { status: 'selected', idToken: result.data.idToken };
  } catch (error) {
    if (google.isErrorWithCode(error)) {
      if (error.code === google.statusCodes.SIGN_IN_CANCELLED) return { status: 'cancelled' };
      if (error.code === google.statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
        return { status: 'error', message: 'Google Play services are unavailable. Update them and try again.' };
      }
      if (error.code === google.statusCodes.DEVELOPER_ERROR) {
        return { status: 'error', message: 'Google Sign-In is unavailable in this build.' };
      }
    }
  }
  return { status: 'error', message: 'Couldn’t sign in with Google. Check your connection and try again.' };
}

export function clearGoogleSignIn(): void {
  if (!googleSignInEnabled) return;
  clearing = loadGoogle().then(google => google.GoogleOneTapSignIn.signOut()).catch(() => undefined);
}
