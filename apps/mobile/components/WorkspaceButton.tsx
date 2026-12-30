import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { Pressable, Text } from 'react-native';
import { useMobileTheme } from '@/contexts/theme-context';
import { useWorkspace } from '@/contexts/workspace-context';

/** At the top of every tab: names the current brand and opens the list. */
export function WorkspaceButton() {
  const router = useRouter();
  const { colors } = useMobileTheme();
  const { brandLabel } = useWorkspace();

  return (
    <Pressable
      accessibilityLabel={
        brandLabel ? `Change workspace, now ${brandLabel}` : 'Choose workspace'
      }
      accessibilityRole="button"
      hitSlop={6}
      onPress={() => router.push('/workspace')}
      style={({ pressed }) => ({
        alignItems: 'center',
        backgroundColor: colors.bgSecondary,
        borderColor: colors.bgBorder,
        borderRadius: 22,
        borderWidth: 1,
        flexDirection: 'row',
        gap: 6,
        maxWidth: 200,
        minHeight: 36,
        opacity: pressed ? 0.6 : 1,
        paddingHorizontal: 14,
      })}
    >
      <Text
        numberOfLines={1}
        style={{
          color: colors.textPrimary,
          flexShrink: 1,
          fontSize: 15,
          fontWeight: '600',
        }}
      >
        {brandLabel ?? 'Workspace'}
      </Text>
      <SymbolView
        name="chevron.up.chevron.down"
        size={12}
        tintColor={colors.textMuted}
      />
    </Pressable>
  );
}
