/** 'system' follows the device's light/dark setting. */
export type ThemeMode = 'light' | 'dark' | 'system';

const purpleFill = '#6C4CF1';

export const palette = {
  navy: '#13241F',
  navyDeep: '#0C1512',
  emerald: '#6C4CF1',
  emeraldSoft: '#EFEBFF',
  ink: '#16141F',
  muted: '#6E6A80', // spec #64736D deepened a touch: >= 4.5:1 on every light surface, incl. the secondary background #F1EFF8 // >= 4.5:1 on canvas and white (soft green-grey)
  canvas: '#F7F6FB',
  card: '#FFFFFF',
  border: '#ECEAF4',
  danger: '#D95C67',
  dangerDeep: '#B83A47', // filled expense surfaces (white text 5.6:1)
  warning: '#C9892B',
  darkCanvas: '#0F0E14',
  darkCard: '#1A1822',
  darkBorder: '#2A2736',
  darkText: '#F2F0F8',
  darkMuted: '#9A96AD',
  // Charcoal surfaces of the dark theme (Uber-inspired, no navy): secondary background, elevated surface, input, navigation.
  darkCanvas2: '#17151F',
  darkElevated: '#25222F',
  darkInput: '#211E2A',
  darkNav: '#17151F',
  darkFaint: '#77827C',
  // Light theme: secondary background, input surface, faint text.
  canvas2: '#F1EFF8',
  input: '#F7F6FB',
  faint: '#89958F',
  emeraldDeep: '#087653',
  // Supporting accents (Quick Access tiles, expected payments, reports). Re-derived per scheme by applyScheme.
  info: '#2F6FB5',
  report: purpleFill,
  purpleFill,
  investmentText: '#3B4FC4',
  sheetScrim: 'rgba(10,8,18,0.57)',
  successBg: '#E3F6EE',
  warningBg: '#FFF3DC',
  dangerBg: '#FDE8EA',
  infoBg: '#E8ECFF',
  neutralBg: '#F1EFF8',
  chartBar: '#C9B8FA',
  calendarGreenFill: '#DDF3E7',
  calendarRing: '#6C4CF161',
  divider: '#F0EEF6',
  purpleFormCanvas: '#F5F3F9',
  purpleFormBorder: '#E1DDED',
  splashBase: '#2D174E',
  purpleHeroStart: '#42247F',
  purpleGradientBright: '#7B5CF6',
  welcomeBorder: '#E6E3F0',
  checkboxBorder: '#746E83',
  foodOrange: '#F97316',
  black: '#000000',
  amber: '#A86B12',
  // Text/icons drawn on the navy hero surfaces (balance card, profile header, splash).
  onNavy: '#FFFFFF',
  onNavyMuted: '#B9C9D7',
  onNavySoft: '#C8D5DF',
  expenseOnNavy: '#FF9AA3', // coral that keeps 7:1 on navy
  navyBorder: '#2A3B35',
  errorStrong: '#DC2626',
  // Home summary card gradient: darkened shades of the accent, set by applyScheme.
  heroStart: '#0A5A46',
  heroEnd: '#07382C',
  incomeOnHero: '#8EF0CF',
  // Text-safe variants (>= 4.5:1 on the current surface). Re-derived by applyScheme.
  accentText: '#4A32C4',
  expenseText: '#B83A47',
  // Money in is always green, whatever accent is chosen (transaction rows, day totals). Re-derived by applyScheme.
  income: '#07865F',
  incomeText: '#07865F',
};

