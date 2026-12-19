import { PRESET_COVER_DATA } from '@genfeedai/contracts/constants/generated/preset-catalog';
import { Text, View } from 'react-native';
import { ThumbnailCard } from '@/components/ThumbnailCard';
import { useMobileTheme } from '@/contexts/theme-context';

const SUGGESTIONS = [
  {
    title: 'Make a selfie-style ad',
    image: PRESET_COVER_DATA['ad-ugc-selfie'],
    prompt: 'Make a selfie-style video ad for ',
  },
  {
    title: 'Launch a product',
    image: PRESET_COVER_DATA['b2b-product-explainer-clip'],
    prompt: 'Make a product launch video for ',
  },
  {
    title: 'Tell our founder story',
    image: PRESET_COVER_DATA['b2b-founder-talking-clip'],
    prompt: 'Make a talking video that tells our founder story: ',
  },
  {
    title: 'Make a YouTube thumbnail',
    image: PRESET_COVER_DATA['studio-youtube-thumbnail'],
    prompt: 'Make a YouTube thumbnail for a video about ',
  },
] as const;

/** First screen of a new thread. A card fills the draft and sends nothing. */
export function AgentSuggestions({
  onPick,
}: {
  onPick: (prompt: string) => void;
}) {
  const { colors } = useMobileTheme();

  return (
    <View style={{ flex: 1, justifyContent: 'center', gap: 18 }}>
      <Text
        accessibilityRole="header"
        style={{ color: colors.textPrimary, fontSize: 26, fontWeight: '700' }}
      >
        What do you want to make?
      </Text>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          rowGap: 12,
        }}
      >
        {SUGGESTIONS.map((suggestion) => (
          <ThumbnailCard
            key={suggestion.title}
            image={suggestion.image}
            onPress={() => onPick(suggestion.prompt)}
            title={suggestion.title}
          />
        ))}
      </View>
    </View>
  );
}
