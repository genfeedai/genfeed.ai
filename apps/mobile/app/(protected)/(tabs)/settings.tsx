import type { NativeThemeColors } from '@genfeedai/ui/semantic/mobile';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AppearanceSelector } from '@/components/AppearanceSelector';
import { borderRadius } from '@/constants';
import { useMobileAuth } from '@/contexts/auth-context';
import { useMobileTheme } from '@/contexts/theme-context';
import { useThemedStyles } from '@/hooks/use-themed-styles';

const pinnedApps = [
  ['Review', 'checkmark.circle', '/review'],
  ['Analytics', 'chart.bar', '/analytics'],
] as const;

export default function Settings() {
  const router = useRouter();
  const { colors } = useMobileTheme();
  const { user, signOut } = useMobileAuth();
  const styles = useThemedStyles(createStyles);

  return (
    <ScrollView contentContainerStyle={styles.content} style={styles.container}>
      <Text style={styles.title}>Pinned apps</Text>
      <View style={styles.grid}>
        {pinnedApps.map(([label, icon, path]) => (
          <Pressable
            key={path}
            accessibilityRole="button"
            style={styles.tile}
            onPress={() => router.push(path)}
          >
            <SymbolView name={icon} size={23} tintColor={colors.primary} />
            <Text style={styles.label}>{label}</Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.header}>
        <Text style={styles.title}>Settings</Text>
        <Text style={styles.subtitle}>{user?.email}</Text>
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push('/connections')}
        style={[
          styles.section,
          { flexDirection: 'row', alignItems: 'center', gap: 12 },
        ]}
      >
        <SymbolView name="link" size={20} tintColor={colors.primary} />
        <Text style={styles.label}>Social accounts</Text>
      </Pressable>
      <View style={styles.section}>
        <AppearanceSelector description="Sync appearance across your devices." />
      </View>
      <Pressable accessibilityRole="button" onPress={() => signOut()}>
        <Text style={styles.label}>Sign out</Text>
      </Pressable>
    </ScrollView>
  );
}

const createStyles = (colors: NativeThemeColors) =>
  StyleSheet.create({
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    tile: {
      width: '48%',
      paddingVertical: 12,
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.bgSecondary,
      borderRadius: 18,
    },
    label: {
      color: colors.textPrimary,
      textAlign: 'center',
      fontSize: 13,
      fontWeight: '600',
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
