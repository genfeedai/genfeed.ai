import { randomUUID } from 'expo-crypto';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { type ComponentRef, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PromptComposer } from '@/components/PromptComposer';
import { ThreadList } from '@/components/ThreadList';
import { useMobileAuth } from '@/contexts/auth-context';
import { useGuest } from '@/contexts/guest-context';
import { useMobileTheme } from '@/contexts/theme-context';
import { useAIConsent } from '@/hooks/use-ai-consent';
import { useAsyncItem } from '@/hooks/use-async-data';
import { apiRequest } from '@/services/api/base-http.service';
import { loadRequestScope } from '@/services/api/request-scope';
import {
  fetchThreadMessages,
  type ThreadMessage,
} from '@/services/api/threads';

interface Turn {
  threadId: string;
  message: { content: string };
  runOutcome?: { error: string };
}

function Conversation({
  onOpen,
  threadId,
  title,
  withConsent,
}: {
  onOpen: (thread: string, title: string) => void;
  threadId: string | null;
  title: string;
  withConsent: ReturnType<typeof useAIConsent>;
}) {
  const { colors: c } = useMobileTheme();

  const { agentDraft, setAgentDraft } = useGuest();
  const { getToken } = useMobileAuth();
  const history = useAsyncItem(fetchThreadMessages, threadId, 'messages');
  const [sent, setSent] = useState<ThreadMessage[]>([]);
  const [draft, setDraft] = useState(threadId ? '' : agentDraft);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const thread = useRef(threadId);
  const list = useRef<ComponentRef<typeof ScrollView>>(null);

  const messages = [...(history.data ?? []), ...sent];
  // Without a thread this is the Agent's home: past threads and the prompt.
  const isHome = threadId === null && messages.length === 0;
  // A thread is only continued once its earlier messages are on screen.
  const isBlocked = pending || (threadId !== null && history.data === null);

  async function send() {
    const content = draft.trim();
    if (!content || isBlocked) return;
    setPending(true);
    setError('');
    setDraft('');
    setAgentDraft('');
    const id = randomUUID();
    setSent((prev) => [...prev, { id, text: content, mine: true }]);
    try {
      const token = await getToken();
      if (!token) throw new Error('Sign in again to continue.');
      const body = { content, clientRequestId: id };
      // An existing thread keeps its own brand, so only a new one names it.
      const turn = thread.current
        ? await apiRequest<Turn>(
            token,
            `agent/threads/${encodeURIComponent(thread.current)}/turns`,
            { method: 'POST', body },
          )
        : await apiRequest<Turn>(token, 'agent/threads/turns', {
            method: 'POST',
            body: {
              ...body,
              brandId: (await loadRequestScope(token)).brandId,
            },
          });
      thread.current = turn.threadId;
      if (turn.runOutcome?.error || !turn.message?.content)
        throw new Error(turn.runOutcome?.error || 'No reply received.');
      setSent((prev) => [
        ...prev,
        { id: `${id}-reply`, text: turn.message.content, mine: false },
      ]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send message.');
      setDraft(content);
      setSent((prev) => prev.filter((m) => m.id !== id));
    } finally {
      setPending(false);
    }
  }
  return (
    <KeyboardAvoidingView
      style={{ flex: 1, paddingHorizontal: 18 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={{ alignItems: 'center', flexDirection: 'row' }}>
        {isHome ? null : (
          <Pressable
            accessibilityLabel="Threads"
            accessibilityRole="button"
            disabled={pending}
            onPress={() => onOpen('', '')}
            style={{ marginLeft: -12, padding: 12 }}
          >
            <SymbolView
              name="chevron.left"
              size={22}
              tintColor={c.textPrimary}
            />
          </Pressable>
        )}
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          style={{
            color: c.textPrimary,
            flex: 1,
            fontSize: isHome ? 28 : 17,
            fontWeight: isHome ? '700' : '600',
            paddingVertical: 10,
          }}
        >
          {isHome ? 'Agent' : title || 'New thread'}
        </Text>
      </View>
      {isHome ? (
        <ThreadList onOpen={onOpen} onPick={setDraft} />
      ) : (
        <ScrollView
          ref={list}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => {
            if (messages.length) list.current?.scrollToEnd();
          }}
          style={{ marginHorizontal: -18 }}
          contentContainerStyle={{
            flexGrow: 1,
            gap: 16,
            paddingHorizontal: 18,
            paddingVertical: 16,
          }}
        >
          {threadId && !history.data ? (
            history.error ? (
              <View style={{ gap: 12 }}>
                <Text accessibilityRole="alert" style={{ color: c.error }}>
                  {history.error.message}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void history.refetch()}
                >
                  <Text style={{ color: c.primary, fontWeight: '600' }}>
                    Retry
                  </Text>
                </Pressable>
              </View>
            ) : (
              <Text style={{ color: c.textMuted }}>Loading messages…</Text>
            )
          ) : (
            messages.map((m) => (
              <Text
                selectable
                key={m.id}
                style={{
                  alignSelf: m.mine ? 'flex-end' : 'flex-start',
                  maxWidth: m.mine ? '88%' : '100%',
                  padding: m.mine ? 14 : 4,
                  borderRadius: 18,
                  backgroundColor: m.mine ? c.bgSecondary : c.bgPrimary,
                  color: c.textPrimary,
                  fontSize: 17,
                  lineHeight: 25,
                }}
              >
                {m.text}
              </Text>
            ))
          )}
          {pending ? (
            <Text style={{ color: c.textMuted }}>Thinking…</Text>
          ) : null}
        </ScrollView>
      )}
      {error ? (
        <Text
          accessibilityRole="alert"
          style={{ color: c.error, paddingBottom: 10 }}
        >
          {error}
        </Text>
      ) : null}
      <PromptComposer
        inputLabel="Message Agent"
        isBusy={pending}
        isSendDisabled={isBlocked}
        maxLength={32000}
        onChangeText={setDraft}
        onSend={() => withConsent(send)}
        placeholder={
          isHome
            ? 'What do you want to make?'
            : 'Reply, or ask for something else'
        }
        sendLabel="Send"
        value={draft}
      />
    </KeyboardAvoidingView>
  );
}

export default function Agent() {
  // Held here so starting or switching threads does not ask again.
  const withConsent = useAIConsent();
  const { colors } = useMobileTheme();
  const router = useRouter();
  const { fresh, thread, title } = useLocalSearchParams<{
    fresh?: string;
    thread?: string;
    title?: string;
  }>();

  return (
    <SafeAreaView
      edges={['top']}
      style={{ flex: 1, backgroundColor: colors.bgPrimary }}
    >
      <Conversation
        key={`${thread ?? ''}:${fresh ?? ''}`}
        // A new `fresh` value loads the thread again, even the same one.
        onOpen={(id, name) =>
          router.setParams({
            fresh: String(Date.now()),
            thread: id,
            title: name,
          })
        }
        threadId={thread || null}
        title={title ?? ''}
        withConsent={withConsent}
      />
    </SafeAreaView>
  );
}
