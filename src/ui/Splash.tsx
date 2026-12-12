import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, StyleSheet, Text, View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import { palette } from '../../theme';
import { useReduceMotion } from './motion';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

// Match the native image's 200dp canvas and keep the logo centered for the handoff.
const MARK_CANVAS = 200;
const REVEAL_MS = 430;
const EXIT_MS = 180;
const SAFETY_MS = 6000;

export function Splash({ ready, onFinish }: { ready: boolean; onFinish?: () => void }) {
  const reduce = useReduceMotion();
  const reveal = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const [done, setDone] = useState(false);
  const [forced, setForced] = useState(false);
  const [logoLoaded, setLogoLoaded] = useState(false);
  const latest = useRef({ reduce, onFinish });
  latest.current = { reduce, onFinish };
  const canExit = forced || (ready && logoLoaded);

  useEffect(() => {
    if (done) return;
    const timer = setTimeout(() => setForced(true), SAFETY_MS);
    return () => clearTimeout(timer);
  }, [done]);

  useEffect(() => {
    if (!canExit) return;
    let active = true;
    let animation: Animated.CompositeAnimation | undefined;
    const finish = () => {
      if (!active) return;
      setDone(true);
      latest.current.onFinish?.();
    };
    const frame = requestAnimationFrame(() => {
      void SplashScreen.hideAsync().catch(() => undefined).then(() => {
        if (!active) return;
        if (latest.current.reduce || forced) { finish(); return; }
        animation = Animated.sequence([
          Animated.timing(reveal, { toValue: 1, duration: REVEAL_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
          Animated.timing(opacity, { toValue: 0, duration: EXIT_MS, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        ]);
        animation.start(({ finished }) => { if (finished) finish(); });
      });
    });
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      animation?.stop();
    };
  }, [canExit, forced, opacity, reveal]);

  if (done) return null;
  const ring = reveal.interpolate({ inputRange: [0, 0.35, 1], outputRange: [0, 0.75, 0.16] });
  return <Animated.View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[StyleSheet.absoluteFill, styles.surface, { opacity }]}>
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: reveal }]}>
      <Svg width="100%" height="100%">
        <Defs><RadialGradient id="launchGlow" cx="50%" cy="48%" rx="65%" ry="60%">
          <Stop offset="0%" stopColor={palette.purpleFill} />
          <Stop offset="52%" stopColor={palette.purpleHeroStart} />
          <Stop offset="100%" stopColor={palette.splashBase} />
        </RadialGradient></Defs>
        <Rect width="100%" height="100%" fill="url(#launchGlow)" />
      </Svg>
    </Animated.View>
    <View style={styles.center}>
      <Animated.View style={[styles.orbit, {
        opacity: ring,
        transform: [{ scale: reveal.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1.45] }) }],
      }]} />
      <Animated.View style={{
        transform: [
          { translateY: reveal.interpolate({ inputRange: [0, 1], outputRange: [0, -22] }) },
          { scale: reveal.interpolate({ inputRange: [0, 0.65, 1], outputRange: [1, 1.13, 1.06] }) },
        ],
      }}>
        <Image source={require('../../assets/splash-purple-mark.png')} style={styles.mark} resizeMode="contain"
          fadeDuration={0} onLoadEnd={() => setLogoLoaded(true)} />
      </Animated.View>
      <Animated.View style={[styles.label, {
        opacity: reveal.interpolate({ inputRange: [0, 0.28, 0.85, 1], outputRange: [0, 0, 1, 1] }),
        transform: [{ translateY: reveal.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }],
      }]}>
        <Text style={styles.wordmark} maxFontSizeMultiplier={1.4}>VELNORA</Text>
      </Animated.View>
    </View>
  </Animated.View>;
}

const styles = StyleSheet.create({
  surface: { backgroundColor: palette.splashBase, alignItems: 'center', justifyContent: 'center', zIndex: 999 },
  center: { alignItems: 'center', justifyContent: 'center' },
  mark: { width: MARK_CANVAS, height: MARK_CANVAS },
  orbit: { position: 'absolute', width: 138, height: 138, borderRadius: 69, borderWidth: 1, borderColor: palette.onNavy },
  label: { position: 'absolute', top: 142, alignItems: 'center' },
  wordmark: { color: palette.onNavy, fontSize: 19, fontWeight: '600', letterSpacing: 5 },
});
