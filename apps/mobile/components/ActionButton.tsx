import type { NativeThemeColors } from '@genfeedai/ui/semantic/mobile';
import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';
import { borderRadius } from '@/constants';
import { useMobileTheme } from '@/contexts/theme-context';
import { useThemedStyles } from '@/hooks/use-themed-styles';

type ActionButtonVariant = 'danger' | 'primary' | 'secondary';

interface ActionButtonProps {
  accessibilityLabel?: string;
  isDisabled?: boolean;
  isLoading?: boolean;
  label: string;
  onPress: () => void;
  variant?: ActionButtonVariant;
}

export function ActionButton({
  accessibilityLabel,
  isDisabled = false,
  isLoading = false,
  label,
  onPress,
  variant = 'primary',
}: ActionButtonProps) {
  const { colors } = useMobileTheme();
  const styles = useThemedStyles(createStyles);
  const isInactive = isDisabled || isLoading;
  const labelColor = {
    danger: colors.error,
    primary: colors.primaryForeground,
    secondary: colors.textPrimary,
  }[variant];

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityRole="button"
      accessibilityState={{ busy: isLoading, disabled: isInactive }}
      disabled={isInactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        variant === 'primary' && styles.buttonPrimary,
        (isInactive || pressed) && styles.buttonDimmed,
      ]}
    >
      {isLoading ? (
        <ActivityIndicator color={labelColor} />
      ) : (
        <Text style={[styles.label, { color: labelColor }]}>{label}</Text>
      )}
    </Pressable>
  );
}

const createStyles = (colors: NativeThemeColors) =>
  StyleSheet.create({
    button: {
      alignItems: 'center',
      backgroundColor: colors.bgSecondary,
      borderColor: colors.bgBorder,
      borderRadius: borderRadius.xxl,
      borderWidth: 1,
      flexGrow: 1,
      justifyContent: 'center',
      minHeight: 48,
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    buttonDimmed: {
      opacity: 0.6,
    },
    buttonPrimary: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    label: {
      fontSize: 15,
      fontWeight: '600',
    },
  });
