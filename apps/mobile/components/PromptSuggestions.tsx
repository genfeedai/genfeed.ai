import { ScrollView, Text, View } from 'react-native';
import { ThumbnailCard } from '@/components/ThumbnailCard';
import { PRESET_COVERS } from '@/constants/preset-covers';
import { useMobileTheme } from '@/contexts/theme-context';

interface PromptSuggestion {
  image: number;
  prompt: string;
  title: string;
}

/** What the Agent can start for a signed-in user. */
export const AGENT_SUGGESTIONS: readonly PromptSuggestion[] = [
  {
    title: 'Selfie-style ad',
    image: PRESET_COVERS['ad-ugc-selfie'],
    prompt: 'Make a selfie-style video ad for ',
  },
  {
    title: 'Product launch',
    image: PRESET_COVERS['b2b-product-explainer-clip'],
    prompt: 'Make a product launch video for ',
  },
  {
    title: 'Founder story',
    image: PRESET_COVERS['b2b-founder-talking-clip'],
    prompt: 'Make a talking video that tells our founder story: ',
  },
  {
    title: 'YouTube thumbnail',
    image: PRESET_COVERS['studio-youtube-thumbnail'],
    prompt: 'Make a YouTube thumbnail for a video about ',
  },
];

/** Images only: a guest's free generation is one image. */
export const GUEST_SUGGESTIONS: readonly PromptSuggestion[] = [
  {
    title: 'Product ad',
    image: PRESET_COVERS['b2b-ad-variation'],
    prompt: 'Make a product ad photo for ',
  },
  {
    title: 'YouTube thumbnail',
    image: PRESET_COVERS['studio-youtube-thumbnail'],
    prompt: 'Make a YouTube thumbnail for a video about ',
  },
  {
    title: 'Profile picture',
    image: PRESET_COVERS['studio-profile-picture'],
    prompt: 'Make a professional profile picture of ',
  },
  {
    title: 'Banner',
    image: PRESET_COVERS['studio-banner'],
    prompt: 'Make a wide banner for ',
  },
];

/** Start of a new conversation. A card fills the prompt and sends nothing. */
export function PromptSuggestions({
  onPick,
  suggestions,
}: {
  onPick: (prompt: string) => void;
  suggestions: readonly PromptSuggestion[];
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
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0, marginHorizontal: -18 }}
        contentContainerStyle={{ gap: 10, paddingHorizontal: 18 }}
      >
        {suggestions.map((suggestion) => (
          <ThumbnailCard
            key={suggestion.title}
            image={suggestion.image}
            onPress={() => onPick(suggestion.prompt)}
            title={suggestion.title}
            width={156}
          />
        ))}
      </ScrollView>
    </View>
  );
}
