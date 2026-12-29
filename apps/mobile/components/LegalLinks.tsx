import { useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { useMobileTheme } from '@/contexts/theme-context';

export function LegalLinks() {
  const router = useRouter();
  const { colors } = useMobileTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'center',
        gap: 16,
        flexWrap: 'wrap',
      }}
    >
      {(
        [
          ['Privacy Policy', '/legal/privacy'],
          ['Terms of Service', '/legal/terms'],
        ] as const
      ).map(([label, route]) => (
        <Pressable
          key={route}
          accessibilityRole="link"
          onPress={() => router.push(route)}
          style={{ minHeight: 44, justifyContent: 'center' }}
        >
          <Text style={{ color: colors.primary }}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}
