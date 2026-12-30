import type { OrganizationOption } from '@genfeedai/contracts/interfaces';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { InlineNotice } from '@/components/InlineNotice';
import { ErrorScreen, LoadingScreen } from '@/components/ScreenStates';
import { createWorkflowScreenStyles } from '@/components/workflow-screen.styles';
import { useMobileTheme } from '@/contexts/theme-context';
import { useWorkspace } from '@/contexts/workspace-context';
import { useThemedStyles } from '@/hooks/use-themed-styles';

/** Short lists need no search. */
const SEARCH_FROM = 8;

function matching(
  organizations: OrganizationOption[],
  search: string,
): OrganizationOption[] {
  const term = search.trim().toLowerCase();
  if (!term) return organizations;
  return organizations.flatMap((organization) => {
    if (organization.label.toLowerCase().includes(term)) return [organization];
    const brands = organization.brands.filter(({ label }) =>
      label.toLowerCase().includes(term),
    );
    return brands.length ? [{ ...organization, brands }] : [];
  });
}

function Logo({ label, uri }: { label: string; uri: string | null }) {
  const { colors } = useMobileTheme();

  return (
    <View
      style={{
        alignItems: 'center',
        backgroundColor: colors.bgTertiary,
        borderRadius: 9,
        height: 38,
        justifyContent: 'center',
        overflow: 'hidden',
        width: 38,
      }}
    >
      <Text style={{ color: colors.textMuted, fontWeight: '600' }}>
        {label.charAt(0).toUpperCase()}
      </Text>
      {uri ? (
        <Image
          source={{ uri }}
          cachePolicy="memory-disk"
          contentFit="cover"
          style={{ height: '100%', position: 'absolute', width: '100%' }}
        />
      ) : null}
    </View>
  );
}

export default function Workspace() {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { colors } = useMobileTheme();
  const router = useRouter();
  const { current, error, organizations, refresh, switchTo } = useWorkspace();
  const [search, setSearch] = useState('');
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState('');

  if (!current) {
    return error ? (
      <ErrorScreen message={error.message} onRetry={() => void refresh()} />
    ) : (
      <LoadingScreen message="Loading workspaces..." />
    );
  }

  async function open(organizationId: string, brandId: string) {
    if (brandId === current?.brandId) {
      router.back();
      return;
    }
    setOpeningId(brandId);
    setSwitchError('');
    try {
      await switchTo({ brandId, organizationId });
      // Starts on the thread list: an open thread belongs to the old brand.
      router.dismissTo({
        params: { fresh: String(Date.now()), thread: '', title: '' },
        pathname: '/agent',
      });
    } catch (cause) {
      setSwitchError(
        cause instanceof Error
          ? cause.message
          : 'The workspace could not be opened.',
      );
      setOpeningId(null);
    }
  }

  const brandCount = organizations.reduce(
    (count, { brands }) => count + brands.length,
    0,
  );
  const shown = matching(organizations, search);

  return (
    <ScrollView
      contentContainerStyle={styles.contentContainer}
      keyboardShouldPersistTaps="handled"
      style={styles.container}
    >
      <Text style={styles.meta}>
        This changes the workspace on your other devices too.
      </Text>
      {switchError ? <InlineNotice message={switchError} tone="error" /> : null}
      {brandCount >= SEARCH_FROM ? (
        <TextInput
          accessibilityLabel="Search workspaces"
          autoCorrect={false}
          onChangeText={setSearch}
          placeholder="Search"
          placeholderTextColor={colors.textMuted}
          style={[styles.input, { minHeight: 44, paddingVertical: 10 }]}
          value={search}
        />
      ) : null}
      {shown.length === 0 ? (
        <Text style={styles.meta}>No workspace matches.</Text>
      ) : null}
      {shown.map((organization) => (
        <View key={organization.id} style={styles.section}>
          <Text accessibilityRole="header" style={styles.meta}>
            {organization.label}
          </Text>
          {organization.brands.length === 0 ? (
            <Text style={styles.meta}>No brands yet.</Text>
          ) : null}
          {organization.brands.map((brand) => {
            const isCurrent = brand.id === current.brandId;
            return (
              <Pressable
                key={brand.id}
                accessibilityLabel={`${brand.label}, ${organization.label}`}
                accessibilityRole="radio"
                accessibilityState={{
                  checked: isCurrent,
                  disabled: openingId !== null,
                }}
                disabled={openingId !== null}
                onPress={() => void open(organization.id, brand.id)}
                style={({ pressed }) => ({
                  alignItems: 'center',
                  flexDirection: 'row',
                  gap: 12,
                  minHeight: 52,
                  opacity: pressed ? 0.6 : 1,
                })}
              >
                <Logo label={brand.label} uri={brand.logoUrl} />
                <Text numberOfLines={1} style={[styles.title, { flex: 1 }]}>
                  {brand.label}
                </Text>
                {openingId === brand.id ? (
                  <ActivityIndicator color={colors.textMuted} />
                ) : isCurrent ? (
                  <SymbolView
                    name="checkmark"
                    size={18}
                    tintColor={colors.primary}
                  />
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ))}
    </ScrollView>
  );
}
