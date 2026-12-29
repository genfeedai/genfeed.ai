import { IngredientFormat, Platform } from '@genfeedai/contracts';
import { Image } from 'expo-image';
import { Link } from 'expo-router';
import { useState } from 'react';
import {
  ActivityIndicator,
  Platform as Device,
  KeyboardAvoidingView,
  Pressable,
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
import { useStudio } from '@/contexts/studio-context';
import { useMobileTheme } from '@/contexts/theme-context';
import { useAIConsent } from '@/hooks/use-ai-consent';
import type { MediaGenerationState } from '@/hooks/use-media-generation';
import { usePostDraft } from '@/hooks/use-post-draft';
import { useThemedStyles } from '@/hooks/use-themed-styles';
import { libraryMediaUrl } from '@/utils/library-item';

type CreateMode = 'image' | 'video' | 'post';

const MODES = [
  { label: 'Image', value: 'image' },
  { label: 'Video', value: 'video' },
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

function MediaResult({
  state,
  kind,
}: {
  kind: 'image' | 'video';
  state: MediaGenerationState;
}) {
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
            Making your {kind}. You can leave this screen; it will be in your
            Library.
          </Text>
        </View>
      );
    case 'ready':
      return (
        <View style={styles.card}>
          <MediaPreview kind={kind} url={libraryMediaUrl(state.item)} />
          <Link
            href={`/ingredient/${state.mediaId}?category=${kind}`}
            style={styles.link}
          >
            <Text>Open in Library</Text>
          </Link>
        </View>
      );
    case 'delayed':
      return (
        <InlineNotice message="This is taking longer than usual. The result will show up in your Library when it is done." />
      );
    case 'unconfirmed':
      return (
        <InlineNotice
          message="The connection dropped, so we can't tell if generation started. Check your Library before you try again, or you may pay twice."
          tone="error"
        />
      );
    case 'failed':
      return <InlineNotice message={state.message} tone="error" />;
  }
}

function PostForm() {
  const withConsent = useAIConsent();
  const { setCaption } = useStudio();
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
        onPress={() =>
          withConsent(() => void generate({ platform, prompt: text }))
        }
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
          <Link
            href="/compose"
            onPress={() => setCaption(draft.description)}
            style={styles.link}
          >
            <Text>Schedule this post</Text>
          </Link>
        </View>
      ) : null}
    </View>
  );
}

export default function Generate() {
  const withConsent = useAIConsent();
  const { colors: c } = useMobileTheme();
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { page, setPage, prompt, setPrompt, jobs, generate } = useStudio();
  const { preview } = useGuest();
  const [format, setFormat] = useState<IngredientFormat>(
    IngredientFormat.PORTRAIT,
  );
  const [kind, setKind] = useState<'image' | 'video'>('image');
  const label = kind === 'image' ? 'Image' : 'Video';
  const [filters, setFilters] = useState(false);
  const selected = jobs.find((job) => job.id === page);
  const text = prompt.trim();
  const gallery = () => {
    setFilters(false);
    setPage('gallery');
  };
  if (selected || page === 'queue')
    return (
      <ScrollView
        contentContainerStyle={styles.contentContainer}
        style={styles.container}
      >
        <Pressable onPress={gallery} accessibilityRole="button">
          <Text style={styles.link}>‹ Back to presets</Text>
        </Pressable>
        {selected ? (
          <>
            <Text style={styles.sectionTitle}>
              {selected.input.category === 'video' ? 'Video' : 'Image'}{' '}
              generation
            </Text>
            <MediaResult
              kind={selected.input.category}
              state={selected.state}
            />
            <Text selectable style={styles.body}>
              {selected.input.text}
            </Text>
            <Text style={styles.meta}>{selected.input.format}</Text>
            <ActionButton label="Create another" onPress={gallery} />
            <Pressable
              onPress={() => {
                setKind(selected.input.category);
                setPrompt(selected.input.text);
                setFormat(selected.input.format);
                gallery();
              }}
            >
              <Text style={styles.link}>Reuse prompt</Text>
            </Pressable>
          </>
        ) : (
          jobs.map((job) => (
            <Pressable
              key={job.id}
              accessibilityRole="button"
              style={styles.card}
              onPress={() => setPage(job.id)}
            >
              <Text numberOfLines={2} style={styles.title}>
                {job.input.text}
              </Text>
              <Text style={styles.meta}>
                {job.input.category} / {job.state.phase}
              </Text>
            </Pressable>
          ))
        )}
      </ScrollView>
    );
  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: c.bgPrimary }}
      behavior={Device.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={110}
    >
      <View style={{ paddingHorizontal: 18, gap: 8 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <Text style={styles.title}>
            {page === 'post'
              ? 'Post draft'
              : `${label}, ${FORMATS.find((f) => f.value === format)?.label}`}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => setFilters(!filters)}
          >
            <Text style={styles.link}>{filters ? 'Done' : 'Filters'}</Text>
          </Pressable>
        </View>
        {filters && (
          <>
            <ChoiceChips
              label="What to create"
              options={MODES}
              value={page === 'post' ? 'post' : kind}
              onChange={(v: CreateMode) => {
                if (v !== 'post') setKind(v);
                setPage(v === 'post' ? 'post' : 'gallery');
              }}
            />
            {page !== 'post' && (
              <ChoiceChips
                label={label + ' format'}
                onChange={setFormat}
                options={FORMATS}
                value={format}
              />
            )}
          </>
        )}
      </View>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 16 }}
      >
        <View style={{ display: page === 'post' ? 'flex' : 'none' }}>
          <PostForm />
        </View>
        {page !== 'post' && (
          <>
            {kind === 'image' && preview.imageUrl && (
              <Image
                source={{ uri: preview.imageUrl }}
                style={{ width: '100%', aspectRatio: 1, borderRadius: 18 }}
              />
            )}
            <ImagePresets
              kind={kind}
              key={kind}
              disabled={false}
              onPick={setPrompt}
            />
          </>
        )}
      </ScrollView>
      {page !== 'post' && (
        <View style={{ padding: 14, gap: 8 }}>
          <TextInput
            accessibilityLabel={label + ' prompt'}
            multiline
            maxLength={MAX_PROMPT_LENGTH}
            placeholder={
              kind === 'image' ? 'Describe an image…' : 'Describe a video…'
            }
            placeholderTextColor={c.textMuted}
            style={[styles.input, { minHeight: 54, maxHeight: 110 }]}
            value={prompt}
            onChangeText={setPrompt}
          />
          <ActionButton
            label={
              kind === 'image'
                ? 'Generate image (uses credits)'
                : 'Generate 5s video (uses credits)'
            }
            isDisabled={!text}
            onPress={() => {
              if (text)
                withConsent(() => {
                  setPage(generate({ category: kind, text, format }));
                  setPrompt('');
                });
            }}
          />
        </View>
      )}
    </KeyboardAvoidingView>
  );
}
