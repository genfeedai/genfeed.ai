import { Tabs } from 'expo-router';
import { type SFSymbol, SymbolView } from 'expo-symbols';
import { Button, type ColorValue } from 'react-native';
import { useMobileAuth } from '@/contexts/auth-context';
import { useMobileTheme } from '@/contexts/theme-context';

function SignOutButton() {
  const { signOut } = useMobileAuth();
  return <Button title="Sign out" onPress={() => signOut()} />;
}

interface TabIconProps {
  color: ColorValue;
  name: SFSymbol;
  size: number;
}

function TabIcon({ color, name, size }: TabIconProps) {
  return <SymbolView name={name} size={size} tintColor={color} />;
}

export default function TabsLayout() {
  const { colors } = useMobileTheme();

  return (
    <Tabs
      backBehavior="history"
      screenOptions={{
        headerRight: () => <SignOutButton />,
        headerStyle: {
          backgroundColor: colors.bgSecondary,
        },
        headerTintColor: colors.textPrimary,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textSubtle,
        tabBarStyle: {
          backgroundColor: colors.bgSecondary,
          borderTopColor: colors.bgTertiary,
        },
      }}
    >
      <Tabs.Screen
        name="review"
        options={{
          tabBarIcon: ({ color, size }) => (
            <TabIcon color={color} name="checkmark.circle" size={size} />
          ),
          title: 'Review',
        }}
      />
      <Tabs.Screen
        name="generate"
        options={{
          tabBarIcon: ({ color, size }) => (
            <TabIcon color={color} name="sparkles" size={size} />
          ),
          title: 'Create',
        }}
      />
      <Tabs.Screen
        name="schedule"
        options={{
          tabBarIcon: ({ color, size }) => (
            <TabIcon color={color} name="calendar" size={size} />
          ),
          title: 'Schedule',
        }}
      />
      <Tabs.Screen
        name="content"
        options={{
          tabBarIcon: ({ color, size }) => (
            <TabIcon color={color} name="photo.on.rectangle" size={size} />
          ),
          title: 'Library',
        }}
      />
      <Tabs.Screen
        name="analytics"
        options={{
          tabBarIcon: ({ color, size }) => (
            <TabIcon color={color} name="chart.bar" size={size} />
          ),
          title: 'Analytics',
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          tabBarIcon: ({ color, size }) => (
            <TabIcon color={color} name="gearshape" size={size} />
          ),
          title: 'Settings',
        }}
      />
    </Tabs>
  );
}
