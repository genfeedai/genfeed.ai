import { Redirect, Stack } from 'expo-router';
import { useMobileAuth } from '@/contexts/auth-context';
import { useMobileTheme } from '@/contexts/theme-context';

// Keeps the tabs underneath a detail screen that a link opened directly.
export const unstable_settings = { anchor: '(tabs)' };

export default function ProtectedLayout() {
  const { isLoaded, isSignedIn } = useMobileAuth();
  const { colors } = useMobileTheme();

  if (!isLoaded) {
    return null;
  }

  if (!isSignedIn) {
    return <Redirect href="/login" />;
  }

  // Detail screens sit above the tabs. The native tab bar cannot select a
  // hidden tab, so a detail screen registered as one closes as it opens.
  return (
    <Stack
      screenOptions={{
        contentStyle: { backgroundColor: colors.bgSecondary },
        headerBackButtonDisplayMode: 'minimal',
        headerStyle: { backgroundColor: colors.bgSecondary },
        headerTintColor: colors.textPrimary,
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen
        name="batch/[approvalId]"
        options={{ title: 'Review posts' }}
      />
      <Stack.Screen name="review" options={{ title: 'Review' }} />
      <Stack.Screen name="generate" options={{ title: 'Create' }} />
      <Stack.Screen name="analytics" options={{ title: 'Analytics' }} />
      <Stack.Screen name="playground" options={{ title: 'Playground' }} />
      <Stack.Screen name="tools/[tool]" options={{ title: 'Apps' }} />
      <Stack.Screen name="ingredient/[id]" options={{ title: 'Details' }} />
    </Stack>
  );
}
