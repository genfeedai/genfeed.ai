import { Tabs } from 'expo-router';
import { type SFSymbol, SymbolView } from 'expo-symbols';
import type { ColorValue } from 'react-native';
import { View } from 'react-native';
import { WorkspaceButton } from '@/components/WorkspaceButton';
import { JobStrip } from '@/contexts/studio-context';
import { useMobileTheme } from '@/contexts/theme-context';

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
      screenLayout={({ children }) => (
        <View style={{ flex: 1 }}>
          <View style={{ flex: 1 }}>{children}</View>
          <JobStrip />
        </View>
      )}
      backBehavior="history"
      screenOptions={{
        headerStyle: {
          backgroundColor: colors.bgPrimary,
        },
        headerRight: () => <WorkspaceButton />,
        headerRightContainerStyle: { paddingRight: 16 },
        headerShadowVisible: false,
        headerTintColor: colors.textPrimary,
        headerTitleAlign: 'left',
        headerTitleStyle: { fontSize: 22, fontWeight: '700' },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textSubtle,
        tabBarStyle: {
          backgroundColor: colors.bgSecondary,
          borderTopColor: colors.bgTertiary,
        },
      }}
    >
      <Tabs.Screen
        name="agent"
        options={{
          title: 'Agent',
          tabBarIcon: ({ color, size }) => (
            <TabIcon color={color} name="sparkles" size={size} />
          ),
        }}
      />
      <Tabs.Screen
        name="schedule"
        options={{
          title: 'Calendar',
          tabBarIcon: ({ color, size }) => (
            <TabIcon color={color} name="calendar" size={size} />
          ),
        }}
      />
      <Tabs.Screen
        name="generate"
        options={{
          title: 'Create',
          tabBarIcon: ({ color, size }) => (
            <TabIcon color={color} name="plus.circle" size={size} />
          ),
        }}
      />
      <Tabs.Screen
        name="more"
        options={{
          title: 'More',
          tabBarIcon: ({ color, size }) => (
            <TabIcon color={color} name="ellipsis" size={size} />
          ),
        }}
      />
    </Tabs>
  );
}
