import { useEffect, useState } from 'react';
import { Keyboard, ScrollView, Text, View } from 'react-native';
import { palette } from '../../theme';
import type { TransactionEntity } from '../db/types';
import { listKnownPayees, previewRemember, type NamePreview } from '../services/merchantAliasService';
import { matchPayees, samePayee } from '../services/payeeIdentity';
import { getServiceDb } from '../services/transactionService';
import { PersonChip } from '../screens/SplitEditor';
import { Segmented, type Colors } from '../ui/common';
import { toTitleCase } from '../utils/format';

export type KnownPayee = { name: string; linked?: readonly string[] };

/** The payees already in this account, most recent first. Loaded while `active`. */
export function useKnownPayees(active: boolean, scope: string | null): KnownPayee[] {
  const [known, setKnown] = useState<KnownPayee[]>([]);
  useEffect(() => {
    if (!active) return;
    let live = true;
    setKnown([]);
    try { void listKnownPayees(getServiceDb(), scope).then((rows) => { if (live) setKnown(rows); }).catch(() => undefined); } catch { /* suggestions are optional */ }
    return () => { live = false; };
  }, [active, scope]);
  return known;
}

/** Existing payees that fit what is typed, so the same one is picked instead of a second one being created. */
export function PayeeSuggestions({ query, known, colors, onPick, exclude }: {
  query: string; known: readonly KnownPayee[]; colors: Colors; onPick: (name: string) => void; exclude?: string;
}) {
  const names = matchPayees(query, known).filter((name) => !samePayee(name, query) && !(exclude && samePayee(name, exclude))).slice(0, 12);
  if (!names.length) return null;
  return <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} style={{ marginBottom: 4 }}>
    {names.map((name) => <PersonChip tinted key={name} label={toTitleCase(name)} active={false} colors={colors} onPress={() => { onPick(name.trim()); Keyboard.dismiss(); }} />)}
  </ScrollView>;
}

const payments = (n: number) => `${n} payment${n === 1 ? '' : 's'}`;

/** "This transaction only" or "Remember this alias", with what remembering would change. */
export function RenameChoice({ tx, name, remember, onChange, colors }: {
  tx: TransactionEntity; name: string; remember: boolean; onChange: (remember: boolean) => void; colors: Colors;
}) {
  const [preview, setPreview] = useState<NamePreview | null>(null);
  useEffect(() => {
    let live = true;
    setPreview(null);
    const timer = setTimeout(() => {
      // The sheet shows the saved name; the preview needs the stored row.
      void previewRemember(getServiceDb(), tx.user_id, tx.id, name).then((next) => { if (live) setPreview(next); }).catch(() => undefined);
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [tx.id, tx.user_id, name]);
  const blocked = preview?.canRemember === false;
  useEffect(() => { if (blocked && remember) onChange(false); }, [blocked, remember, onChange]);
  const bank = toTitleCase(tx.source_name ?? tx.original_counterparty ?? tx.counterparty);
  const target = toTitleCase(preview?.target ?? name);
  const text = blocked ? 'The bank did not say who this was for, so only this transaction can be renamed.'
    : !remember ? `Only this transaction will show “${toTitleCase(name)}”. Other payments stay as they are.`
      : !preview ? 'Checking your other payments…'
        : `Past and future payments from “${bank}” will show “${target}” (${payments(preview.affected)} now).${preview.existing ? ` They will be grouped with the ${payments(preview.existing)} already under that name.` : ''} Amounts and expected payments do not change.`;
  return <View style={{ marginBottom: 14, gap: 8 }}>
    <Segmented purple colors={colors} value={remember ? 'always' : 'once'} disabled={blocked ? ['always'] : undefined} onChange={(value) => onChange(value === 'always')}
      options={[['once', 'This transaction only'], ['always', 'Remember this alias']] as const} />
    <Text accessibilityLiveRegion="polite" style={{ color: colors.muted, fontSize: 12 }}>{text}</Text>
    {remember && !!preview?.otherVpas && <Text style={{ color: palette.amber, fontSize: 12 }}>
      “{bank}” also appears with {preview.otherVpas === 1 ? 'another UPI ID' : `${preview.otherVpas} other UPI IDs`}, which may be someone else.{tx.payee_vpa ? ' Those payments will not be renamed.' : ' Choose “This transaction only” if you are not sure.'}
    </Text>}
  </View>;
}
