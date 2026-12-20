import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { APP_LOCK_KEY, createAppLock } from './appLockCore';

export const appLock = createAppLock({
  read: () => SecureStore.getItemAsync(APP_LOCK_KEY),
  write: (value) => SecureStore.setItemAsync(APP_LOCK_KEY, value),
  remove: () => SecureStore.deleteItemAsync(APP_LOCK_KEY),
  enrolledLevel: () => LocalAuthentication.getEnrolledLevelAsync(),
  authenticate: async (reason) => {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: reason === 'unlock' ? 'Unlock Velnora' : reason === 'enable' ? 'Turn on Velnora screen lock' : 'Turn off Velnora screen lock',
      promptSubtitle: 'Use your phone’s biometrics or screen lock',
      disableDeviceFallback: false,
      cancelLabel: 'Cancel',
    });
    return result.success;
  },
});
