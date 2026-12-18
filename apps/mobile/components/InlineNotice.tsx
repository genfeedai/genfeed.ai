import type { NativeThemeColors } from '@genfeedai/ui/semantic/mobile';
import { StyleSheet, Text, View } from 'react-native';
import { borderRadius } from '@/constants';
import { useThemedStyles } from '@/hooks/use-themed-styles';

interface InlineNoticeProps {
  message: string;
  tone?: 'error' | 'info';
}

/** A message that sits beside content the user can still read and use. */
export function InlineNotice({ message, tone = 'info' }: InlineNoticeProps) {
  const styles = useThemedStyles(createStyles);

  return (
    <View
      accessibilityLiveRegion="polite"
      accessibilityRole={tone === 'error' ? 'alert' : 'text'}
      style={[styles.notice, tone === 'error' && styles.noticeError]}
    >
      <Text style={styles.message}>{message}</Text>
    </View>
  );
}

const createStyles = (colors: NativeThemeColors) =>
  StyleSheet.create({
    message: {
      color: colors.textPrimary,
      fontSize: 14,
      lineHeight: 20,
    },
    notice: {
      backgroundColor: colors.bgTertiary,
      borderColor: colors.bgBorder,
      borderRadius: borderRadius.xl,
      borderWidth: 1,
      padding: 14,
    },
    noticeError: {
      borderColor: colors.error,
    },
  });
