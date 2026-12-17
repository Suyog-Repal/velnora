import { useEffect, useState } from 'react';
import { useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DEFAULT_THEME_MODE, palette, parseThemeMode, type ThemeMode } from './tokens';

// Pure design tokens (palette, spacing, semantic roles, contrast helpers) live in tokens.ts so they are testable in Node.
export * from './tokens';

export const themeStorageKey = 'velnora.theme.v1';
const retiredAccentKey = 'velnora.accent.v1';

/**
 * [mode, setMode, ready, hasStoredMode]. `ready` turns true once the stored preference has been read, so the app can wait for it
 * instead of drawing the first frame in the default theme and then switching (no wrong-theme flash at startup).
 */
export function useThemeMode(): [ThemeMode, (mode: ThemeMode) => void, boolean, boolean] {
  const [mode, setMode] = useState<ThemeMode>(DEFAULT_THEME_MODE);
  const [ready, setReady] = useState(false);
  const [hasStoredMode, setHasStoredMode] = useState(false);
  useEffect(() => {
    void AsyncStorage.removeItem(retiredAccentKey).catch(() => undefined);
    void AsyncStorage.getItem(themeStorageKey).then((value) => {
      const stored = parseThemeMode(value);
      if (stored) {
        setMode(stored);
        setHasStoredMode(true);
      }
    }).catch(() => undefined).finally(() => setReady(true));
  }, []);
  const update = (next: ThemeMode) => {
    setMode(next);
    setHasStoredMode(true);
    void AsyncStorage.setItem(themeStorageKey, next).catch(() => undefined);
  };
  return [mode, update, ready, hasStoredMode];
}



/** Resolves 'system' to the device scheme. */
export function useResolvedScheme(mode: ThemeMode): 'light' | 'dark' {
  const device = useColorScheme();
  return mode === 'system' ? (device === 'dark' ? 'dark' : 'light') : mode;
}

export const currencyStorageKey = 'velnora.currency.v1';

/** Persisted display currency (symbol/format only; no conversion). Updates the formatter before children render. */
export function useCurrency(setActive: (code: string) => void): [string, (code: string) => void] {
  const [code, setCode] = useState('INR');
  useEffect(() => {
    void AsyncStorage.getItem(currencyStorageKey).then((v) => { if (v) setCode(v); }).catch(() => undefined);
  }, []);
  setActive(code);
  const update = (next: string) => {
    setCode(next);
    void AsyncStorage.setItem(currencyStorageKey, next).catch(() => undefined);
  };
  return [code, update];
}