function channel(v: number): number { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
/** WCAG relative luminance of #RRGGBB. */
export function luminanceOf(hex: string): number {
  const m = /^#?([0-9a-f]{6})/i.exec(hex.trim());
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminanceOf(a), luminanceOf(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const toHex = (n: number) => Math.round(n).toString(16).padStart(2, '0');
/** Nudges `color` toward black (light surface) or white (dark surface) until it reads at >= `min`:1 on `bg`. Keeps the hue. */
export function ensureContrast(color: string, bg: string, min = 4.5): string {
  const m = /^#?([0-9a-f]{6})/i.exec(color.trim());
  if (!m) return color;
  const target = luminanceOf(bg) > 0.5 ? 0 : 255;
  const n = parseInt(m[1], 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  let out = color;
  for (let step = 0; step <= 20 && contrastRatio(out, bg) < min; step += 1) {
    const t = step * 0.05;
    out = `#${rgb.map((v) => toHex(v + (target - v) * t)).join('')}`;
  }
  return out;
}

/** Multiplies each RGB channel by `factor` (< 1 darkens), keeping the hue. */
export function shade(color: string, factor: number): string {
  const m = /^#?([0-9a-f]{6})/i.exec(color.trim());
  if (!m) return color;
  const n = parseInt(m[1], 16);
  return `#${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => toHex(v * factor)).join('')}`;
}

let currentDark = false;
export const BRAND_EMERALD = { dark: '#5FD3A6', light: '#12805C', darkSoft: '#12302A', lightSoft: '#E3F6EE' } as const;
export const PURPLE_ACCENT_TEXT = { light: '#4A32C4', dark: '#C9BDFF' } as const;
export function applyScheme(dark: boolean): void {
  currentDark = dark;
  palette.emerald = purpleFill;
  palette.emeraldSoft = dark ? '#2A2450' : '#EFEBFF';
  palette.successBg = dark ? '#12302A' : '#E3F6EE';
  palette.warningBg = dark ? '#3A2D10' : '#FFF3DC';
  palette.dangerBg = dark ? '#3A1820' : '#FDE8EA';
  palette.infoBg = dark ? '#1E2447' : '#E8ECFF';
  palette.neutralBg = dark ? '#25222F' : '#F1EFF8';
  palette.chartBar = dark ? '#4A3F8F' : '#C9B8FA';
  palette.calendarGreenFill = dark ? '#173B33' : '#DDF3E7';
  palette.calendarRing = dark ? '#7B5CF680' : '#6C4CF161';
  palette.divider = dark ? '#25222F' : '#F0EEF6';
  palette.heroStart = dark ? '#2D174E' : '#42247F';
  palette.heroEnd = dark ? '#1E1239' : '#5032B0';
  palette.info = dark ? '#63B7F5' : '#2F6FB5';
  palette.investmentText = dark ? '#A9B7FF' : '#3B4FC4';
  palette.report = dark ? PURPLE_ACCENT_TEXT.dark : PURPLE_ACCENT_TEXT.light;
  palette.checkboxBorder = dark ? '#AAA5B9' : '#746E83';
  palette.amber = dark ? '#F0C36B' : '#8A5300';
  // Text colours must read on every surface of the scheme, so they are checked against the least contrasting one
  // (light: the secondary background; dark: the elevated surface), which covers cards, page and inputs too.
  const surface = dark ? palette.darkElevated : palette.canvas2;
  palette.accentText = palette.report;
  palette.expenseText = ensureContrast(dark ? '#FF8FA8' : '#B3264F', surface);
  palette.income = dark ? BRAND_EMERALD.dark : BRAND_EMERALD.light;
  palette.incomeText = ensureContrast(palette.income, surface);
}
export const isDarkScheme = (): boolean => currentDark;

/** `color` at ~12% alpha: icon plates / soft fills that work on both light and dark surfaces. */
export const tint = (color: string, alpha = 0.12): string => `${color}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`;

/** Shared layout tokens so spacing / radius / elevation stop being re-invented per component. */
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24 } as const;
export const radius = { sm: 10, md: 14, lg: 18, xl: 24, pill: 999 } as const;
export const control = { height: 48, buttonHeight: 52, minTouch: 44, chipHeight: 36 } as const;
/** Screen gutters and bottom-navigation metrics. */
export const layout = { gutter: 20, sectionGap: 24, navHeight: 64, navPill: { width: 56, height: 30 } } as const;
/** Standard icon grid: one stroke width everywhere, three sizes. */
export const iconSize = { sm: 16, md: 20, lg: 24, stroke: 2 } as const;
/** One restrained elevation for floating surfaces (FAB); cards rely on a border instead of a shadow. */
export const elevation = {
  card: { shadowColor: '#0B2A24', shadowOpacity: 0.05, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  fab: { shadowColor: '#000', shadowOpacity: 0.22, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
} as const;

/**
 * Semantic colour roles resolved per scheme. Components should read these instead of picking raw hex values.
 * `primary` follows the user's chosen accent.
 */
export function semantic(dark: boolean) {
  return {
    primary: palette.emerald,
    primarySoft: dark ? `${palette.emerald}38` : palette.emeraldSoft,
    secondary: palette.navy,
    background: dark ? palette.darkCanvas : palette.canvas,
    surface: dark ? palette.darkCard : palette.card,
    surfaceMuted: dark ? palette.darkElevated : palette.canvas2,
    backgroundSecondary: dark ? palette.darkCanvas2 : palette.canvas2,
    elevated: dark ? palette.darkElevated : palette.card,
    input: dark ? palette.darkInput : palette.input,
    navigation: dark ? palette.darkNav : palette.card,
    textFaint: dark ? palette.darkFaint : palette.faint,
    info: palette.info,
    report: palette.report,
    amber: palette.amber,
    border: dark ? palette.darkBorder : palette.border,
    text: dark ? palette.darkText : palette.ink,
    textSecondary: dark ? palette.darkMuted : palette.muted,
    income: palette.emerald,
    incomeSoft: dark ? `${palette.emerald}2E` : palette.emeraldSoft,
    expense: palette.expenseText,
    expenseSoft: dark ? `${palette.danger}2E` : '#FCE7EA',
    success: palette.emerald,
    warning: palette.warning,
    error: palette.dangerDeep,
  } as const;
}

/** Default for new installs only. An existing stored preference is never overwritten. */
export const DEFAULT_THEME_MODE: ThemeMode = 'dark';

/** Reads a stored preference; anything other than the three semantic values means "none stored". */
export function parseThemeMode(value: string | null | undefined): ThemeMode | null {
  return value === 'light' || value === 'dark' || value === 'system' ? value : null;
}

/** Colour roles handed to every screen (src/ui/common's Colors). */
export interface ThemeColors {
  canvas: string; card: string; border: string; text: string; muted: string;
  canvas2: string; elevated: string; input: string; nav: string; faint: string;
}
/** Builds the Colors roles for a scheme from the central tokens (single source for App and tests). */
export function themeColors(dark: boolean): ThemeColors {
  return dark
    ? { canvas: palette.darkCanvas, card: palette.darkCard, border: palette.darkBorder, text: palette.darkText, muted: palette.darkMuted,
        canvas2: palette.darkCanvas2, elevated: palette.darkElevated, input: palette.darkInput, nav: palette.darkNav, faint: palette.darkFaint }
    : { canvas: palette.canvas, card: palette.card, border: palette.border, text: palette.ink, muted: palette.muted,
        canvas2: palette.canvas2, elevated: palette.card, input: palette.input, nav: palette.card, faint: palette.faint };
}
