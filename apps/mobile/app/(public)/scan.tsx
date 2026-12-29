import type { IPhoneSignInClaim } from '@genfeedai/contracts/interfaces';
import type { NativeThemeColors } from '@genfeedai/ui/semantic/mobile';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ActionButton } from '@/components/ActionButton';
import { borderRadius } from '@/constants';
import { useMobileAuth } from '@/contexts/auth-context';
import { useMobileTheme } from '@/contexts/theme-context';
import { useThemedStyles } from '@/hooks/use-themed-styles';
import { AuthRequestError, mobileAuthService } from '@/services/auth.service';

const ENDED =
  'The code expired, was cancelled or was already used. Show a new one on your computer.';
const OFFLINE =
  'Genfeed could not be reached. Check your connection and scan again. If that fails, show a new code on your computer.';
const NOT_A_CODE =
  'That is not a Genfeed sign-in code. On your computer, open Settings, then Personal.';

/** Scan the code a signed-in computer shows, then wait for it to confirm. */
export default function Scan() {
  const { colors } = useMobileTheme();
  const styles = useThemedStyles(createStyles);
  const { isSignedIn, signInWithComputer } = useMobileAuth();
  const router = useRouter();
  const [permission, requestPermission, readPermission] =
    useCameraPermissions();
  const [claim, setClaim] = useState<IPhoneSignInClaim | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  // The camera reports the same code many times a second.
  const isHandlingRef = useRef(false);
  const waitRef = useRef<AbortController | null>(null);

  // Stops waiting for the computer when the person leaves the screen.
  useFocusEffect(useCallback(() => () => waitRef.current?.abort(), []));
  // The person can allow the camera in the phone's settings and come back.
  useFocusEffect(
    useCallback(() => {
      const listener = AppState.addEventListener('change', (state) => {
        if (state === 'active') void readPermission().catch(() => undefined);
      });
      return () => listener.remove();
    }, [readPermission]),
  );

  if (isSignedIn) return <Redirect href="/welcome" />;

  async function handleScan(scanned: string) {
    if (isHandlingRef.current) return;
    const code = mobileAuthService.readComputerCode(scanned);
    if (!code) {
      setError(NOT_A_CODE);
      return;
    }
    isHandlingRef.current = true;
    const wait = new AbortController();
    waitRef.current = wait;
    setIsPaused(true);
    setError(null);
    try {
      const claimed = await mobileAuthService.claimComputerCode(code);
      if (wait.signal.aborted) return;
      setClaim(claimed);
      await signInWithComputer(claimed, wait.signal);
    } catch (failure) {
      if (!wait.signal.aborted) {
        setClaim(null);
        setError(
          failure instanceof AuthRequestError && failure.isFinal
            ? ENDED
            : OFFLINE,
        );
      }
    }
  }

  function scanAgain() {
    isHandlingRef.current = false;
    setError(null);
    setIsPaused(false);
  }

  function renderBody() {
    if (claim) {
      return (
        <>
          <Text accessibilityRole="header" style={styles.title}>
            Tap this number on your computer
          </Text>
          <Text
            accessibilityLabel={`Your number is ${claim.number}`}
            style={styles.number}
          >
            {claim.number}
          </Text>
          <ActivityIndicator color={colors.textMuted} />
        </>
      );
    }
    if (isPaused) {
      return error ? (
        <>
          <Text accessibilityRole="alert" style={styles.help}>
            {error}
          </Text>
          <View style={styles.row}>
            <ActionButton label="Scan again" onPress={scanAgain} />
          </View>
        </>
      ) : (
        <ActivityIndicator color={colors.textMuted} />
      );
    }
    if (!permission) return null;
    if (!permission.granted) {
      return (
        <>
          <Text style={styles.help}>
            Genfeed needs the camera to scan the code on your computer.
          </Text>
          <View style={styles.row}>
            <ActionButton
              label={permission.canAskAgain ? 'Continue' : 'Open Settings'}
              onPress={() =>
                void (permission.canAskAgain
                  ? requestPermission()
                  : Linking.openSettings())
              }
            />
          </View>
        </>
      );
    }
    return (
      <>
        <Text accessibilityRole="header" style={styles.title}>
          Scan the code on your computer
        </Text>
        <View style={styles.frame}>
          <CameraView
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => void handleScan(data)}
            style={styles.camera}
          />
        </View>
        <Text
          accessibilityRole={error ? 'alert' : undefined}
          style={styles.help}
        >
          {error ??
            'In Genfeed on your computer, open Settings, then Personal, and choose Show code. Only scan a code on your own computer.'}
        </Text>
      </>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <Pressable
        accessibilityLabel="Back"
        accessibilityRole="button"
        onPress={() =>
          router.canGoBack() ? router.back() : router.replace('/login')
        }
        style={styles.back}
      >
        <SymbolView
          name="chevron.left"
          size={22}
          tintColor={colors.textPrimary}
        />
      </Pressable>
      <View style={styles.content}>{renderBody()}</View>
    </SafeAreaView>
  );
}

const createStyles = (colors: NativeThemeColors) =>
  StyleSheet.create({
    back: { alignSelf: 'flex-start', padding: 12 },
    camera: { inset: 0, position: 'absolute' },
    container: { backgroundColor: colors.bgPrimary, flex: 1 },
    content: { flex: 1, gap: 24, justifyContent: 'center', padding: 24 },
    frame: {
      aspectRatio: 1,
      borderRadius: borderRadius.xxl,
      overflow: 'hidden',
      width: '100%',
    },
    help: {
      color: colors.textMuted,
      fontSize: 16,
      lineHeight: 22,
      textAlign: 'center',
    },
    number: {
      color: colors.textPrimary,
      fontSize: 72,
      fontVariant: ['tabular-nums'],
      fontWeight: '700',
      textAlign: 'center',
    },
    row: { flexDirection: 'row' },
    title: {
      color: colors.textPrimary,
      fontSize: 26,
      fontWeight: '700',
      textAlign: 'center',
    },
  });
