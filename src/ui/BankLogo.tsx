import { memo } from 'react';
import { Banknote } from 'lucide-react-native';
import { palette } from '../../theme';
import { Image, Text, View } from 'react-native';
import { Landmark } from '../../icons';
import { resolveBankLogo } from './bankLogoModel';
import { BANK_LOGOS } from './bankLogoAssets';
import { readableOn, type Colors } from './common';

/**
 * One bank mark for every place an account appears. Shows the bundled logo file when there is one (assets/banks,
 * offline), otherwise a coloured initials badge, never a broken image. `name` covers custom banks and accounts whose key
 * is not stored yet: it is resolved through the registry.
 */
export const BankLogo = memo(function BankLogo({ bankKey, name, size = 40, shape = 'rounded', colors, cash = false }: {
  bankKey?: string | null;
  name?: string | null;
  size?: number;
  shape?: 'rounded' | 'circle';
  colors: Colors;
  cash?: boolean;
}) {
  const { bank, asset: logo, kind } = resolveBankLogo(BANK_LOGOS, bankKey, name, cash);
  const radius = shape === 'circle' ? size / 2 : Math.round(size * 0.28);
  const frame = { width: size, height: size, borderRadius: radius, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' as const, alignItems: 'center' as const, justifyContent: 'center' as const };

  if (kind === 'cash') return <View style={[frame, { backgroundColor: colors.canvas2 ?? colors.card }]}><Banknote size={size * 0.55} color={palette.report} /></View>;
  if (logo !== undefined) {
    // Logos are drawn for light backgrounds: a white plate keeps them legible in the dark theme too.
    return <View style={[frame, { backgroundColor: palette.onNavy }]} accessible accessibilityRole="image" accessibilityLabel={`${bank.name} logo`}>
      <Image source={logo} style={{ width: size * 0.78, height: size * 0.78 }} resizeMode="contain" />
    </View>;
  }

  const ink = readableOn(bank.color);
  if (!bank.monogram) {
    return <View style={[frame, { backgroundColor: bank.color }]} accessible accessibilityRole="image" accessibilityLabel={bank.name}>
      <Landmark size={size * 0.5} color={ink} />
    </View>;
  }
  const letters = bank.monogram.length;
  const fontSize = size * (letters <= 1 ? 0.46 : letters === 2 ? 0.38 : letters === 3 ? 0.3 : 0.25);
  return <View style={[frame, { backgroundColor: bank.color }]} accessible accessibilityRole="image" accessibilityLabel={bank.name}>
    <Text style={{ color: ink, fontWeight: '800', fontSize, letterSpacing: letters > 2 ? 0 : 0.3 }} numberOfLines={1} allowFontScaling={false}>{bank.monogram}</Text>
  </View>;
});
