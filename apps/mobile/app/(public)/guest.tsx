import Constants from 'expo-constants';
import { Image } from 'expo-image';
import { Redirect, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ActionButton } from '@/components/ActionButton';
import { ImagePresets } from '@/components/ImagePresets';
import { createWorkflowScreenStyles } from '@/components/workflow-screen.styles';
import { useMobileAuth } from '@/contexts/auth-context';
import { useGuest } from '@/contexts/guest-context';
import { useMobileTheme } from '@/contexts/theme-context';
import { useAIConsent } from '@/hooks/use-ai-consent';
import { useThemedStyles } from '@/hooks/use-themed-styles';
import { tryImage } from '@/services/guest-image.service';

export default function Guest() {
  const withConsent = useAIConsent();
  const { isSignedIn } = useMobileAuth();
  const { preview, save, agentDraft, setAgentDraft } = useGuest();
  const [tab, setTab] = useState<'Agent' | 'Create'>('Agent');
  const { colors } = useMobileTheme();
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(
    Platform.OS !== 'ios' ||
      Constants.expoConfig?.extra?.guestTrialEnabled !== true,
  );
  const [error, setError] = useState('');
  if (isSignedIn) return <Redirect href="/welcome" />;
  async function generate() {
    const prompt = preview.prompt.trim();
    if (!prompt || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await tryImage(prompt);
      if (result.status === 'ready')
        save({ prompt, imageUrl: result.imageUrl });
      else {
        setBlocked(true);
        setError(
          result.status === 'used'
            ? 'This iPhone has used its free image.'
            : 'This device isn’t eligible for a free image.',
        );
      }
    } catch {
      setError(
        'Free preview unavailable. Try again later or sign in to use credits.',
      );
    } finally {
      setBusy(false);
    }
  }
  const login = () => router.push('/login');
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgPrimary }}>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.contentContainer, { flexGrow: 1 }]}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Image
            source={require('../../assets/images/icon.png')}
            style={{ width: 36, height: 36, borderRadius: 10 }}
          />
          <Text style={[styles.title, { flex: 1 }]}>Genfeed</Text>
          <Pressable onPress={login} accessibilityRole="button">
            <Text style={styles.link}>Sign in</Text>
          </Pressable>
        </View>
        {tab === 'Agent' ? (
          <View style={{ flex: 1, justifyContent: 'center', gap: 18 }}>
            <Text
              style={{
                fontWeight: '700',
                fontSize: 30,
                color: colors.textPrimary,
              }}
            >
              How can I help?
            </Text>
            <TextInput
              multiline
              placeholder="Ask Genfeed…"
              placeholderTextColor={colors.textMuted}
              style={styles.input}
              value={agentDraft}
              onChangeText={setAgentDraft}
            />
            <View style={{ gap: 12 }}>
              <ActionButton label="Sign in to chat" onPress={login} />
              <ActionButton
                variant="secondary"
                label={busy ? 'View generation' : 'Explore image presets'}
                onPress={() => setTab('Create')}
              />
            </View>
          </View>
        ) : (
          <>
            <Text
              style={{
                fontWeight: '700',
                fontSize: 32,
                letterSpacing: -1,
                color: colors.textPrimary,
              }}
            >
              {preview.imageUrl ? 'Your first image' : 'What should we create?'}
            </Text>
            {preview.imageUrl ? (
              <>
                <Image
                  source={{ uri: preview.imageUrl }}
                  style={{ width: '100%', aspectRatio: 1, borderRadius: 20 }}
                />
                <Text selectable style={styles.body}>
                  {preview.prompt}
                </Text>
              </>
            ) : (
              <>
                <ImagePresets
                  disabled={busy}
                  onPick={(prompt) => save({ prompt })}
                />
                <TextInput
                  multiline
                  editable={!busy}
                  maxLength={1000}
                  value={preview.prompt}
                  onChangeText={(prompt) => save({ prompt })}
                  style={styles.input}
                  placeholder="Describe an image…"
                  placeholderTextColor={colors.textMuted}
                />
              </>
            )}
            {!!error && (
              <Text accessibilityRole="alert" style={styles.errorText}>
                {error}
              </Text>
            )}
            {!blocked && !preview.imageUrl ? (
              <>
                <ActionButton
                  label="Generate free image"
                  isLoading={busy}
                  isDisabled={!preview.prompt.trim()}
                  onPress={() => withConsent(generate)}
                />
                <Text style={styles.meta}>
                  One free image per eligible iPhone. Further generations
                  require an account and credits.
                </Text>
              </>
            ) : (
              <>
                <ActionButton label="Continue to sign in" onPress={login} />
                <Text style={styles.meta}>
                  Your prompt will be saved while you sign in. Generation uses
                  credits.
                </Text>
              </>
            )}
          </>
        )}
      </ScrollView>
      <View
        style={{ flexDirection: 'row', backgroundColor: colors.bgSecondary }}
      >
        {(['Agent', 'Library', 'Create', 'Calendar', 'Apps'] as const).map(
          (name) => (
            <Pressable
              key={name}
              accessibilityRole="tab"
              accessibilityState={{ selected: name === tab }}
              onPress={() => {
                if (name === 'Agent' || name === 'Create') setTab(name);
                else login();
              }}
              style={{
                flex: 1,
                alignItems: 'center',
                paddingVertical: 12,
                gap: 5,
              }}
            >
              <SymbolView
                name={
                  (
                    {
                      Agent: 'sparkles',
                      Library: 'photo.on.rectangle',
                      Create: 'plus.circle.fill',
                      Calendar: 'calendar',
                      Apps: 'square.grid.2x2',
                    } as const
                  )[name]
                }
                size={23}
                tintColor={tab === name ? colors.primary : colors.textMuted}
              />
              <Text
                style={{
                  fontSize: 12,
                  color: tab === name ? colors.primary : colors.textMuted,
                }}
              >
                {name}
              </Text>
            </Pressable>
          ),
        )}
      </View>
    </SafeAreaView>
  );
}
