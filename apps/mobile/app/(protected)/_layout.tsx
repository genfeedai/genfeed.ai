import { Redirect, Stack } from 'expo-router';
import { WorkspaceButton } from '@/components/WorkspaceButton';
import { useMobileAuth } from '@/contexts/auth-context';
import { StudioProvider } from '@/contexts/studio-context';
import { useMobileTheme } from '@/contexts/theme-context';
import { WorkspaceProvider } from '@/contexts/workspace-context';

// Keeps the tabs underneath a detail screen that a link opened directly.
export const unstable_settings = { anchor: '(tabs)' };

/** Pages that list a brand's work name the brand, as every tab does. */
const withSwitcher = { headerRight: () => <WorkspaceButton /> };

export default function ProtectedLayout() {
  const { isLoaded, isSignedIn, user } = useMobileAuth();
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
    <WorkspaceProvider key={user?.id}>
      <StudioProvider>
        <Stack
          screenOptions={{
            contentStyle: { backgroundColor: colors.bgSecondary },
            headerBackButtonDisplayMode: 'minimal',
            headerStyle: { backgroundColor: colors.bgSecondary },
            headerTintColor: colors.textPrimary,
          }}
        >
          <Stack.Screen
            name="(tabs)"
            options={{ headerShown: false, title: 'Back' }}
          />
          <Stack.Screen
            name="batch/[approvalId]"
            options={{ title: 'Review posts' }}
          />
          <Stack.Screen
            name="library"
            options={{ ...withSwitcher, title: 'Library' }}
          />
          <Stack.Screen name="workspace" options={{ title: 'Workspace' }} />
          <Stack.Screen name="welcome" options={{ headerShown: false }} />
          <Stack.Screen
            name="connections"
            options={{ title: 'Social accounts' }}
          />
          <Stack.Screen name="compose" options={{ title: 'New post' }} />
          <Stack.Screen
            name="review"
            options={{ ...withSwitcher, title: 'Review' }}
          />
          <Stack.Screen
            name="notifications"
            options={{ title: 'Notifications' }}
          />
          <Stack.Screen
            name="analytics"
            options={{ ...withSwitcher, title: 'Analytics' }}
          />
          <Stack.Screen name="ingredient/[id]" options={{ title: 'Details' }} />
        </Stack>
      </StudioProvider>
    </WorkspaceProvider>
  );
}
