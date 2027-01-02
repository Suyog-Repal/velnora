import { memo, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { CalendarClock } from 'lucide-react-native';
import { palette } from '../../theme';
import { replacePaymentReminders } from '../../sms';
import { onPlansChanged } from '../investments/planService';
import type { AccountView } from '../services/accountService';
import type { CategoryView, Scope } from '../services/categoryService';
import { localYmd } from '../services/dateUtils';
import { getServiceDb } from '../services/transactionService';
import type { Colors } from '../ui/common';
import { RoundShortcut } from '../ui/display';
import { showToast } from '../ui/Toast';
import { ScheduleModal, shortDate } from './controls';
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

export const ScheduledPayments = memo(function ScheduledPayments({ colors, scope, categories, accounts, manage, request }: {
  colors: Colors; scope: Scope; categories: CategoryView[]; accounts: AccountView[] | undefined;
  manage: () => void; request: number;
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
  const overdue = !!next && next.due < today;
  const status = failed ? 'could not be loaded' : next ? `next: ${next.name}, ${overdue ? 'overdue since' : 'due'} ${shortDate(next.due)}` : '';
  return <>
    <RoundShortcut fixed twoLines label="Scheduled payments" accessibilityLabel={status ? `Scheduled payments, ${status}` : 'Scheduled payments'}
      icon={CalendarClock} color={palette.report} colors={colors} badge={overdue || failed} onPress={() => {
        if (failed) { setTick(t => t + 1); showToast('Scheduled payments could not be loaded. Trying again.', 'warning', 'schedule-failed'); }
        open();
      }} />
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
