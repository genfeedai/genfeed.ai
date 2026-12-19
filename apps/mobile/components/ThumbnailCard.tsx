import { Image } from 'expo-image';
import { Pressable, Text } from 'react-native';
import { useMobileTheme } from '@/contexts/theme-context';

interface ThumbnailCardProps {
  image: string;
  isDisabled?: boolean;
  onPress: () => void;
  title: string;
}

/** Half-width card that shows the kind of output it starts. */
export function ThumbnailCard({
  image,
  isDisabled,
  onPress,
  title,
}: ThumbnailCardProps) {
  const { colors } = useMobileTheme();

  return (
    <Pressable
      accessibilityLabel={title}
      accessibilityRole="button"
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: '48.5%',
        aspectRatio: 0.8,
        borderRadius: 17,
        overflow: 'hidden',
        opacity: pressed ? 0.7 : 1,
        backgroundColor: colors.bgTertiary,
        justifyContent: 'flex-end',
      })}
    >
      <Image
        source={{ uri: image }}
        cachePolicy="memory-disk"
        contentFit="cover"
        style={{ position: 'absolute', width: '100%', height: '100%' }}
      />
      <Text
        style={{
          backgroundColor: colors.overlayScrim,
          padding: 12,
          fontSize: 15,
          fontWeight: '600',
          color: colors.white,
        }}
      >
        {title}
      </Text>
    </Pressable>
  );
}
