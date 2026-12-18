import {
  PRESET_COVER_DATA,
  STUDIO_SYSTEM_PRESET_DATA,
} from '@genfeedai/contracts/constants/generated/preset-catalog';
import { Image } from 'expo-image';
import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { useMobileTheme } from '@/contexts/theme-context';

const videoPresets = STUDIO_SYSTEM_PRESET_DATA.filter(
  (p) => p.type === 'video',
).map((p) => ({
  title: p.label,
  prompt: p.prompt,
  image: PRESET_COVER_DATA[p.key],
}));
const presets = [
  ...STUDIO_SYSTEM_PRESET_DATA.filter((p) => p.type === 'image').map((p) => ({
    title: p.label,
    prompt: p.prompt,
    image: PRESET_COVER_DATA[p.key],
  })),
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
  kind = 'image',
  onPick,
  disabled,
}: {
  kind?: 'image' | 'video';
  onPick: (prompt: string) => void;
  disabled: boolean;
}) {
  const { colors } = useMobileTheme();
  const [search, setSearch] = useState('');
  const [filtering, setFiltering] = useState(false);
  const filtered = (kind === 'video' ? videoPresets : presets).filter((p) =>
    p.title.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <View style={{ gap: 12 }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <Text
          style={{ fontSize: 19, fontWeight: '600', color: colors.textPrimary }}
        >
          {kind === 'video' ? 'Video presets' : 'Image presets'}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setFiltering(!filtering);
            setSearch('');
          }}
        >
          <Text
            style={{
              color: colors.primary,
              fontWeight: '600',
              paddingVertical: 12,
            }}
          >
            {filtering ? 'Clear' : 'Search'}
          </Text>
        </Pressable>
      </View>
      {filtering && (
        <TextInput
          placeholder="Find a preset"
          value={search}
          onChangeText={setSearch}
          style={{
            color: colors.textPrimary,
            backgroundColor: colors.bgTertiary,
            borderRadius: 14,
            padding: 14,
          }}
        />
      )}
      {!filtered.length && (
        <Text style={{ color: colors.textMuted }}>No matching presets</Text>
      )}
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          rowGap: 12,
        }}
      >
        {filtered.map((p) => (
          <Pressable
            accessibilityRole="button"
            key={p.title}
            disabled={disabled}
            accessibilityLabel={p.title}
            onPress={() => onPick(p.prompt)}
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
              source={{ uri: p.image }}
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
              {p.title}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
