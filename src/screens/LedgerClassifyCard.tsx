import { restorableCategory } from '../ui/transactionPresentation';
import { TransactionRepository } from '../db/repositories/transactionRepository';
/**
 * On a transaction's details: was this payment really an investment, or a credit-card bill? Both stop it from being
 * counted as ordinary spending (or income), each for its own reason. Nothing is ever decided automatically: a payment
 * to PhonePe or Groww may be anything, so the person chooses.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { CreditCard, PieChart, Receipt, TrendingUp } from 'lucide-react-native';
import { IconTile, QuickActionTile, SectionLabel } from '../ui/display';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { palette, radius } from '../../theme';
import { categoryLabel, toTitleCase } from '../utils/format';
import { type Colors } from '../ui/common';
import { showToast } from '../ui/Toast';
import { getServiceDb, syncPendingTransactions } from '../services/transactionService';
import { markCardBillPayment, unmarkCardBillPayment } from '../services/cardBillService';
import { investmentForLedger, ledgerIneligibility, reconcileLinkedEntries, unlinkLedger, type LedgerInvestment } from '../investments/txnService';
import { RecordFromLedgerSheet } from '../investments/InvestmentTxnUi';
import type { Session, TransactionEntity } from '../db/types';

export function LedgerClassifyCard({ tx, split, session, colors, onChanged, onSplit }: {
  tx: TransactionEntity; split: boolean; session: Session | null; colors: Colors; /** After any change: re-read the transaction and the totals. */ onChanged: () => void; onSplit?: () => void;
}) {
  const scope = tx.user_id ?? null;
  const [invest, setInvest] = useState<LedgerInvestment | null>(null);
  const [cardBill, setCardBill] = useState(false);
  const [restoreName, setRestoreName] = useState(tx.category);
  const [loaded, setLoaded] = useState(false);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const db = getServiceDb();
    await reconcileLinkedEntries(db, scope).catch(() => undefined);
    const [i, c] = await Promise.all([investmentForLedger(db, scope, tx.id).catch(() => null), db.getFirstAsync<{ classification: string }>('SELECT classification FROM v_transaction_presentation WHERE id = ? AND user_id IS ?', tx.id, scope).then((row) => row?.classification === 'card_bill').catch(() => false)]);
    setInvest(i); setCardBill(c); setLoaded(true);
    if (i || c) setRestoreName((await restorableCategory(db, tx)).category);
  }, [scope, tx.id, tx.category, tx.category_id, tx.direction]);
  useEffect(() => { void load().catch(() => undefined); }, [load, tx.txn_kind]);

  const run = async (task: () => Promise<unknown>, message: string) => {
    setBusy(true);
    try { await task(); await load(); onChanged(); showToast(message, 'success', 'ledger-classify'); }
    catch (e) { Alert.alert('Couldn’t change it', e instanceof Error ? e.message : 'Please try again.'); }
    finally { setBusy(false); }
  };
  const box = (children: ReactNode) => <View style={{ marginTop: 14, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, padding: 14 }}>{children}</View>;
  const splitTile = onSplit ? <QuickActionTile colors={colors} label="Split this" icon={<Receipt size={19} color={palette.report} />} highlighted onPress={onSplit} /> : null;
  const actions = (tiles: ReactNode) => <><SectionLabel colors={colors}>Quick actions</SectionLabel><View style={{ flexDirection: 'row', gap: 8 }}>{tiles}</View>
    <Text style={{ color: colors.muted, fontSize: 12, marginTop: 8 }}>Split with friends, or mark it as an investment or card bill so it isn't counted as spending twice.</Text></>;
  if (!loaded) return null;

  if (invest || cardBill) {
    const Icon = invest ? PieChart : CreditCard;
    const tone = invest ? palette.report : colors.muted;
    const label = invest ? 'Remove from investments' : 'Remove card bill payment';
    const title = invest ? (invest.txn.kind === 'redemption' ? 'Redemption from ' : 'Contribution to ') + toTitleCase(invest.planName) : 'Credit card bill payment';
    const bank = tx.bank_name ? 'Your ' + tx.bank_name + ' balance' : 'Your account balance';
    const note = invest ? (tx.direction === 'income' ? 'Not counted as income. ' + bank + ' still reflects the money received.' : 'Not counted as spending. ' + bank + ' still reflects the money that left your account.')
      : 'Not counted as spending. The purchases were already counted when you made them.';
    const remove = () => Alert.alert(label + '?', 'This returns the transaction to its ordinary category.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void run(async () => {
        const restore = await restorableCategory(getServiceDb(), tx);
        if (invest) await unlinkLedger(getServiceDb(), scope, tx.id);
        else {
          await unmarkCardBillPayment(getServiceDb(), scope, tx.id);
        }
        if (restore.category !== tx.category || restore.category_id !== tx.category_id) {
          await new TransactionRepository(getServiceDb()).update(tx.id, restore);
        }
        if (session && (!invest || restore.category !== tx.category || restore.category_id !== tx.category_id)) void syncPendingTransactions(session);
      }, invest ? 'Removed from investments' : 'Removed card bill payment') },
    ]);
    return <>
      {box(<>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
          <IconTile color={tone} size={40}><Icon color={tone} size={18} /></IconTile>
          <Text style={{ color: colors.text, flex: 1, fontSize: 14, fontWeight: '500' }}>{title}</Text>
        </View>
        <Text style={{ color: colors.muted, fontSize: 12, paddingTop: 10, marginTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>{note}</Text>
      </>)}
      <Pressable onPress={remove} disabled={busy} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center', alignItems: 'center' }}>
        <Text style={{ color: palette.report, fontSize: 13, fontWeight: '500' }}>{label}</Text>
      </Pressable>
      <Text style={{ color: colors.muted, textAlign: 'center', fontSize: 12 }}>It goes back to {categoryLabel(restoreName)}</Text>
    </>;
  }

  const canInvest = !ledgerIneligibility(tx, split);
  const canCardBill = tx.direction === 'expense' && (tx.txn_kind ?? 'payment') === 'payment' && !tx.possible_duplicate_of && !split && !tx.deleted_at;
  if (!canInvest && !canCardBill) return splitTile ? actions(splitTile) : null;
  return <>
    {actions(<>{splitTile}
      {canInvest && <QuickActionTile label="Investment" colors={colors} icon={<TrendingUp size={19} color={palette.report} />} onPress={() => setRecording(true)} />}
      {canCardBill && <QuickActionTile label="Card bill" colors={colors} icon={<CreditCard size={19} color={palette.report} />} onPress={() => { if (busy) return; Alert.alert('Credit-card bill payment?',
        'The purchases on the card were already counted when you made them, so this payment won’t be counted as spending again. It’s marked as a transfer.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Mark it', onPress: () => void run(async () => {
            await markCardBillPayment(getServiceDb(), scope, tx.id);
            if (session) void syncPendingTransactions(session);
          }, 'Marked as a card bill payment') },
        ]); }} />}
    </>)}
    <RecordFromLedgerSheet tx={recording ? tx : null} scope={scope} colors={colors} onClose={() => setRecording(false)}
      onDone={() => { setRecording(false); void load().then(onChanged); showToast('Recorded as an investment', 'success', 'ledger-classify'); }} />
  </>;
}
