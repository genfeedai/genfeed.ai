import { Image } from 'expo-image';
import { Pressable, Text, View } from 'react-native';
import { useMobileTheme } from '@/contexts/theme-context';

const presets = [
  {
    title: 'Product launch',
    image:
      'https://cdn.genfeed.ai/assets/storyboard-presets/productLaunch.webp',
    prompt:
      'A premium product launch photograph with a sculptural pedestal, soft studio shadows and a bold backdrop. Product: ',
  },
  {
    title: 'Founder story',
    image: 'https://cdn.genfeed.ai/assets/storyboard-presets/founderStory.webp',
    prompt:
      'A candid editorial portrait of a founder in their workspace, natural window light, documentary photography. Story: ',
  },
  {
    title: 'Before & after',
    image: 'https://cdn.genfeed.ai/assets/storyboard-presets/beforeAfter.webp',
    prompt:
      'A side-by-side before and after transformation, matched angle and lighting, no text. Transformation: ',
  },
] as const;
export function ImagePresets({
  onPick,
  disabled,
}: {
  onPick: (prompt: string) => void;
  disabled: boolean;
}) {
  const { colors } = useMobileTheme();
  return (
    <View style={{ gap: 12 }}>
      <Text
        style={{ fontWeight: '600', color: colors.textPrimary, fontSize: 16 }}
      >
        Presets
      </Text>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {presets.map((p) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={p.title}
            key={p.title}
            disabled={disabled}
            onPress={() => onPick(p.prompt)}
            style={({ pressed }) => ({
              flex: 1,
              gap: 7,
              opacity: pressed ? 0.65 : 1,
            })}
          >
            <View
              style={{
                width: '100%',
                aspectRatio: 1.23,
                borderRadius: 15,
                overflow: 'hidden',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Image
                source={p.image}
                contentFit="cover"
                style={{
                  width: '100%',
                  height: '100%',
                  transform: [{ scale: 2.55 }, { translateY: 3 }],
                }}
              />
            </View>
            <Text
              style={{
                color: colors.textPrimary,
                fontSize: 13,
                fontWeight: '500',
              }}
            >
              {p.title}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
