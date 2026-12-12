import { memo } from 'react';
import { Image, Text, View, StyleSheet } from 'react-native';
import { palette } from '../../theme';
import type { Colors } from './common';
import { PaymentAppLogo } from './PaymentAppLogo';
import { resolvePlatform } from '../investments/displayModel';
export const PlatformLogo = memo(function PlatformLogo({ platformId, name, size = 24, colors }: { platformId?: string; name?: string; size?: number; colors: Colors }) {
  const { packageId, assetKey, initials } = resolvePlatform(platformId, name);
  if (assetKey === 'groww') return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, borderRadius: size * 0.3, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.onNavy }}>
    <Image source={require('../../assets/platforms/groww.png')} style={{ width: size * 0.8, height: size * 0.8 }} resizeMode="contain" />
  </View>;
  if (packageId) return <PaymentAppLogo appId={packageId} size={size} colors={colors} />;
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, borderRadius: size * 0.3, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.emeraldSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
    <Text allowFontScaling={false} style={{ fontSize: size * 0.42, color: palette.report, fontWeight: '500' }}>{initials}</Text>
  </View>;
});
