import { Image } from 'expo-image';
import { type SFSymbol, SymbolView } from 'expo-symbols';
import { Pressable, Text, View } from 'react-native';
import { createWorkflowScreenStyles } from '@/components/workflow-screen.styles';
import { useMobileTheme } from '@/contexts/theme-context';
import { useThemedStyles } from '@/hooks/use-themed-styles';

function ThreadPicture({
  icon,
  size,
  uri,
}: {
  icon: SFSymbol;
  size: number;
  uri?: string | null;
}) {
  const { colors } = useMobileTheme();

  return (
    <View
      style={{
        alignItems: 'center',
        backgroundColor: colors.bgTertiary,
        borderRadius: 9,
        height: size,
        justifyContent: 'center',
        overflow: 'hidden',
        width: size,
      }}
    >
      <SymbolView name={icon} size={17} tintColor={colors.textMuted} />
      {uri ? (
        <Image
          source={{ uri }}
          cachePolicy="memory-disk"
          contentFit="cover"
          style={{ position: 'absolute', width: '100%', height: '100%' }}
        />
      ) : null}
    </View>
  );
}

export function ThreadRow({
  icon = 'bubble.left',
  isCompact = false,
  isDisabled = false,
  name,
  onActions,
  onPress,
  picture,
  status,
}: {
  icon?: SFSymbol;
  /** One line instead of two. */
  isCompact?: boolean;
  isDisabled?: boolean;
  name: string;
  onActions?: () => void;
  onPress: () => void;
  picture?: string | null;
  status?: string | null;
}) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { colors } = useMobileTheme();

  return (
    <View style={{ alignItems: 'center', flexDirection: 'row' }}>
      <Pressable
        accessibilityLabel={status ? `${name}, ${status}` : name}
        accessibilityRole="button"
        disabled={isDisabled}
        onLongPress={onActions}
        onPress={onPress}
        style={({ pressed }) => ({
          alignItems: 'center',
          flex: 1,
          flexDirection: 'row',
          gap: 12,
          minHeight: isCompact ? 44 : 52,
          opacity: pressed || isDisabled ? 0.6 : 1,
        })}
      >
        <ThreadPicture icon={icon} size={isCompact ? 28 : 38} uri={picture} />
        <View
          style={
            isCompact
              ? { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 8 }
              : { flex: 1 }
          }
        >
          <Text
            numberOfLines={1}
            style={[styles.title, isCompact && { flex: 1, fontSize: 16 }]}
          >
            {name}
          </Text>
          {status ? (
            <Text numberOfLines={1} style={styles.meta}>
              {status}
            </Text>
          ) : null}
        </View>
      </Pressable>
      {onActions ? (
        <Pressable
          accessibilityLabel={`Actions for ${name}`}
          accessibilityRole="button"
          disabled={isDisabled}
          onPress={onActions}
          style={{
            alignItems: 'center',
            height: 44,
            justifyContent: 'center',
            marginRight: -12,
            width: 44,
          }}
        >
          <SymbolView name="ellipsis" size={16} tintColor={colors.textMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}
