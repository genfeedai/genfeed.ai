import type { NativeThemeColors } from '@genfeedai/ui/semantic/mobile';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { AppearanceSelector } from '@/components/AppearanceSelector';
import { borderRadius } from '@/constants';
import { useMobileAuth } from '@/contexts/auth-context';
import { useMobileTheme } from '@/contexts/theme-context';
import { useThemedStyles } from '@/hooks/use-themed-styles';
import { ApiRequestError } from '@/services/api/base-http.service';
import { mobileSettingsService } from '@/services/api/settings.service';

const pages = [
  ['Library', '/library'],
  ['Notifications', '/notifications'],
] as const;

const legalPages = [
  ['Privacy Policy', '/legal/privacy'],
  ['Terms of Service', '/legal/terms'],
] as const;

function PageLinks({ items }: { items: typeof pages | typeof legalPages }) {
  const router = useRouter();
  const { colors } = useMobileTheme();
  const styles = useThemedStyles(createStyles);

  return (
    <View style={styles.section}>
      {items.map(([label, path]) => (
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
  );
}

export default function More() {
  const { user, signOut, getToken } = useMobileAuth();
  const styles = useThemedStyles(createStyles);

  async function requestDeletion() {
    try {
      const token = await getToken();
      if (!token) throw new Error('Missing session');
      await mobileSettingsService.requestAccountDeletion(token);
      Alert.alert(
        'Deletion requested',
        'The Genfeed team has your request. Your account stays active until they delete it. Changed your mind? Email privacy@genfeed.ai.',
      );
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 409) {
        Alert.alert(
          'Transfer ownership first',
          'Make another active member an owner of each shared workspace you own, then try again.',
        );
        return;
      }
      Alert.alert('Couldn’t request deletion', 'Sign in again and retry.');
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.content} style={styles.container}>
      <Text style={styles.subtitle}>{user?.email}</Text>
      <PageLinks items={pages} />
      <View style={styles.section}>
        <AppearanceSelector description="Sync appearance across your devices." />
      </View>
      <PageLinks items={legalPages} />
      <Pressable
        accessibilityRole="button"
        onPress={() => signOut()}
        style={[styles.section, styles.row]}
      >
        <Text style={styles.label}>Sign out</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={() =>
          Alert.alert(
            'Delete your account?',
            'This asks the Genfeed team to permanently delete your account and personal data. Shared workspace content stays with your team.',
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Request deletion',
                style: 'destructive',
                onPress: requestDeletion,
              },
            ],
          )
        }
        style={[styles.section, styles.row]}
      >
        <Text style={styles.label}>Delete account</Text>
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
  });
