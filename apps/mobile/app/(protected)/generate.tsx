import { IngredientFormat, Platform } from '@genfeedai/contracts';
import { Image } from 'expo-image';
import { Link } from 'expo-router';
import { useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ActionButton } from '@/components/ActionButton';
import { ChoiceChips } from '@/components/ChoiceChips';
import { ImagePresets } from '@/components/ImagePresets';
import { InlineNotice } from '@/components/InlineNotice';
import { MediaPreview } from '@/components/MediaPreview';
import { createWorkflowScreenStyles } from '@/components/workflow-screen.styles';
import { useGuest } from '@/contexts/guest-context';
import { useMobileTheme } from '@/contexts/theme-context';
import {
  type ImageGenerationState,
  useImageGeneration,
} from '@/hooks/use-image-generation';
import { usePostDraft } from '@/hooks/use-post-draft';
import { useThemedStyles } from '@/hooks/use-themed-styles';
import { libraryMediaUrl } from '@/utils/library-item';

type CreateMode = 'image' | 'post';

const MODES = [
  { label: 'Image', value: 'image' },
  { label: 'Post', value: 'post' },
] as const;

const FORMATS = [
  { label: 'Portrait', value: IngredientFormat.PORTRAIT },
  { label: 'Square', value: IngredientFormat.SQUARE },
  { label: 'Landscape', value: IngredientFormat.LANDSCAPE },
] as const;

const PLATFORMS = [
  { label: 'X', value: Platform.TWITTER },
  { label: 'LinkedIn', value: Platform.LINKEDIN },
  { label: 'Instagram', value: Platform.INSTAGRAM },
  { label: 'Threads', value: Platform.THREADS },
  { label: 'Facebook', value: Platform.FACEBOOK },
] as const;

const MAX_PROMPT_LENGTH = 10_000;

function ImageResult({ state }: { state: ImageGenerationState }) {
  const { colors } = useMobileTheme();
  const styles = useThemedStyles(createWorkflowScreenStyles);

  switch (state.phase) {
    case 'idle':
      return null;
    case 'starting':
    case 'generating':
      return (
        <View style={styles.card}>
          <ActivityIndicator color={colors.primary} />
          <Text style={styles.body}>
            Making your image. You can leave this screen; it will be in your
            Library.
          </Text>
        </View>
      );
    case 'ready':
      return (
        <View style={styles.card}>
          <MediaPreview kind="image" url={libraryMediaUrl(state.item)} />
          <Link
            href={`/ingredient/${state.imageId}?category=image`}
            style={styles.link}
          >
            <Text>Open in Library</Text>
          </Link>
        </View>
      );
    case 'delayed':
      return (
        <InlineNotice message="This is taking longer than usual. The image will show up in your Library when it is done." />
      );
    case 'unconfirmed':
      return (
        <InlineNotice
          message="The connection dropped, so we can't tell if the image was started. Check your Library before you try again, or you may pay twice."
          tone="error"
        />
      );
    case 'failed':
      return <InlineNotice message={state.message} tone="error" />;
  }
}

function ImageForm() {
  const { colors } = useMobileTheme();
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { generate, isBusy, state } = useImageGeneration();
  const { preview } = useGuest();
  const [prompt, setPrompt] = useState(preview.prompt);
  const [format, setFormat] = useState<IngredientFormat>(
    IngredientFormat.PORTRAIT,
  );
  const text = prompt.trim();

  return (
    <View style={styles.section}>
      {preview.imageUrl && (
        <View style={styles.section}>
          <Text style={styles.title}>Guest preview</Text>
          <Image
            source={{ uri: preview.imageUrl }}
            style={{ width: '100%', aspectRatio: 1, borderRadius: 18 }}
          />
          <Text style={styles.meta}>
            This preview is temporary. Generating a new image uses credits.
          </Text>
        </View>
      )}
      <ImagePresets disabled={isBusy} onPick={setPrompt} />
      <TextInput
        accessibilityLabel="Image prompt"
        editable={!isBusy}
        maxLength={MAX_PROMPT_LENGTH}
        multiline
        onChangeText={setPrompt}
        placeholder="Describe the image"
        placeholderTextColor={colors.textSubtle}
        style={styles.input}
        value={prompt}
      />
      <ChoiceChips
        isDisabled={isBusy}
        label="Image format"
        onChange={setFormat}
        options={FORMATS}
        value={format}
      />
      <ActionButton
        isDisabled={text === ''}
        isLoading={isBusy}
        label="Generate image"
        onPress={() => void generate({ format, text })}
      />
      <Text style={styles.meta}>Each image uses credits.</Text>
      <ImageResult state={state} />
    </View>
  );
}

function PostForm() {
  const { colors } = useMobileTheme();
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { draft, error, generate, isSubmitting } = usePostDraft();
  const [prompt, setPrompt] = useState('');
  const [platform, setPlatform] = useState<Platform>(Platform.TWITTER);
  const text = prompt.trim();

  return (
    <View style={styles.section}>
      <ChoiceChips
        isDisabled={isSubmitting}
        label="Platform"
        onChange={setPlatform}
        options={PLATFORMS}
        value={platform}
      />
      <TextInput
        accessibilityLabel="Post prompt"
        editable={!isSubmitting}
        maxLength={MAX_PROMPT_LENGTH}
        multiline
        onChangeText={setPrompt}
        placeholder="What should the post say?"
        placeholderTextColor={colors.textSubtle}
        style={styles.input}
        value={prompt}
      />
      <ActionButton
        isDisabled={text === ''}
        isLoading={isSubmitting}
        label="Write draft"
        onPress={() => void generate({ platform, prompt: text })}
      />
      <Text style={styles.meta}>
        Each draft uses credits. Nothing is published.
      </Text>
      {error ? <InlineNotice message={error.message} tone="error" /> : null}
      {draft ? (
        <View style={styles.card}>
          <Text style={styles.title}>Draft saved</Text>
          <Text selectable style={styles.body}>
            {draft.description}
          </Text>
          {draft.firstComment ? (
            <Text selectable style={styles.meta}>
              First comment: {draft.firstComment}
            </Text>
          ) : null}
          <Text style={styles.meta}>Schedule it from Genfeed on the web.</Text>
        </View>
      ) : null}
    </View>
  );
}

export default function Generate() {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const [mode, setMode] = useState<CreateMode>('image');

  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={styles.contentContainer}
      keyboardShouldPersistTaps="handled"
      style={styles.container}
    >
      <ChoiceChips
        label="What to create"
        onChange={setMode}
        options={MODES}
        value={mode}
      />
      {/* Both forms stay mounted so switching never drops a running request. */}
      <View style={{ display: mode === 'image' ? 'flex' : 'none' }}>
        <ImageForm />
      </View>
      <View style={{ display: mode === 'post' ? 'flex' : 'none' }}>
        <PostForm />
      </View>
    </ScrollView>
  );
}
