/**
 * On a transaction's details: was this payment really an investment, or a credit-card bill? Both stop it from being
 * counted as ordinary spending (or income), each for its own reason. Nothing is ever decided automatically: a payment
 * to PhonePe or Groww may be anything, so the person chooses.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Alert, Text, View } from 'react-native';
import { palette, radius, space, tint } from '../../theme';
import { type } from '../../typography';
import { Button, type Colors } from '../ui/common';
import { showToast } from '../ui/Toast';
import { getServiceDb, syncPendingTransactions } from '../services/transactionService';
import { isCardBillPayment, markCardBillPayment, unmarkCardBillPayment } from '../services/cardBillService';
import { TXN_KIND_LABELS, investmentForLedger, ledgerIneligibility, reconcileLinkedEntries, unlinkLedger, type LedgerInvestment } from '../investments/txnService';
import { RecordFromLedgerSheet } from '../investments/InvestmentTxnUi';
import type { Session, TransactionEntity } from '../db/types';

export function LedgerClassifyCard({ tx, split, session, colors, onChanged }: {
  tx: TransactionEntity; split: boolean; session: Session | null; colors: Colors; /** After any change: re-read the transaction and the totals. */ onChanged: () => void;
}) {
  const scope = tx.user_id ?? null;
  const [invest, setInvest] = useState<LedgerInvestment | null>(null);
  const [cardBill, setCardBill] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const db = getServiceDb();
    await reconcileLinkedEntries(db, scope).catch(() => undefined);
    const [i, c] = await Promise.all([investmentForLedger(db, scope, tx.id).catch(() => null), isCardBillPayment(db, tx.id).catch(() => false)]);
    setInvest(i); setCardBill(c); setLoaded(true);
  }, [scope, tx.id]);
  useEffect(() => { void load(); }, [load, tx.txn_kind]);

  const run = async (task: () => Promise<unknown>, message: string) => {
    setBusy(true);
    try { await task(); await load(); onChanged(); showToast(message, 'success', 'ledger-classify'); }
    catch (e) { Alert.alert('Couldn’t change it', e instanceof Error ? e.message : 'Please try again.'); }
    finally { setBusy(false); }
  };
  const box = (children: ReactNode) => <View style={{ marginTop: 14, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, padding: 14 }}>{children}</View>;
  if (!loaded) return null;

  if (invest) {
    const kind = TXN_KIND_LABELS[invest.txn.kind].toLowerCase();
    return box(<>
      <View style={{ alignSelf: 'flex-start', borderRadius: radius.pill, backgroundColor: tint(palette.emerald, 0.14), paddingHorizontal: 10, paddingVertical: 3, marginBottom: 6 }}>
        <Text style={{ color: palette.accentText, ...type.captionStrong }}>Investment</Text>
      </View>
      <Text style={{ color: colors.text, ...type.bodyStrong }}>Recorded as a {kind} {invest.txn.kind === 'redemption' ? 'from' : 'to'} {invest.planName}</Text>
      <Text style={{ color: colors.muted, ...type.caption, marginTop: 4 }}>{invest.txn.kind === 'redemption' ? 'Money back from your investment: not counted as income.' : 'Money moved into your investment: not counted as spending.'} Your recorded balance still includes it.</Text>
      <View style={{ marginTop: 10 }}><Button title="Remove from investments" kind="ghost" busy={busy} onPress={() => Alert.alert('Remove from investments?', `It counts as ordinary ${tx.direction === 'expense' ? 'spending' : 'income'} again.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => void run(() => unlinkLedger(getServiceDb(), scope, tx.id), 'Removed from investments') },
      ])} /></View>
    </>);
  }

  if (cardBill) {
    return box(<>
      <Text style={{ color: colors.text, ...type.bodyStrong }}>Credit-card bill payment</Text>
      <Text style={{ color: colors.muted, ...type.caption, marginTop: 4 }}>Not counted as spending again: the card purchases were counted when you made them.</Text>
      <View style={{ marginTop: 10 }}><Button title="Not a card bill" kind="ghost" busy={busy} onPress={() => void run(async () => {
        await unmarkCardBillPayment(getServiceDb(), scope, tx.id);
        if (session) void syncPendingTransactions(session);
      }, 'Counts as a payment again')} /></View>
    </>);
  }

  const canInvest = !ledgerIneligibility(tx, split);
  const canCardBill = tx.direction === 'expense' && (tx.txn_kind ?? 'payment') === 'payment' && !tx.possible_duplicate_of && !split && !tx.deleted_at;
  if (!canInvest && !canCardBill) return null;
  return <>
    {box(<>
      <Text style={{ color: colors.text, ...type.bodyStrong }}>{tx.direction === 'expense' ? 'An investment or a card bill?' : 'Money back from an investment?'}</Text>
      <Text style={{ color: colors.muted, ...type.caption, marginTop: 4, marginBottom: space.sm }}>
        {tx.direction === 'expense' ? 'Paying into a SIP, or paying off a credit card, isn’t new spending. Mark it so it isn’t counted twice.' : 'A redemption is your own money coming back, not income.'}
      </Text>
      {canInvest ? <Button title="Record as investment" kind="ghost" onPress={() => setRecording(true)} /> : null}
      {canCardBill ? <Button title="It’s a credit-card bill payment" kind="ghost" busy={busy} onPress={() => Alert.alert('Credit-card bill payment?',
        'The purchases on the card were already counted when you made them, so this payment won’t be counted as spending again. It’s marked as a transfer.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Mark it', onPress: () => void run(async () => {
            await markCardBillPayment(getServiceDb(), scope, tx.id);
            if (session) void syncPendingTransactions(session);
          }, 'Marked as a card bill payment') },
        ])} /> : null}
    </>)}
    <RecordFromLedgerSheet tx={recording ? tx : null} scope={scope} colors={colors} onClose={() => setRecording(false)}
      onDone={() => { setRecording(false); void load().then(onChanged); showToast('Recorded as an investment', 'success', 'ledger-classify'); }} />
  </>;
}
