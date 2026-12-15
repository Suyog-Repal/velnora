import { memo } from 'react';
import { Image, StyleSheet, Text, View, type ImageSourcePropType } from 'react-native';
import { palette } from '../../theme';
import { resolvePaymentAppLogo } from './paymentAppLogoModel';
import type { Colors } from './common';

const ASSETS: Readonly<Record<string, ImageSourcePropType>> = {
  'com.google.android.apps.nbu.paisa.user': require('../../assets/payment-apps/google-pay.png'),
  'com.phonepe.app': require('../../assets/payment-apps/phonepe.png'),
  'net.one97.paytm': require('../../assets/payment-apps/paytm.png'),
  'in.org.npci.upiapp': require('../../assets/payment-apps/bhim.png'),
  'com.dreamplug.androidapp': require('../../assets/payment-apps/cred.png'),
  'com.truecaller': require('../../assets/payment-apps/truecaller.png'),
  'in.amazon.mShop.android.shopping': require('../../assets/payment-apps/amazon-pay-icon.png'),
};
export const hasPaymentAppLogo = (appId: string) => resolvePaymentAppLogo(appId, ASSETS).asset !== undefined;

export const PaymentAppLogo = memo(function PaymentAppLogo({ appId, size, colors }: { appId: string; size: number; colors: Colors }) {
  const { asset, initials } = resolvePaymentAppLogo(appId, ASSETS);
  return <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, borderRadius: size * 0.3, borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.onNavy }}>
    {asset ? <Image source={asset} style={{ width: size * 0.76, height: size * 0.76 }} resizeMode="contain" /> :
      <Text allowFontScaling={false} style={{ color: palette.purpleFill, fontSize: size * 0.34, fontWeight: '600' }}>{initials}</Text>}
  </View>;
});
