import {
  APP_ROUTES,
  NATIVE_SECONDARY_APPS,
} from '@genfeedai/contracts/constants';
import type { NativeThemeColors } from '@genfeedai/ui/semantic/mobile';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import {
  Linking,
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

export default function Settings() {
  const router = useRouter();
  const { colors } = useMobileTheme();
  const { user, signOut } = useMobileAuth();
  const styles = useThemedStyles(createStyles);

  return (
    <ScrollView contentContainerStyle={styles.content} style={styles.container}>
      <Text style={styles.title}>Pinned apps</Text>
      <View style={styles.grid}>
        {(
          [
            ['Create', 'wand.and.stars', '/generate'],
            ['Review', 'checkmark.circle', '/review'],
            ['Analytics', 'chart.bar', '/analytics'],
            ['Workspace', 'square.stack', APP_ROUTES.WORKSPACE.ROOT],
            ['Discovery', 'safari', APP_ROUTES.DISCOVERY.ROOT],
            ['Ads', 'megaphone', APP_ROUTES.ADS.ROOT],
            [
              'Messages',
              'bubble.left.and.bubble.right',
              APP_ROUTES.MESSAGES.ROOT,
            ],
            [
              NATIVE_SECONDARY_APPS.playground.label,
              'paintpalette',
              APP_ROUTES.STUDIO.PLAYGROUND,
            ],
            [
              NATIVE_SECONDARY_APPS.newsletter.label,
              'envelope',
              APP_ROUTES.NEWSLETTER.ROOT,
            ],
            [
              NATIVE_SECONDARY_APPS.storyboard.label,
              'rectangle.split.3x1',
              APP_ROUTES.STUDIO.STORYBOARD,
            ],
            [
              NATIVE_SECONDARY_APPS.turbo.label,
              'bolt',
              APP_ROUTES.STUDIO.TURBO,
            ],
            [
              NATIVE_SECONDARY_APPS.motion.label,
              'move.3d',
              APP_ROUTES.STUDIO.MOTION,
            ],
            [
              NATIVE_SECONDARY_APPS.clipper.label,
              'scissors',
              APP_ROUTES.STUDIO.CLIPPER,
            ],
            [
              NATIVE_SECONDARY_APPS.editor.label,
              'film',
              APP_ROUTES.STUDIO.EDITOR,
            ],
            [
              NATIVE_SECONDARY_APPS.automation.label,
              'point.3.connected.trianglepath.dotted',
              APP_ROUTES.AUTOMATION.ROOT,
            ],
            ['Publishing', 'paperplane', APP_ROUTES.PUBLISHING.ROOT],
            ['All apps', 'square.grid.3x3', APP_ROUTES.APPS.ROOT],
          ] as const
        ).map(([label, icon, path]) => {
          const native =
            path === '/generate' || path === '/review' || path === '/analytics';
          return (
            <Pressable
              key={path}
              accessibilityRole={native ? 'button' : 'link'}
              style={styles.tile}
              onPress={() =>
                native
                  ? router.push(path)
                  : Linking.openURL(`https://app.genfeed.ai${path}`)
              }
            >
              <SymbolView name={icon} size={23} tintColor={colors.primary} />
              <Text style={styles.label}>
                {label}
                {native ? '' : ' ↗'}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.header}>
        <Text style={styles.title}>Settings</Text>
        <Text style={styles.subtitle}>{user?.email}</Text>
      </View>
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
      width: '31%',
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
