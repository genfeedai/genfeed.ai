import Constants from 'expo-constants';
import { Image } from 'expo-image';
import { Redirect, useRouter } from 'expo-router';
import { type ComponentRef, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  type TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PromptComposer } from '@/components/PromptComposer';
import {
  GUEST_SUGGESTIONS,
  PromptSuggestions,
} from '@/components/PromptSuggestions';
import { createWorkflowScreenStyles } from '@/components/workflow-screen.styles';
import { useMobileAuth } from '@/contexts/auth-context';
import { useGuest } from '@/contexts/guest-context';
import { useMobileTheme } from '@/contexts/theme-context';
import { useAIConsent } from '@/hooks/use-ai-consent';
import { useThemedStyles } from '@/hooks/use-themed-styles';
import { tryImage } from '@/services/guest-image.service';

const MAX_PROMPT_LENGTH = 1000;

/** One prompt. The first image is free; everything after it needs an account. */
export default function Guest() {
  const withConsent = useAIConsent();
  const { isSignedIn } = useMobileAuth();
  const { preview, save, agentDraft, setAgentDraft } = useGuest();
  const { colors } = useMobileTheme();
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const router = useRouter();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [isBlocked, setIsBlocked] = useState(
    Platform.OS !== 'ios' ||
      Constants.expoConfig?.extra?.guestTrialEnabled !== true,
  );
  const [error, setError] = useState('');

  if (isSignedIn) return <Redirect href="/welcome" />;

  const hasFreeImage = !isBlocked && !preview.imageUrl;
  const login = () => router.push('/login');

  function send() {
    const prompt = agentDraft.trim();
    if (!prompt || isBusy) return;
    if (!hasFreeImage) {
      login();
      return;
    }
    withConsent(() => void makeImage(prompt));
  }

  async function makeImage(prompt: string) {
    setIsBusy(true);
    setError('');
    try {
      const result = await tryImage(prompt);
      if (result.status === 'ready') {
        save({ prompt, imageUrl: result.imageUrl });
        setAgentDraft('');
      } else {
        setIsBlocked(true);
        setError(
          result.status === 'used'
            ? 'This iPhone has used its free image.'
            : 'This device isn’t eligible for a free image.',
        );
      }
    } catch {
      setError('The free image isn’t available right now. Try again later.');
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgPrimary }}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1, paddingHorizontal: 18 }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Image
            source={require('../../assets/images/icon.png')}
            style={{ width: 32, height: 32, borderRadius: 9 }}
          />
          <Text style={[styles.title, { flex: 1 }]}>Genfeed</Text>
          <Pressable accessibilityRole="button" onPress={login}>
            <Text style={styles.link}>Sign in</Text>
          </Pressable>
        </View>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          style={{ marginHorizontal: -18 }}
          contentContainerStyle={{
            flexGrow: 1,
            gap: 16,
            paddingHorizontal: 18,
            paddingVertical: 16,
          }}
        >
          {preview.imageUrl ? (
            <>
              <Text
                selectable
                style={{
                  alignSelf: 'flex-end',
                  backgroundColor: colors.bgSecondary,
                  borderRadius: 18,
                  color: colors.textPrimary,
                  fontSize: 17,
                  lineHeight: 25,
                  maxWidth: '88%',
                  padding: 14,
                }}
              >
                {preview.prompt}
              </Text>
              <Image
                accessibilityLabel="Your free image"
                source={{ uri: preview.imageUrl }}
                style={{ width: '100%', aspectRatio: 1, borderRadius: 20 }}
              />
            </>
          ) : (
            <PromptSuggestions
              onPick={(prompt) => {
                if (isBusy) return;
                setAgentDraft(prompt);
                input.current?.focus();
              }}
              suggestions={GUEST_SUGGESTIONS}
            />
          )}
        </ScrollView>
        {error ? (
          <Text accessibilityRole="alert" style={styles.errorText}>
            {error}
          </Text>
        ) : null}
        <Text style={[styles.meta, { paddingVertical: 10 }]}>
          {isBusy
            ? 'Making your image…'
            : hasFreeImage
              ? 'Your first image is free.'
              : 'Sign in to send. We keep your prompt.'}
        </Text>
        <PromptComposer
          inputLabel="Prompt"
          inputRef={input}
          isBusy={isBusy}
          maxLength={MAX_PROMPT_LENGTH}
          onChangeText={setAgentDraft}
          onSend={send}
          placeholder={hasFreeImage ? 'Describe an image' : 'Describe it'}
          sendLabel={hasFreeImage ? 'Generate free image' : 'Sign in to send'}
          value={agentDraft}
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
