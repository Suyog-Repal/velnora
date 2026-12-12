import { useRef, useState } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { Bell } from 'lucide-react-native';
import { palette } from '../../theme';
import { type } from '../../typography';
import { areAppNotificationsEnabled, requestAppNotifications } from '../../sms';
import { addDays } from '../investments/schedule';
import type { AccountView } from '../services/accountService';
import type { CategoryView, Scope } from '../services/categoryService';
import { formatDisplayDate, localYmd } from '../services/dateUtils';
import { paiseToInput, parseMoneyToPaise } from '../services/splitDraft';
import { getServiceDb } from '../services/transactionService';
import { DateField } from '../ui/CalendarDatePicker';
import { currencySymbol, type Colors } from '../ui/common';
import { cardSurface } from '../ui/display';
import { FormField } from '../ui/formFields';
import { SwitchRow } from '../ui/rows';
import { categoryLabel } from '../utils/format';
import { AccountChoice, Choice, Page, s } from './controls';
import { validAmount, validatePayment, type Occurrence } from './model';
import { savePayment } from './service';

export function PaymentForm({ colors, accounts, categories, item, scope, back, done }: {
  colors: Colors; accounts: AccountView[]; categories: CategoryView[]; item?: Occurrence;
  scope: Scope; back: () => void; done: (message?: string) => void;
}) {
  const [name, setName] = useState(item?.name ?? '');
  const [amount, setAmount] = useState(item ? paiseToInput(item.amount) : '');
  const [due, setDue] = useState(item?.due ?? '');
  const [account, setAccount] = useState(item?.account_id ?? '');
  const [category, setCategory] = useState(item?.category ?? '');
  const [monthly, setMonthly] = useState(item?.monthly ?? false);
  const [remind, setRemind] = useState(item?.remind ?? false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const { width, fontScale } = useWindowDimensions();
  const stack = width / fontScale < 385;
  const input = { name, amount: parseMoneyToPaise(amount) ?? 0, due, account_id: account || null, category: category || null, monthly, remind };
  const invalidAccount = !!account && !accounts.some(a => a.id === account);
  const invalid = validatePayment(input) || invalidAccount;
  const choices = categories.filter(c => c.type === 'expense' && !/^(investment|credit card payment)$/i.test(c.name)).map(c => c.name);
  if (category && !choices.includes(category)) choices.push(category);
  const tomorrow = addDays(localYmd(), 1);
  const late = !!due && (due < tomorrow || (due === tomorrow && new Date().getHours() >= 9));
  const save = async () => {
    if (invalid || lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await savePayment(getServiceDb(), scope, input, item);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save payment.');
      setBusy(false);
      lock.current = false;
      return;
    }
    let warning = '';
    if (remind) {
      try {
        if (!areAppNotificationsEnabled()) await requestAppNotifications();
        if (!areAppNotificationsEnabled()) warning = 'Saved. Notifications are off on this device.';
      } catch { warning = 'Saved. Notifications are unavailable.'; }
    }
    done(warning);
  };

  return <Page colors={colors} title={item ? 'Edit schedule' : 'Add scheduled payment'} back={() => { if (!busy) back(); }}
    action={busy ? 'Saving…' : 'Save payment'} onAction={() => void save()} disabled={!!invalid || busy}>
    <Text style={[type.body, { color: colors.muted }]}>{item?.historical ? 'Changes apply only to this payment.' :
      item?.monthly ? 'Changes apply to this and future payments. Earlier payments stay as they were.' :
      'Add a bill or upcoming payment to your plan. Velnora won’t move any money.'}</Text>
    <FormField compact colors={colors} label="Payment name" value={name} onChangeText={setName} placeholder="For example, Mobile recharge" maxLength={120} />
    <View style={stack ? s.stack : [s.row, { alignItems: 'flex-start', gap: 12 }]}>
      <View style={!stack && s.fill}>
        <FormField compact colors={colors} label="Amount" value={amount} onChangeText={setAmount} placeholder="0"
          keyboardType="decimal-pad" icon={<Text style={[s.title, { color: colors.text }]}>{currencySymbol()}</Text>}
          style={{ fontSize: 16, fontWeight: '500', color: colors.text }} />
        {!!amount && !validAmount(input.amount) && <Text style={[type.caption, { color: palette.expenseText }]}>Enter a positive amount with up to two decimals.</Text>}
      </View>
      <View style={[!stack && s.fill, { gap: 6 }]}>
        <Text style={[s.label, { color: colors.muted }]}>Due date</Text>
        <DateField purple colors={colors} title="Due date" value={due || null} onChange={setDue} min={item && item.due < localYmd() ? item.due : localYmd()} />
      </View>
    </View>
    <AccountChoice mode="form" accounts={accounts} value={account} onChange={setAccount} colors={colors} />
    {invalidAccount && <Text style={[type.caption, { color: palette.expenseText }]}>This account is unavailable. Choose another account or unlink it.</Text>}
    {!account && <Text style={[type.caption, { color: colors.muted }]}>Link an account to include this payment in its balance forecast.</Text>}
    {!item?.historical && <Choice label="Repeat" value={monthly ? 'monthly' : 'once'} onChange={id => setMonthly(id === 'monthly')} colors={colors}
      options={[{ id: 'once', content: 'Does not repeat' }, { id: 'monthly', content: 'Monthly' }]} />}
    <Choice label="Category · optional" value={category} onChange={setCategory} colors={colors}
      options={[{ id: '', content: 'No category' }, ...choices.map(id => ({ id, content: categoryLabel(id) }))]} />
    <View style={[cardSurface(colors), { paddingHorizontal: 12 }]}>
      <SwitchRow title="Remind me" subtitle={'One day before at 9 am' + (due && !late ? ' · ' + formatDisplayDate(addDays(due, -1)) : '')}
        colors={colors} icon={<Bell size={18} color={palette.report} />} value={remind} onValueChange={setRemind} last />
      {late && remind && <Text style={[type.caption, { color: colors.muted, marginBottom: 12 }]}>The reminder time for this payment has passed.{monthly ? ' Future payments will still have reminders.' : ''}</Text>}
    </View>
    {!!error && <Text accessibilityRole="alert" style={{ color: palette.expenseText }}>{error}</Text>}
  </Page>;
}
