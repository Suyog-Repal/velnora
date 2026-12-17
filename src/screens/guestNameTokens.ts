// The guest name screen keeps its existing palette and spacing.
export const GUEST_NAME_TOKENS = {
  light: {
    background: '#F6F7F9', text: '#0F1115', muted: '#5B6472', brand: '#2563EB',
    primaryBg: '#0F1115', primaryText: '#FFFFFF', outlineBorder: '#D9DDE4',
    previewCard: '#FFFFFF', expense: '#C62828',
  },
  dark: {
    background: '#0E1014', text: '#F5F7FA', muted: '#9AA3B2', brand: '#6FA0FF',
    primaryBg: '#FFFFFF', primaryText: '#0F1115', outlineBorder: '#3A404C',
    previewCard: '#222833', expense: '#F87171',
  },
  accent: '#2563EB',
  space: { gutter: 24 },
  radius: { button: 16 },
  button: { height: 56 },
} as const;
