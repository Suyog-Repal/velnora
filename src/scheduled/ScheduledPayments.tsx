import { memo, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { palette } from '../../theme';
import { type } from '../../typography';
import { replacePaymentReminders } from '../../sms';
import { onPlansChanged } from '../investments/planService';
import type { AccountView } from '../services/accountService';
import type { CategoryView, Scope } from '../services/categoryService';
import { localYmd } from '../services/dateUtils';
import { getServiceDb } from '../services/transactionService';
import type { Colors } from '../ui/common';
import { AmountText, cardSurface, PillButton } from '../ui/display';
import { Bank, PaymentIcon, s, ScheduleModal, shortDate } from './controls';
import { homePayment, type Occurrence } from './model';
import { listPayments, pendingReminders } from './service';
import { Schedule } from './Schedule';
import { BalanceForecast } from './BalanceForecast';
import { PaymentForm } from './PaymentForm';
import { PaymentDetails } from './PaymentDetails';

let generation = 0;
let pending = Promise.resolve(true);

// Only the foreground owner can replace the single private Android alarm.
export function refreshPaymentAlarms(scope: Scope | undefined) {
  const token = ++generation;
  pending = pending.then(async () => {
    const days = scope === undefined ? [] : await pendingReminders(getServiceDb(), scope, localYmd());
    if (token !== generation) return true; // superseded by a newer foreground refresh
    return (await replacePaymentReminders(days)) || !days.length;
  }).catch(() => false);
  return pending;
}

type Route = { page: 'home' | 'schedule' } | { page: 'form'; item?: Occurrence } |
  { page: 'details'; item: Occurrence } | { page: 'forecast'; bank: string };

export const ScheduledPayments = memo(function ScheduledPayments({ colors, scope, categories, accounts, hidden, manage, request }: {
  colors: Colors; scope: Scope; categories: CategoryView[]; accounts: AccountView[] | undefined;
  hidden: boolean; manage: () => void; request: number;
}) {
  const [route, setRoute] = useState<Route>({ page: 'home' });
  const [rows, setRows] = useState<Occurrence[] | null>(null);
  const [tick, setTick] = useState(0);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [today, setToday] = useState(() => localYmd());
  const active = useRef(true);
  const open = () => setRoute({ page: 'schedule' });
  const close = () => { setMessage(''); setRoute({ page: 'home' }); };
  const investments = () => { close(); manage(); };
  useEffect(() => {
    if (request) open();
  }, [request]);
  useEffect(() => {
    active.current = true;
    const refresh = () => { setToday(localYmd()); setTick(t => t + 1); };
    const sub = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    const off = onPlansChanged(owner => { if (owner === scope) refresh(); });
    const now = new Date();
    const midnight = setTimeout(refresh, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime() + 100);
    return () => { active.current = false; off(); sub.remove(); clearTimeout(midnight); };
  }, [scope, today]);
  useEffect(() => {
    if (!accounts) return;
    let live = true;
    listPayments(getServiceDb(), scope, today, new Set(accounts.map(a => a.id)))
      .then(items => { if (live) { setRows(items); setFailed(false); } })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [scope, accounts, today, tick]);

  const done = (note = '') => {
    if (!active.current) return;
    setMessage(note);
    setTick(t => t + 1);
    open();
    void refreshPaymentAlarms(scope).then(ok => {
      if (!ok && route.page === 'form' && active.current && !note) setMessage('Saved. Payment reminders are unavailable on this build.');
    });
  };
  const next = homePayment(rows ?? [], today);
  const account = accounts?.find(a => a.id === next?.account_id);
  const ready = !!accounts && !!rows && !failed;
  const caption = failed ? 'Unable to load payments. Tap to retry.' : !ready ? 'Loading…'
    : next ? next.name : rows.length ? 'No upcoming payments' : 'No payments scheduled yet';
  return <>
    <Pressable accessibilityRole="button" accessibilityHint="Open Scheduled Payments" onPress={failed ? () => setTick(t => t + 1) : open}
      style={[cardSurface(colors), s.row, { paddingVertical: 11, paddingHorizontal: 12, minHeight: 78 }]}>
      <PaymentIcon />
      <View style={[s.fill, { gap: 2 }]}>
        <Text style={[type.bodyStrong, { color: colors.text, fontSize: 14 }]}>Scheduled Payments</Text>
        <Text numberOfLines={2} style={{ color: next ? colors.text : colors.muted, fontSize: next ? 14 : 12 }}>{caption}</Text>
        {ready && next && <View style={[s.row, { gap: 5, flexWrap: 'wrap' }]}>
          <Text style={[type.caption, { color: next.due < today ? palette.expenseText : colors.muted }]}>
            {next.due < today ? 'Overdue · ' : ''}{shortDate(next.due)}{next.sip ? ' · SIP' : ''}
          </Text>
          {account && <Bank small account={account} colors={colors} />}
        </View>}
      </View>
      {ready && <View style={{ alignItems: 'flex-end', maxWidth: '38%' }}>
        <PillButton colors={colors} label={rows.length ? '+ Add' : '+ Add payment'}
          onPress={rows.length ? () => setRoute({ page: 'form' }) : open} />
        {!!rows.length && <View style={[s.row, { gap: 3 }]}>
          {next && (hidden ? <Text style={{ color: colors.text }}>••••••</Text> :
            <AmountText paise={next.amount} sign="plain" colors={colors} style={{ ...type.bodyStrong, flexShrink: 1 }} />)}
          <ChevronRight color={palette.report} size={17} />
        </View>}
      </View>}
    </Pressable>
    {route.page !== 'home' && accounts && rows && <ScheduleModal colors={colors}>
    {route.page === 'schedule' && <Schedule colors={colors} accounts={accounts} items={rows} today={today}
      message={message} back={close} add={() => setRoute({ page: 'form' })}
      open={item => item.sip ? investments() : setRoute({ page: 'details', item })}
      showForecast={bank => setRoute({ page: 'forecast', bank })} />}
    {route.page === 'forecast' && <BalanceForecast colors={colors} accounts={accounts} items={rows}
      initial={route.bank} back={open} manage={investments} />}
    {route.page === 'form' && <PaymentForm colors={colors} accounts={accounts} categories={categories}
      item={route.item} scope={scope} back={open} done={done} />}
    {route.page === 'details' && <PaymentDetails colors={colors} scope={scope} item={route.item}
      account={accounts.find(a => a.id === route.item.account_id)} back={open}
      edit={() => setRoute({ page: 'form', item: route.item })} done={done} />}
    </ScheduleModal>}
  </>;
});
