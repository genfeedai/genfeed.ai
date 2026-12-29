import type { NativeThemeColors } from '@genfeedai/ui/semantic/mobile';
import * as Apple from 'expo-apple-authentication';
import { Image } from 'expo-image';
import { Redirect, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ActionButton } from '@/components/ActionButton';
import { LegalLinks } from '@/components/LegalLinks';
import { borderRadius } from '@/constants';
import { useMobileAuth } from '@/contexts/auth-context';
import { useMobileTheme } from '@/contexts/theme-context';
import { useThemedStyles } from '@/hooks/use-themed-styles';

/** Google's own button colours. Its branding rules do not allow ours. */
const GOOGLE_BUTTON = {
  dark: {
    backgroundColor: '#131314',
    borderColor: '#8E918F',
    color: '#E3E3E3',
  },
  light: {
    backgroundColor: '#FFFFFF',
    borderColor: '#747775',
    color: '#1F1F1F',
  },
} as const;

type Method = 'apple' | 'email' | 'google';

export default function Login() {
  const { colors, resolvedTheme } = useMobileTheme();
  const styles = useThemedStyles(createStyles);
  const {
    isLoaded,
    isSignedIn,
    signInWithApple,
    signInWithEmail,
    signInWithGoogle,
  } = useMobileAuth();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isEmailOpen, setIsEmailOpen] = useState(false);
  const [busy, setBusy] = useState<Method | null>(null);

  if (isSignedIn) return <Redirect href="/welcome" />;

  async function run(method: Method, signIn: () => Promise<unknown>) {
    if (!isLoaded || busy) return;
    setBusy(method);
    try {
      await signIn();
    } catch (error) {
      if (method === 'apple')
        Alert.alert(
          'Apple sign-in failed',
          'Try again or use another sign-in method.',
        );
      else
        Alert.alert(
          'Sign in failed',
          error instanceof Error ? error.message : 'Please try again.',
        );
    } finally {
      setBusy(null);
    }
  }

  const google = GOOGLE_BUTTON[resolvedTheme];

  return (
    <SafeAreaView style={styles.container}>
      <Pressable
        accessibilityLabel="Back"
        accessibilityRole="button"
        disabled={busy !== null}
        onPress={() =>
          router.canGoBack() ? router.back() : router.replace('/guest')
        }
        style={styles.back}
      >
        <SymbolView
          name="chevron.left"
          size={22}
          tintColor={colors.textPrimary}
        />
      </Pressable>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <Text accessibilityRole="header" style={styles.title}>
          Sign in or create an account
        </Text>
        {Platform.OS === 'ios' ? (
          <View pointerEvents={busy ? 'none' : 'auto'}>
            <Apple.AppleAuthenticationButton
              buttonStyle={
                resolvedTheme === 'dark'
                  ? Apple.AppleAuthenticationButtonStyle.WHITE
                  : Apple.AppleAuthenticationButtonStyle.BLACK
              }
              buttonType={Apple.AppleAuthenticationButtonType.CONTINUE}
              cornerRadius={borderRadius.xxl}
              onPress={() => void run('apple', signInWithApple)}
              style={{ height: 50, width: '100%' }}
            />
          </View>
        ) : null}
        <Pressable
          accessibilityLabel="Continue with Google"
          accessibilityRole="button"
          disabled={busy !== null || !isLoaded}
          onPress={() => void run('google', signInWithGoogle)}
          style={[
            styles.googleButton,
            {
              backgroundColor: google.backgroundColor,
              borderColor: google.borderColor,
            },
          ]}
        >
          {busy === 'google' ? (
            <ActivityIndicator color={google.color} size="small" />
          ) : (
            <>
              <Image
                source={require('../../assets/images/google-g.svg')}
                style={{ height: 18, width: 18 }}
              />
              <Text
                style={{ color: google.color, fontSize: 19, fontWeight: '500' }}
              >
                Continue with Google
              </Text>
            </>
          )}
        </Pressable>
        {isEmailOpen ? (
          <>
            <TextInput
              accessibilityLabel="Email"
              autoCapitalize="none"
              autoComplete="email"
              autoFocus
              editable={!busy}
              keyboardType="email-address"
              onChangeText={setEmail}
              placeholder="Email"
              placeholderTextColor={colors.textMuted}
              style={styles.input}
              value={email}
            />
            <TextInput
              accessibilityLabel="Password"
              autoComplete="current-password"
              editable={!busy}
              onChangeText={setPassword}
              placeholder="Password"
              placeholderTextColor={colors.textMuted}
              secureTextEntry
              style={styles.input}
              value={password}
            />
            <View style={{ flexDirection: 'row' }}>
              <ActionButton
                isDisabled={!email || !password || busy !== null}
                isLoading={busy === 'email'}
                label="Sign in"
                onPress={() =>
                  void run('email', () => signInWithEmail({ email, password }))
                }
              />
            </View>
          </>
        ) : (
          <Pressable
            accessibilityRole="button"
            disabled={busy !== null}
            onPress={() => setIsEmailOpen(true)}
            style={styles.emailLink}
          >
            <Text style={styles.emailLabel}>Sign in with email</Text>
          </Pressable>
        )}
        <LegalLinks />
      </ScrollView>
    </SafeAreaView>
  );
}

const createStyles = (colors: NativeThemeColors) =>
  StyleSheet.create({
    back: { alignSelf: 'flex-start', padding: 12 },
    container: { backgroundColor: colors.bgPrimary, flex: 1 },
    content: { flexGrow: 1, gap: 12, justifyContent: 'center', padding: 24 },
    emailLabel: { color: colors.textMuted, fontSize: 16, fontWeight: '500' },
    emailLink: {
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 48,
    },
    googleButton: {
      alignItems: 'center',
      borderRadius: borderRadius.xxl,
      borderWidth: 1,
      flexDirection: 'row',
      gap: 12,
      height: 50,
      justifyContent: 'center',
    },
    input: {
      backgroundColor: colors.bgTertiary,
      borderColor: colors.bgBorder,
      borderRadius: borderRadius.xxl,
      borderWidth: 1,
      color: colors.textPrimary,
      fontSize: 16,
      height: 50,
      paddingHorizontal: 14,
    },
    title: {
      color: colors.textPrimary,
      fontSize: 26,
      fontWeight: '700',
      marginBottom: 16,
    },
  });
