import { BRAND_EMERALD, palette, PURPLE_ACCENT_TEXT, shade, themeColors } from '../../tokens.ts';

export const WELCOME_GUTTER = 22;

export function welcomeLayout(width: number, safeHeight: number) {
  const height = Math.max(220, Math.min(262, Math.floor(safeHeight - 420)));
  const scale = height / 262;
  const contentWidth = Math.max(0, width - WELCOME_GUTTER * 2);
  return {
    height, scale,
    balanceWidth: Math.min(292 * scale, contentWidth * 0.82),
    balanceHeight: 176 * scale,
    transactionsWidth: Math.min(266 * scale, contentWidth),
    transactionsTop: 132 * scale,
    transactionsHeight: 112 * scale,
  };
}

export const welcomeLightGradient = [PURPLE_ACCENT_TEXT.light, palette.purpleGradientBright] as const;

export function welcomeColors(dark: boolean) {
  return {
    ...themeColors(dark),
    border: dark ? palette.darkBorder : palette.welcomeBorder,
    accent: dark ? palette.purpleGradientBright : palette.purpleFill,
    accentText: dark ? PURPLE_ACCENT_TEXT.dark : PURPLE_ACCENT_TEXT.light,
    primary: palette.purpleFill,
    onPrimary: palette.onNavy,
    successText: dark ? BRAND_EMERALD.dark : BRAND_EMERALD.light,
    successTint: dark ? BRAND_EMERALD.darkSoft : BRAND_EMERALD.lightSoft,
    gradientFallback: dark ? shade(palette.purpleHeroStart, 0.25) : welcomeLightGradient[0],
  };
}
