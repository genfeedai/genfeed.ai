import { AgentThreadOwnerFilter } from '@genfeedai/contracts';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { ChoiceChips } from '@/components/ChoiceChips';
import { createWorkflowScreenStyles } from '@/components/workflow-screen.styles';
import { useMobileTheme } from '@/contexts/theme-context';
import { useThemedStyles } from '@/hooks/use-themed-styles';
import {
  type ThreadListSettings,
  type ThreadRowSize,
  threadListSettings,
} from '@/services/thread-list-settings';

const OWNERS = [
  { label: 'All', value: AgentThreadOwnerFilter.ALL },
  { label: 'Mine', value: AgentThreadOwnerFilter.MINE },
  { label: 'Shared with me', value: AgentThreadOwnerFilter.SHARED },
] as const;

const ROW_SIZES: readonly { label: string; value: ThreadRowSize }[] = [
  { label: 'Large', value: 'large' },
  { label: 'Compact', value: 'compact' },
];

/** Search, and the filters behind its button. */
export function ThreadListFilters({
  onSearch,
  search,
  settings: { owner, rowSize },
}: {
  onSearch: (search: string) => void;
  search: string;
  settings: ThreadListSettings;
}) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { colors } = useMobileTheme();
  const [isOpen, setIsOpen] = useState(false);
  const isFiltered = owner !== AgentThreadOwnerFilter.ALL;

  return (
    <View style={{ gap: 12 }}>
      <View style={{ alignItems: 'center', flexDirection: 'row', gap: 8 }}>
        <View
          style={{
            alignItems: 'center',
            backgroundColor: colors.bgTertiary,
            borderRadius: 12,
            flex: 1,
            flexDirection: 'row',
            gap: 8,
            paddingHorizontal: 12,
          }}
        >
          <SymbolView
            name="magnifyingglass"
            size={16}
            tintColor={colors.textMuted}
          />
          <TextInput
            accessibilityLabel="Search threads"
            autoCorrect={false}
            clearButtonMode="while-editing"
            onChangeText={onSearch}
            placeholder="Search threads"
            placeholderTextColor={colors.textMuted}
            returnKeyType="search"
            style={{
              color: colors.textPrimary,
              flex: 1,
              fontSize: 16,
              height: 44,
            }}
            value={search}
          />
        </View>
        <Pressable
          accessibilityLabel={isFiltered ? 'Filters, on' : 'Filters'}
          accessibilityRole="button"
          accessibilityState={{ expanded: isOpen }}
          onPress={() => setIsOpen(!isOpen)}
          style={{
            alignItems: 'center',
            height: 44,
            justifyContent: 'center',
            width: 44,
          }}
        >
          <SymbolView
            name="line.3.horizontal.decrease"
            size={20}
            tintColor={isOpen || isFiltered ? colors.primary : colors.textMuted}
          />
        </Pressable>
      </View>
      {isOpen ? (
        <>
          <Text style={styles.meta}>Owner</Text>
          <ChoiceChips
            label="Owner"
            onChange={(value) => threadListSettings.setOwner(value)}
            options={OWNERS}
            value={owner}
          />
          <Text style={styles.meta}>Row size</Text>
          <ChoiceChips
            label="Row size"
            onChange={(value) => threadListSettings.setRowSize(value)}
            options={ROW_SIZES}
            value={rowSize}
          />
        </>
      ) : null}
    </View>
  );
}
