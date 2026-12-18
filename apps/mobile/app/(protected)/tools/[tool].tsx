import { Redirect, Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ActionButton } from '@/components/ActionButton';
import { AgentConversation } from '@/components/AgentConversation';
import { createWorkflowScreenStyles } from '@/components/workflow-screen.styles';
import { tools } from '@/constants/tools';
import { useMobileAuth } from '@/contexts/auth-context';
import { useMobileTheme } from '@/contexts/theme-context';
import { useThemedStyles } from '@/hooks/use-themed-styles';
import {
  type Collection,
  collections,
  loadToolItems,
  type ToolItem,
} from '@/services/api/tools.service';

const destinations = [
  ['Agent', '/agent'],
  ['Library', '/content'],
  ['Calendar', '/schedule'],
  ...tools.filter(([, , route]) => route !== '/tools/all-apps'),
] as const;
function Directory({ tool }: { tool: string }) {
  const router = useRouter();
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { colors } = useMobileTheme();
  const [query, setQuery] = useState('');
  const routes =
    tool === 'publishing'
      ? ['/schedule', '/review', '/generate', '/tools/newsletter', '/analytics']
      : tool === 'workspace'
        ? ['/agent', '/content', '/schedule', '/review', '/analytics']
        : null;
  const items = destinations.filter(([label, path]) =>
    routes
      ? routes.includes(path)
      : label.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={styles.container}
      contentContainerStyle={styles.contentContainer}
    >
      {!routes && (
        <TextInput
          style={[styles.input, { minHeight: 46 }]}
          placeholder="Search apps"
          placeholderTextColor={colors.textMuted}
          value={query}
          onChangeText={setQuery}
        />
      )}
      {items.length === 0 && <Text style={styles.meta}>No matching apps</Text>}
      {items.map(([label, path]) => (
        <Pressable
          accessibilityRole="button"
          key={path}
          style={styles.card}
          onPress={() => router.push(path)}
        >
          <Text style={styles.title}>{label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}
interface ItemsProps {
  tool: Collection;
  conversation?: string;
}
function Items(props: ItemsProps) {
  const [revision, setRevision] = useState(0);
  return (
    <CollectionView
      key={revision}
      {...props}
      refresh={() => setRevision((n) => n + 1)}
    />
  );
}
function CollectionView({
  tool,
  conversation,
  refresh,
}: ItemsProps & { refresh: () => void }) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { colors } = useMobileTheme();
  const { getToken } = useMobileAuth();

  const [items, setItems] = useState<ToolItem[]>();
  const [error, setError] = useState('');
  const [selected, select] = useState<ToolItem>();
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [, heading, prompt] = collections[tool];
  // use-effect-audit: ignore cancel stale results after switching tools or accounts
  useEffect(() => {
    let active = true;
    async function load() {
      setItems(undefined);
      setError('');
      try {
        const token = await getToken();
        if (!token) throw new Error('Sign in again to continue.');
        const rows = await loadToolItems(token, tool, conversation);
        if (active) setItems(rows);
      } catch (e) {
        if (active)
          setError(e instanceof Error ? e.message : 'Could not load items.');
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [tool, conversation, getToken]);
  if (draft)
    return (
      <>
        <ActionButton
          label="Back to list"
          variant="secondary"
          onPress={() => setDraft('')}
        />
        <AgentConversation initialDraft={draft} />
      </>
    );
  if (selected && tool === 'messages' && !conversation)
    return (
      <>
        <ActionButton
          label="Back to conversations"
          variant="secondary"
          onPress={() => select(undefined)}
        />
        <Items key={selected.id} tool={tool} conversation={selected.id} />
      </>
    );
  const filtered = items?.filter((item) =>
    [item.title, item.detail, item.summary]
      .join(' ')
      .toLowerCase()
      .includes(query.toLowerCase().trim()),
  );
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={styles.container}
      contentContainerStyle={styles.contentContainer}
    >
      <View
        style={[
          styles.actions,
          { alignItems: 'center', justifyContent: 'space-between' },
        ]}
      >
        <Text style={styles.sectionTitle}>
          {conversation ? 'Messages' : heading}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            select(undefined);
            refresh();
          }}
        >
          <Text style={styles.link}>Refresh</Text>
        </Pressable>
      </View>
      {error ? (
        <Text accessibilityRole="alert" style={styles.errorText}>
          {error}
        </Text>
      ) : !items ? (
        <ActivityIndicator color={colors.primary} />
      ) : (
        <>
          {items.length > 0 && (
            <TextInput
              placeholder="Search loaded items"
              placeholderTextColor={colors.textMuted}
              style={[styles.input, { minHeight: 46 }]}
              value={query}
              onChangeText={setQuery}
            />
          )}
          {!filtered?.length && (
            <Text style={styles.meta}>
              {items.length ? 'No matches' : 'Nothing here yet'}
            </Text>
          )}
          {!conversation && tool !== 'messages' && (
            <ActionButton
              label="Start with Agent"
              onPress={() => setDraft(`${prompt} `)}
            />
          )}
          {filtered?.map((item) => {
            const expanded = selected?.id === item.id;
            return (
              <View style={styles.card} key={item.id}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded }}
                  onPress={() => select(expanded ? undefined : item)}
                >
                  <Text style={styles.title}>{item.title}</Text>
                  {!!item.summary && (
                    <Text style={styles.meta}>{item.summary}</Text>
                  )}
                  {!!item.detail && (
                    <Text
                      selectable={expanded}
                      numberOfLines={expanded || conversation ? undefined : 3}
                      style={styles.body}
                    >
                      {item.detail}
                    </Text>
                  )}
                </Pressable>
                {expanded && (
                  <ActionButton
                    label="Draft with Agent"
                    variant="secondary"
                    onPress={() =>
                      setDraft(
                        [prompt, item.title, item.detail]
                          .join(' ')
                          .trim()
                          .slice(0, 30000),
                      )
                    }
                  />
                )}
              </View>
            );
          })}
        </>
      )}
    </ScrollView>
  );
}
function isCollection(tool: string): tool is Collection {
  return Object.hasOwn(collections, tool);
}
export default function Tool() {
  const { tool } = useLocalSearchParams<{ tool: string }>();
  const { user } = useMobileAuth();
  const entry = tools.find(([, , path]) => path === `/tools/${tool}`);
  if (!entry) return <Redirect href="/settings" />;
  return (
    <>
      <Stack.Screen options={{ title: entry[0] }} />
      {isCollection(tool) ? (
        <Items key={user?.id + tool} tool={tool} />
      ) : (
        <Directory key={tool} tool={tool} />
      )}
    </>
  );
}
