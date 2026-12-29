import { Image } from 'expo-image';
import { type DimensionValue, Pressable, Text } from 'react-native';
import { useMobileTheme } from '@/contexts/theme-context';

interface ThumbnailCardProps {
  /** A bundled image, or the address of a remote one. */
  image: number | string;
  isDisabled?: boolean;
  onPress: () => void;
  title: string;
  width?: DimensionValue;
}

/** Card that shows the kind of output it starts. Half the row by default. */
export function ThumbnailCard({
  image,
  isDisabled,
  onPress,
  title,
  width = '48.5%',
}: ThumbnailCardProps) {
  const { colors } = useMobileTheme();

  return (
    <Pressable
      accessibilityLabel={title}
      accessibilityRole="button"
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width,
        aspectRatio: 0.8,
        borderRadius: 17,
        overflow: 'hidden',
        opacity: pressed ? 0.7 : 1,
        backgroundColor: colors.bgTertiary,
        justifyContent: 'flex-end',
      })}
    >
      <Image
        source={typeof image === 'number' ? image : { uri: image }}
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
