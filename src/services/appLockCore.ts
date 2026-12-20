/** Device-local app lock policy. Authentication is delegated to the operating system. */
export const APP_LOCK_KEY = 'velnora.app-lock.enabled.v1';
export const APP_LOCK_PROMPT_KEY = 'velnora.app-lock.onboarding.v1';

/** A device-wide, one-time choice. A pending prompt survives an interrupted onboarding. */
export function createAppLockPrompt(port: { read(): Promise<string | null>; write(value: 'pending' | 'done'): Promise<void> }) {
  return {
    async pending(): Promise<boolean> { return (await port.read()) === 'pending'; },
    async start(): Promise<boolean> {
      if (await port.read() !== null) return false;
      await port.write('pending');
      return true;
    },
    async finish(): Promise<void> { await port.write('done'); },
  };
}

export interface AppLockPort {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
  remove(): Promise<void>;
  enrolledLevel(): Promise<number>;
  authenticate(reason: 'unlock' | 'enable' | 'disable'): Promise<boolean>;
}

export function createAppLock(port: AppLockPort) {
  return {
    async enabled(): Promise<boolean> {
      const value = await port.read();
      if (value === null) return false;
      if (value === '1') return true;
      throw new Error('Invalid app lock setting');
    },
    async unlock(): Promise<boolean> { return port.authenticate('unlock'); },
    async change(enabled: boolean): Promise<'changed' | 'cancelled' | 'not_configured'> {
      if (enabled && (await port.enrolledLevel()) < 1) return 'not_configured';
      if (!(await port.authenticate(enabled ? 'enable' : 'disable'))) return 'cancelled';
      if (enabled) await port.write('1');
      else await port.remove();
      return 'changed';
    },
  };
}
