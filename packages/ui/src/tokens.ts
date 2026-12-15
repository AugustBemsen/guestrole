/**
 * The design tokens as values, for places CSS classes cannot reach (canvas,
 * image rendering, emails, charts). Mirrors theme.css; a test keeps them equal.
 * In components, use the Tailwind classes (text-ink, rounded-card…) instead.
 */
export const colors = {
  ink: '#171717',
  inkMuted: '#717171',
  line: '#e5e5e5',
  surface: '#ffffff',
  surfaceMuted: '#f7f7f7',
  surfaceInverse: '#171717',
  surfaceBlack: '#000000',
  success: '#006d30',
  successContainer: '#c5ffca',
  onSuccessContainer: '#00210a',
  danger: '#b91c1c',
} as const;

export const radii = { tile: 8, control: 10, card: 12, panel: 16 } as const;

export const containers = { page: 1024, intro: 672 } as const;

export const fontFamily = {
  sans: "'DM Sans Variable', ui-sans-serif, system-ui, sans-serif",
  icon: "'Material Symbols Outlined Variable'",
} as const;

export type ColorToken = keyof typeof colors;
