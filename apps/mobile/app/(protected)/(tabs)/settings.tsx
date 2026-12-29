import type { NativeThemeColors } from '@genfeedai/ui/semantic/mobile';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AppearanceSelector } from '@/components/AppearanceSelector';
import { borderRadius } from '@/constants';
import { useMobileAuth } from '@/contexts/auth-context';
import { useMobileTheme } from '@/contexts/theme-context';
import { useThemedStyles } from '@/hooks/use-themed-styles';

const pages = [
  ['Notifications', '/notifications'],
  ['Privacy Policy', '/legal/privacy'],
  ['Terms of Service', '/legal/terms'],
] as const;

export default function Settings() {
  const router = useRouter();
  const { colors } = useMobileTheme();
  const { user, signOut } = useMobileAuth();
  const styles = useThemedStyles(createStyles);

  return (
    <ScrollView contentContainerStyle={styles.content} style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Account</Text>
        <Text style={styles.subtitle}>{user?.email}</Text>
      </View>
      <View style={styles.section}>
        <AppearanceSelector description="Sync appearance across your devices." />
      </View>
      <View style={styles.section}>
        {pages.map(([label, path]) => (
          <Pressable
            key={path}
            accessibilityRole="button"
            onPress={() => router.push(path)}
            style={styles.row}
          >
            <Text style={styles.label}>{label}</Text>
            <SymbolView
              name="chevron.right"
              size={14}
              tintColor={colors.textMuted}
            />
          </Pressable>
        ))}
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={() => signOut()}
        style={[styles.section, styles.row]}
      >
        <Text style={styles.label}>Sign out</Text>
      </Pressable>
    </ScrollView>
  );
}

const createStyles = (colors: NativeThemeColors) =>
  StyleSheet.create({
    label: {
      color: colors.textPrimary,
      fontSize: 16,
      fontWeight: '600',
    },
    row: {
      alignItems: 'center',
      flexDirection: 'row',
      justifyContent: 'space-between',
      minHeight: 44,
    },
    container: {
      backgroundColor: colors.bgPrimary,
      flex: 1,
    },
    content: {
      gap: 24,
      padding: 24,
      paddingBottom: 48,
    },
    header: {
      gap: 8,
    },
    section: {
      backgroundColor: colors.bgSecondary,
      borderRadius: borderRadius.xxxl,
      padding: 20,
    },
    subtitle: {
      color: colors.textMuted,
      fontSize: 15,
      lineHeight: 22,
    },
    title: {
      color: colors.textPrimary,
      fontSize: 21,
      fontWeight: '700',
    },
  });
