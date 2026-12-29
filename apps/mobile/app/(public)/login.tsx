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
  const canSubmitEmail = Boolean(email && password) && busy === null;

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

  function submitEmail() {
    if (canSubmitEmail)
      void run('email', () => signInWithEmail({ email, password }));
  }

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
        contentContainerStyle={[
          styles.content,
          // Keeps the button above the keyboard.
          isEmailOpen && { justifyContent: 'flex-start', paddingTop: 0 },
        ]}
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
          style={styles.googleButton}
        >
          {busy === 'google' ? (
            <ActivityIndicator
              color={colors.googleButtonForeground}
              size="small"
            />
          ) : (
            <>
              <Image
                source={require('../../assets/images/google-g.svg')}
                style={{ height: 18, width: 18 }}
              />
              <Text style={styles.googleLabel}>Continue with Google</Text>
            </>
          )}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={busy !== null || !isLoaded}
          onPress={() => router.push('/scan')}
          style={styles.link}
        >
          <Text style={styles.linkLabel}>Scan code from computer</Text>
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
              onSubmitEditing={submitEmail}
              placeholder="Password"
              placeholderTextColor={colors.textMuted}
              returnKeyType="go"
              secureTextEntry
              style={styles.input}
              value={password}
            />
            <View style={{ flexDirection: 'row' }}>
              <ActionButton
                isDisabled={!canSubmitEmail}
                isLoading={busy === 'email'}
                label="Sign in"
                onPress={submitEmail}
              />
            </View>
          </>
        ) : (
          <Pressable
            accessibilityRole="button"
            disabled={busy !== null}
            onPress={() => setIsEmailOpen(true)}
            style={styles.link}
          >
            <Text style={styles.linkLabel}>Sign in with email</Text>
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
    linkLabel: { color: colors.textMuted, fontSize: 16, fontWeight: '500' },
    link: {
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 48,
    },
    googleButton: {
      alignItems: 'center',
      backgroundColor: colors.googleButton,
      borderColor: colors.googleButtonBorder,
      borderRadius: borderRadius.xxl,
      borderWidth: 1,
      flexDirection: 'row',
      gap: 12,
      height: 50,
      justifyContent: 'center',
    },
    googleLabel: {
      color: colors.googleButtonForeground,
      fontSize: 19,
      fontWeight: '500',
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
