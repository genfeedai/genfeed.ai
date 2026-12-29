import type { NativeThemeColors } from '@genfeedai/ui/semantic/mobile';
import * as Apple from 'expo-apple-authentication';
import { Redirect, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LegalLinks } from '@/components/LegalLinks';
import { borderRadius } from '@/constants';
import { useMobileAuth } from '@/contexts/auth-context';
import { useMobileTheme } from '@/contexts/theme-context';
import { useThemedStyles } from '@/hooks/use-themed-styles';

export default function Login() {
  const { colors, resolvedTheme } = useMobileTheme();
  const styles = useThemedStyles(createStyles);
  const {
    isLoaded,
    isSignedIn,
    signInWithEmail,
    signInWithApple,
    signInWithGoogle,
  } = useMobileAuth();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isAppleLoading, setIsAppleLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

  const [appleAvailable, setAppleAvailable] = useState(false);
  useEffect(() => {
    Apple.isAvailableAsync()
      .then(setAppleAvailable)
      .catch(() => setAppleAvailable(false));
  }, []);
  const handleAppleSignIn = async () => {
    if (!isLoaded || isAppleLoading || isLoading || isGoogleLoading) return;
    setIsAppleLoading(true);
    try {
      await signInWithApple();
    } catch {
      Alert.alert(
        'Apple sign-in failed',
        'Try again or use another sign-in method.',
      );
    } finally {
      setIsAppleLoading(false);
    }
  };
  if (isSignedIn) return <Redirect href="/welcome" />;
  const handleSignIn = async () => {
    if (!isLoaded || isAppleLoading || isLoading) {
      return;
    }

    try {
      setIsLoading(true);
      await signInWithEmail({ email, password });
    } catch (err: unknown) {
      const error = err as { errors?: { message: string }[]; message?: string };
      Alert.alert(
        'Sign in failed',
        error.errors?.[0]?.message || error.message || 'An error occurred',
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (!isLoaded || isAppleLoading || isGoogleLoading || isLoading) return;
    setIsGoogleLoading(true);
    try {
      await signInWithGoogle();
    } catch (error) {
      Alert.alert(
        'Google sign-in failed',
        error instanceof Error ? error.message : 'Please try again.',
      );
    } finally {
      setIsGoogleLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <Pressable
        accessibilityLabel="Back"
        accessibilityRole="button"
        disabled={isLoading || isAppleLoading || isGoogleLoading}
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
      <View style={styles.content}>
        <View style={styles.header}>
          <Image
            source={require('../../assets/images/icon.png')}
            style={styles.logo}
          />
          <Text style={styles.title}>Genfeed</Text>
          <Text style={styles.subtitle}>Sign in or create an account.</Text>
        </View>

        <View style={styles.form}>
          {appleAvailable && (
            <View
              pointerEvents={
                isLoading || isAppleLoading || isGoogleLoading || !isLoaded
                  ? 'none'
                  : 'auto'
              }
            >
              <Apple.AppleAuthenticationButton
                buttonType={Apple.AppleAuthenticationButtonType.CONTINUE}
                buttonStyle={
                  resolvedTheme === 'dark'
                    ? Apple.AppleAuthenticationButtonStyle.WHITE
                    : Apple.AppleAuthenticationButtonStyle.BLACK
                }
                cornerRadius={12}
                style={{ width: '100%', height: 52 }}
                onPress={handleAppleSignIn}
              />
            </View>
          )}
          <Pressable
            accessibilityRole="button"
            disabled={
              isGoogleLoading || isAppleLoading || isLoading || !isLoaded
            }
            onPress={handleGoogleSignIn}
            style={[
              styles.googleButton,
              isGoogleLoading && styles.signInButtonDisabled,
            ]}
          >
            {isGoogleLoading ? (
              <ActivityIndicator
                color={colors.primaryForeground}
                size="small"
              />
            ) : (
              <Text style={styles.googleButtonText}>Continue with Google</Text>
            )}
          </Pressable>

          <View style={styles.divider}>
            <View style={styles.dividerLine} />
            <Text style={styles.dividerText}>or</Text>
            <View style={styles.dividerLine} />
          </View>
          <View style={styles.inputContainer}>
            <Text style={styles.inputLabel}>Email</Text>
            <TextInput
              autoCapitalize="none"
              editable={!isLoading}
              keyboardType="email-address"
              onChangeText={setEmail}
              placeholder="Enter your email"
              placeholderTextColor={colors.textSubtle}
              style={styles.input}
              value={email}
            />
          </View>

          <View style={styles.inputContainer}>
            <Text style={styles.inputLabel}>Password</Text>
            <TextInput
              editable={!isLoading}
              onChangeText={setPassword}
              placeholder="Enter your password"
              placeholderTextColor={colors.textSubtle}
              secureTextEntry
              style={styles.input}
              value={password}
            />
          </View>

          <Pressable
            accessibilityRole="button"
            disabled={
              isGoogleLoading ||
              isAppleLoading ||
              isLoading ||
              !email ||
              !password
            }
            onPress={handleSignIn}
            style={[
              styles.signInButton,

              isLoading && styles.signInButtonDisabled,
            ]}
          >
            {isLoading ? (
              <ActivityIndicator color={colors.textPrimary} size="small" />
            ) : (
              <Text style={styles.signInButtonText}>Sign In</Text>
            )}
          </Pressable>
          <LegalLinks />
        </View>
      </View>
    </SafeAreaView>
  );
}

const createStyles = (colors: NativeThemeColors) =>
  StyleSheet.create({
    logo: { width: 64, height: 64, borderRadius: 16, marginBottom: 16 },
    back: { alignSelf: 'flex-start', padding: 12 },
    container: { backgroundColor: colors.bgPrimary, flex: 1 },
    content: { flex: 1, justifyContent: 'center', padding: 24 },
    form: {
      gap: 16,
    },
    divider: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 12,
    },
    dividerLine: {
      backgroundColor: colors.bgBorder,
      flex: 1,
      height: 1,
    },
    dividerText: {
      color: colors.textMuted,
      fontSize: 12,
      fontWeight: '500',
    },
    googleButton: {
      alignItems: 'center',
      backgroundColor: colors.primary,
      borderColor: colors.bgBorder,
      borderRadius: 12,
      borderWidth: 1,
      paddingVertical: 14,
    },
    googleButtonText: {
      color: colors.primaryForeground,
      fontSize: 16,
      fontWeight: '600',
    },
    header: { alignItems: 'center', marginBottom: 32 },
    input: {
      backgroundColor: colors.bgTertiary,
      borderColor: colors.bgBorder,
      borderRadius: borderRadius.xl,
      borderWidth: 1,
      color: colors.textPrimary,
      fontSize: 16,
      padding: 14,
    },
    inputContainer: {
      gap: 6,
    },
    inputLabel: {
      color: colors.textMuted,
      fontSize: 14,
      fontWeight: '500',
    },
    signInButton: {
      alignItems: 'center',
      backgroundColor: colors.bgTertiary,
      borderRadius: borderRadius.xxl,
      marginTop: 8,
      paddingVertical: 14,
    },
    signInButtonDisabled: {
      opacity: 0.6,
    },
    signInButtonText: {
      color: colors.textPrimary,
      fontSize: 16,
      fontWeight: '600',
    },
    subtitle: {
      color: colors.textMuted,
      fontSize: 16,
    },
    title: {
      color: colors.textPrimary,
      fontSize: 28,
      fontWeight: 'bold',
      marginBottom: 8,
    },
  });
