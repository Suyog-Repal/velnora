import { useId, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { isDarkScheme, palette, shade } from '../../theme';
/** Seamless absolute background shared by financial hero cards. */
export function PurpleGradient({ dark = isDarkScheme(), width, height, lightStops }: {
  dark?: boolean; width?: number; height?: number; lightStops?: readonly [string, string];
}) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const id = 'purple' + useId().replace(/[^A-Za-z0-9_]/g, '');
  return <View pointerEvents="none" style={StyleSheet.absoluteFill}
    onLayout={({ nativeEvent: { layout } }) => setSize(old => old.width === layout.width && old.height === layout.height ? old : { width: layout.width, height: layout.height })}>
    <Svg width={width ?? size.width} height={height ?? size.height} style={StyleSheet.absoluteFill}>
      <Defs><LinearGradient id={id} x1="0%" y1="0%" x2="100%" y2="100%">
        <Stop offset="0%" stopColor={dark ? shade(palette.purpleHeroStart, 0.25) : lightStops?.[0] ?? palette.purpleHeroStart} />
        <Stop offset="100%" stopColor={dark ? shade(palette.purpleFill, 0.25) : lightStops?.[1] ?? palette.purpleFill} />
      </LinearGradient></Defs>
      <Rect width={width ?? size.width} height={height ?? size.height} fill={'url(#' + id + ')'} />
    </Svg>
  </View>;
}
