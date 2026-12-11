import { bankIdentity } from '../services/bankRegistry.ts';

export function resolveBankLogo<T>(assets: Readonly<Record<string, T>>, bankKey?: string | null, name?: string | null, cash = false) {
  const bank = bankIdentity(bankKey, name);
  const asset = bank.key ? assets[bank.key] : undefined;
  return { bank, asset, kind: cash ? 'cash' : asset !== undefined ? 'logo' : 'fallback' };
}
