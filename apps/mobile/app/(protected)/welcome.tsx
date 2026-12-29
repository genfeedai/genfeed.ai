import type {
  IOnboardingFirstDraftsResult,
  OnboardingDraftTone,
} from '@genfeedai/contracts/interfaces';
import { Image } from 'expo-image';
import { Redirect, useRouter } from 'expo-router';
import { useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ActionButton } from '@/components/ActionButton';
import { ChoiceChips } from '@/components/ChoiceChips';
import { createWorkflowScreenStyles } from '@/components/workflow-screen.styles';
import { useMobileAuth } from '@/contexts/auth-context';
import { useMobileTheme } from '@/contexts/theme-context';
import { useAIConsent } from '@/hooks/use-ai-consent';
import { useAsyncItem } from '@/hooks/use-async-data';
import { useThemedStyles } from '@/hooks/use-themed-styles';
import {
  finish,
  firstDrafts,
  readWelcome,
  savedDrafts,
  scan,
} from '@/services/api/onboarding.service';
import { notificationsService } from '@/services/notifications.service';

async function loadWelcome(token: string) {
  return { data: { setup: await readWelcome(token) } };
}
export default function Welcome() {
  const { user } = useMobileAuth();
  return <AccountSetup key={user?.id} />;
}
function AccountSetup() {
  const withConsent = useAIConsent();
  const { getToken, signOut } = useMobileAuth();
  const { colors } = useMobileTheme();
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const {
    data,
    error: loadError,
    isLoading,
    refetch,
  } = useAsyncItem(loadWelcome, 'me', 'workspace');
  const setup = data?.setup;
  const [url, setUrl] = useState('');
  const [audience, setAudience] = useState('');
  const [offer, setOffer] = useState('');
  const [tone, setTone] = useState<OnboardingDraftTone>('keep');
  const [stage, setStage] = useState<'brand' | 'voice' | 'review'>('brand');
  const [result, setResult] = useState<IOnboardingFirstDraftsResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const router = useRouter();
  const destination = '/agent';
  if (data && !setup) return <Redirect href={destination} />;
  async function run(action: (token: string) => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const token = await getToken();
      if (!token) throw new Error('Sign in again to continue.');
      await action(token);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your changes.');
    } finally {
      setBusy(false);
    }
  }
  function exit() {
    void run(async (token) => {
      await finish(token);
      if (stage === 'review') void notificationsService.offerPush(token);
      router.replace(destination);
    });
  }
  async function next(token: string) {
    if (!setup) return;
    const existing = await savedDrafts(token, setup.path);
    if (existing?.result?.drafts.length) {
      setResult(existing.result);
      setStage('review');
      return;
    }
    if (existing?.status === 'running')
      throw new Error(
        'Your drafts are being prepared. Check again in a moment.',
      );
    if (url.trim()) {
      const link = url.trim().includes('://')
        ? url.trim()
        : `https://${url.trim()}`;
      const response = await scan(token, setup.path, link);
      if (response.status !== 'scanned')
        throw new Error(
          'Could not read this website. Check the link or clear it to continue manually.',
        );
      setOffer(
        (response.summary?.description || response.summary?.name || '').slice(
          0,
          200,
        ),
      );
    }
    setStage('voice');
  }
  async function create(token: string) {
    if (!setup) return;
    const drafts = await firstDrafts(token, setup.path, {
      audience: audience.trim() || undefined,
      offer: offer.trim() || undefined,
      tone,
    });
    if (!drafts.drafts.length)
      throw new Error(
        'No drafts are available yet. Check your workspace before retrying.',
      );
    setResult(drafts);
    setStage('review');
  }
  const input = {
    style: [styles.input, { minHeight: 52 }],
    placeholderTextColor: colors.textMuted,
    editable: !busy,
    maxLength: 200,
  };
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgPrimary }}>
      <ScrollView
        contentContainerStyle={styles.contentContainer}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
      >
        {setup ? (
          <>
            <Text style={styles.meta}>
              {stage === 'brand' ? 1 : stage === 'voice' ? 2 : 3} / 3
            </Text>
            <Text style={styles.meta}>{setup.name}</Text>
            <Text
              style={{
                color: colors.textPrimary,
                fontWeight: '700',
                fontSize: 31,
                letterSpacing: -1,
              }}
            >
              {stage === 'brand'
                ? 'Introduce your brand'
                : stage === 'voice'
                  ? 'Find your voice'
                  : 'Your first drafts'}
            </Text>
            {stage === 'brand' && (
              <>
                <Text style={styles.body}>
                  Add a public website to fill in your brand profile, or leave
                  it blank to describe it yourself.
                </Text>
                <TextInput
                  {...input}
                  accessibilityLabel="Brand website"
                  value={url}
                  onChangeText={setUrl}
                  placeholder="example.com"
                  autoCapitalize="none"
                  keyboardType="url"
                  autoCorrect={false}
                />
                <ActionButton
                  label={url.trim() ? 'Scan website' : 'Continue'}
                  isLoading={busy}
                  onPress={() =>
                    url.trim()
                      ? withConsent(() => void run(next))
                      : void run(next)
                  }
                />
              </>
            )}
            {stage === 'voice' && (
              <>
                <Text style={styles.title}>What do you offer?</Text>
                <TextInput
                  {...input}
                  multiline
                  value={offer}
                  onChangeText={setOffer}
                  accessibilityLabel="Offer"
                  placeholder="What makes your product different?"
                />
                <Text style={styles.title}>Who is it for?</Text>
                <TextInput
                  {...input}
                  value={audience}
                  onChangeText={setAudience}
                  accessibilityLabel="Audience"
                  placeholder="Describe your audience"
                />
                <ChoiceChips
                  label="Tone"
                  value={tone}
                  onChange={setTone}
                  isDisabled={busy}
                  options={[
                    { label: 'Brand', value: 'keep' },
                    { label: 'Casual', value: 'casual' },
                    { label: 'Professional', value: 'professional' },
                  ]}
                />
                <Text style={styles.meta}>
                  {setup.credits === 0
                    ? 'You have no usage left. Add more in Genfeed on the web to create drafts.'
                    : 'Nothing publishes automatically.'}
                </Text>
                <ActionButton
                  label="Create first drafts"
                  isLoading={busy}
                  isDisabled={!offer.trim() || setup.credits === 0}
                  onPress={() => withConsent(() => void run(create))}
                />
              </>
            )}
            {stage === 'review' && result && (
              <>
                {result.imageUrl && (
                  <Image
                    source={{ uri: result.imageUrl }}
                    style={{ width: '100%', aspectRatio: 1, borderRadius: 18 }}
                  />
                )}
                {result.drafts.map((d) => (
                  <View key={d.postId} style={styles.card}>
                    <Text style={styles.title}>
                      {d.platform === 'twitter' ? 'X' : d.platform}
                    </Text>
                    <Text selectable style={styles.body}>
                      {d.text}
                    </Text>
                  </View>
                ))}
              </>
            )}
            <ActionButton
              label={stage === 'review' ? 'Finish setup' : 'Skip setup'}
              variant="secondary"
              isDisabled={busy}
              onPress={exit}
            />
          </>
        ) : isLoading ? (
          <ActivityIndicator color={colors.primary} />
        ) : (
          <>
            <ActionButton label="Retry" onPress={() => void refetch()} />
            <ActionButton
              label="Sign out"
              variant="secondary"
              onPress={() => void signOut()}
            />
          </>
        )}
        {(error || loadError) && (
          <Text accessibilityRole="alert" style={styles.errorText}>
            {error || loadError?.message}
          </Text>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
