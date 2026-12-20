import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { bankByKey } from '../services/bankRegistry';
import { StyleSheet } from 'react-native';
import { palette, tint } from '../../theme';
import { type } from '../../typography';
import { BankLogo } from './BankLogo';
import { type Colors } from './common';
import { getServiceDb } from '../services/transactionService';
import { accountLabel, listAccounts, type AccountView } from '../services/accountService';
import { latestCashBalance, onAccountDataChanged } from '../services/accountBalanceService';

/** What a transaction stores about its bank: the same two fields an SMS fills in. Null = no bank chosen. */
export interface AccountChoice { bank_name: string | null; account_last4: string | null }

export function sameAccount(a: Pick<AccountView, 'bank_name' | 'last4'>, value: AccountChoice | null): boolean {
  return !!value && (a.bank_name ?? '') === (value.bank_name ?? '') && (a.last4 ?? '') === (value.account_last4 ?? '');
}

/**
 * One tap to say which of the person's bank accounts a payment came from or went to. The choice is stored on the
 * transaction as bank name and last 4 digits (the same fields an SMS fills in), so the account's estimated balance
 * follows it. Archived accounts are not offered. "None" leaves it unknown (cash, a wallet, a bank not added).
 */
export function AccountPicker({ scope, value, onChange, colors, noneLabel = 'None', purple = false, cashHelper = false }: {
  scope: string | null; value: AccountChoice | null; onChange: (next: AccountChoice | null) => void; colors: Colors; noneLabel?: string; purple?: boolean; cashHelper?: boolean;
}) {
  const [accounts, setAccounts] = useState<AccountView[] | null>(null);
  const [cashSetUp, setCashSetUp] = useState(false);
  useEffect(() => {
    let live = true;
    const load = () => {
      const db = getServiceDb();
      void listAccounts(db, scope).then((list) => { if (live) setAccounts(list); }).catch(() => { if (live) setAccounts([]); });
      if (cashHelper) void latestCashBalance(db, scope).then((balance) => { if (live) setCashSetUp(!!balance); }).catch(() => { if (live) setCashSetUp(false); });
    };
    load();
    const off = onAccountDataChanged((s) => { if (s === scope) load(); });
    return () => { live = false; off(); };
  }, [scope, cashHelper]);

  if (accounts === null) return <View style={{ height: 52 }} />;
  if (accounts.length === 0 && !purple) {
    return <Text style={{ color: colors.muted, ...type.caption }}>Add your bank accounts in Profile › Accounts & balances to pick one here and keep its balance up to date.</Text>;
  }
  // A bank the transaction names that is not one of the saved accounts (an older SMS): shown so it is not lost silently.
  const unknown = value && (value.bank_name || value.account_last4) && !accounts.some((a) => sameAccount(a, value));
  const tile = (key: string, active: boolean, onPress: () => void, label: string, logo: ReactNode, a11y: string) =>
    <Pressable key={key} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: active }} accessibilityLabel={a11y}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingLeft: logo ? 6 : 12, paddingRight: 12, marginRight: 8, borderRadius: 14, borderWidth: active ? 1.5 : StyleSheet.hairlineWidth,
        borderColor: active ? (purple ? palette.report : palette.emerald) : colors.border, backgroundColor: active ? tint(purple ? palette.report : palette.emerald, 0.12) : colors.card, opacity: pressed ? 0.75 : 1 })}>
      {logo}
      <Text style={{ color: colors.text, ...type.chip, marginLeft: logo ? 8 : 0, ...(active ? { fontWeight: '700' as const } : null) }} numberOfLines={1}>{label}</Text>
    </Pressable>;

  const picker = <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingRight: 8 }}>
    {tile('none', !value || (!value.bank_name && !value.account_last4), () => onChange(null), noneLabel, purple ? <BankLogo colors={colors} size={30} cash /> : null, `${noneLabel}: no bank account`)}
    {unknown ? tile('unknown', true, () => undefined, `${value!.bank_name ?? 'Bank'}${value!.account_last4 ? ` ··${value!.account_last4}` : ''}`,
      <BankLogo name={value!.bank_name} size={32} colors={colors} />, 'Bank named on this payment, not one of your saved accounts') : null}
    {accounts.map((a) => {
      const label = accountLabel(a);
      const short = bankByKey(a.bank_key)?.short;
      return tile(a.id, sameAccount(a, value), () => onChange({ bank_name: a.bank_name, account_last4: a.last4 }), purple && short ? short + (a.last4 ? ` ··${a.last4}` : '') : label,
        <BankLogo bankKey={a.bank_key} name={a.bank_name} size={purple ? 30 : 32} colors={colors} />, `${label}${sameAccount(a, value) ? ', selected' : ''}`);
    })}
  </ScrollView>;
  return cashHelper ? <View>{picker}{cashSetUp && (!value || (!value.bank_name && !value.account_last4)) ?
    <Text style={{ color: colors.muted, fontSize: 12, marginTop: 8 }}>Your cash balance follows this payment.</Text> : null}</View> : picker;
}
