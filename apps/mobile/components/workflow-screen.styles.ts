import type { NativeThemeColors } from '@genfeedai/ui/semantic/mobile';
import { StyleSheet } from 'react-native';
import { borderRadius } from '@/constants';

/** Styles shared by the Create, Review and Schedule screens. */
export const createWorkflowScreenStyles = (colors: NativeThemeColors) =>
  StyleSheet.create({
    actions: {
      flexDirection: 'row',
      gap: 12,
    },
    body: {
      color: colors.textPrimary,
      fontSize: 14,
      lineHeight: 20,
    },
    card: {
      backgroundColor: colors.bgTertiary,
      borderRadius: borderRadius.xxxl,
      gap: 12,
      padding: 16,
    },
    cardRemoved: {
      opacity: 0.5,
    },
    container: {
      backgroundColor: colors.bgSecondary,
      flex: 1,
    },
    contentContainer: {
      gap: 20,
      padding: 24,
      paddingBottom: 48,
    },
    errorText: {
      color: colors.error,
      fontSize: 13,
      lineHeight: 18,
    },
    input: {
      backgroundColor: colors.bgTertiary,
      borderColor: colors.bgBorder,
      borderRadius: borderRadius.xl,
      borderWidth: 1,
      color: colors.textPrimary,
      fontSize: 16,
      minHeight: 120,
      padding: 14,
      textAlignVertical: 'top',
    },
    link: {
      color: colors.primary,
      fontSize: 14,
      fontWeight: '600',
      paddingVertical: 12,
    },
    meta: {
      color: colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
    },
    section: {
      gap: 12,
    },
    sectionTitle: {
      color: colors.textPrimary,
      fontSize: 18,
      fontWeight: '600',
    },
    title: {
      color: colors.textPrimary,
      fontSize: 17,
      fontWeight: '600',
    },
  });
