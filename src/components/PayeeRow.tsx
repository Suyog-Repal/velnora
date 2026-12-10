import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { palette } from '../../theme';
import { type } from '../../typography';
import type { PersonAggregate } from '../services/peopleService';
import type { Colors } from '../ui/common';
import { Tap } from '../ui/rows';
import { payeeAvatarTint, payeeInitials } from './payeeRowModel';
import { signedAmount } from './transactionRowModel';

const avatarSize = 42;
const nameGap = 12;
const currentYearDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const pastYearDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export const PayeeRow = memo(function PayeeRow({ payee, divider, colors, onOpen }: {
  payee: PersonAggregate; divider: boolean; colors: Colors; onOpen: (key: string) => void;
}) {
  const [backgroundColor, avatarText] = payeeAvatarTint(payee.name, colors.canvas === palette.darkCanvas);
  const last = new Date(payee.lastAt);
  const dateFormat = last.getFullYear() === new Date().getFullYear() ? currentYearDate : pastYearDate;
  const count = `${payee.count} transaction${payee.count === 1 ? '' : 's'}`;
  const summary = Number.isNaN(last.getTime()) ? count : `${count} · Last ${dateFormat.format(last)}`;
  const received = payee.incomingPaise > 0 ? signedAmount('income', payee.incomingPaise) : null;
  const paid = payee.outgoingPaise > 0 ? signedAmount('expense', payee.outgoingPaise) : null;
  const label = [payee.name, summary, received && `Received ${received}`, paid && `Paid ${paid}`].filter(Boolean).join(', ');

  return <Tap onPress={() => onOpen(payee.key)} label={label} style={styles.row}>
    <View style={[styles.avatar, { backgroundColor }]}>
      <Text style={[styles.initials, { color: avatarText }]}>{payeeInitials(payee.name)}</Text>
    </View>
    <View style={styles.details}>
      <Text numberOfLines={1} style={[styles.name, { color: colors.text }]}>{payee.name}</Text>
      <Text numberOfLines={1} style={[type.caption, { color: colors.muted, marginTop: 2 }]}>{summary}</Text>
    </View>
    <View style={styles.amounts}>
      {received && <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.amount, { color: palette.incomeText }]}>{received}</Text>}
      {paid && <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.amount, { color: colors.text }]}>{paid}</Text>}
    </View>
    {divider && <View pointerEvents="none" style={[styles.divider, { backgroundColor: colors.border }]} />}
  </Tap>;
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 64, paddingVertical: 11 },
  avatar: { width: avatarSize, height: avatarSize, borderRadius: avatarSize / 2, justifyContent: 'center', alignItems: 'center' },
  initials: { fontSize: 14, fontWeight: '600' },
  details: { flex: 1, minWidth: 0, marginLeft: nameGap, marginRight: 10 },
  name: { fontSize: 15, lineHeight: 20, fontWeight: '500' },
  amounts: { alignItems: 'flex-end', flexShrink: 0, maxWidth: '40%' },
  amount: { fontSize: 14, lineHeight: 19, fontWeight: '500', fontVariant: ['tabular-nums'] },
  divider: { position: 'absolute', left: avatarSize + nameGap, right: 0, bottom: 0, height: StyleSheet.hairlineWidth },
});
