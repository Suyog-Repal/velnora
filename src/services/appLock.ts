import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { APP_LOCK_KEY, APP_LOCK_PROMPT_KEY, createAppLock, createAppLockPrompt } from './appLockCore';

export const appLockPrompt = createAppLockPrompt({
  read: () => AsyncStorage.getItem(APP_LOCK_PROMPT_KEY),
  write: (value) => AsyncStorage.setItem(APP_LOCK_PROMPT_KEY, value),
});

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
