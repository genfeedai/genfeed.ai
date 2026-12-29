import { type SemanticThemeColors, semanticColorTokens } from '@ui/core/colors';
import { motionTokens } from '@ui/core/motion';
import { radiusTokens } from '@ui/core/radius';
import { typographyTokens } from '@ui/core/typography';

const INVARIANT_NATIVE_COLORS = {
  agentForeground: '#000000',
  black: '#000000',
  overlayScrim: 'rgba(0, 0, 0, 0.7)',
  transparent: 'transparent',
  white: '#FFFFFF',
} as const;

/** Google's own sign-in button colors. Its branding rules do not allow ours. */
const GOOGLE_BUTTON_COLORS = {
  dark: {
    googleButton: '#131314',
    googleButtonBorder: '#8E918F',
    googleButtonForeground: '#E3E3E3',
  },
  light: {
    googleButton: '#FFFFFF',
    googleButtonBorder: '#747775',
    googleButtonForeground: '#1F1F1F',
  },
};

function toNativeThemeColors(
  colors: SemanticThemeColors,
  googleButtonColors: (typeof GOOGLE_BUTTON_COLORS)['dark'],
) {
  return {
    ...INVARIANT_NATIVE_COLORS,
    ...googleButtonColors,
    accent: colors.accent.hex,
    accentDark: colors.accentForeground.hex,
    accentForeground: colors.accentForeground.hex,
    agent: colors.agent.hex,
    bgBorder: colors.border.hex,
    bgPrimary: colors.background.hex,
    bgSecondary: colors.card.hex,
    bgTertiary: colors.tertiary.hex,
    card: colors.card.hex,
    cardForeground: colors.cardForeground.hex,
    error: colors.destructive.hex,
    errorForeground: colors.destructiveForeground.hex,
    indigo: colors.primary.hex,
    info: colors.info.hex,
    infoForeground: colors.infoForeground.hex,
    input: colors.input.hex,
    primary: colors.primary.hex,
    primaryForeground: colors.primaryForeground.hex,
    ring: colors.ring.hex,
    success: colors.success.hex,
    successForeground: colors.successForeground.hex,
    textMuted: colors.mutedForeground.hex,
    textPrimary: colors.foreground.hex,
    textSecondary: colors.mutedForeground.hex,
    textSubtle: colors.mutedForeground.hex,
    warning: colors.warning.hex,
    warningDark: colors.warningForeground.hex,
    warningForeground: colors.warningForeground.hex,
  } as const;
}

export const nativeThemeColors = {
  dark: toNativeThemeColors(
    semanticColorTokens.dark,
    GOOGLE_BUTTON_COLORS.dark,
  ),
  light: toNativeThemeColors(
    semanticColorTokens.light,
    GOOGLE_BUTTON_COLORS.light,
  ),
} as const;

export type NativeThemeColors = (typeof nativeThemeColors)['dark'];

export const nativeTokenMap = {
  borderRadius: {
    full: 9999,
    lg: 8,
    md: 6,
    sm: 4,
    xl: 10,
    xxl: 12,
    xxxl: 16,
  },
  // Keep the historical dark alias for generated consumers. Runtime apps must
  // choose from `nativeThemeColors` so a preference change repaints in place.
  colors: nativeThemeColors.dark,
  colorSchemes: nativeThemeColors,
  motion: {
    durationFast: motionTokens.durationFast,
    durationNormal: motionTokens.durationNormal,
    durationSlow: motionTokens.durationSlow,
  },
  // Web-only radius aliases (`card`, `workspace*`) resolve through CSS vars and
  // are excluded — native consumers use `borderRadius` above.
  radius: {
    '2xl': radiusTokens['2xl'],
    '3xl': radiusTokens['3xl'],
    full: radiusTokens.full,
    lg: radiusTokens.lg,
    md: radiusTokens.md,
    none: radiusTokens.none,
    sm: radiusTokens.sm,
    xl: radiusTokens.xl,
    xs: radiusTokens.xs,
  },
  spacing: {
    lg: 16,
    md: 12,
    sm: 8,
    xl: 20,
    xs: 4,
    xxl: 24,
    xxxl: 32,
    xxxxl: 48,
  },
  typography: {
    fontSans: typographyTokens.fontSans,
    fontSerif: typographyTokens.fontSerif,
    h1: 26,
    h2: 24,
    h3: 20,
    hero: 28,
    lg: 14,
    md: 13,
    sm: 12,
    xl: 15,
    xs: 11,
    xxl: 16,
    xxxl: 18,
  },
} as const;
