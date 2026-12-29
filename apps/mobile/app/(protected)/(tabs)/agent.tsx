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
import {
  AGENT_SUGGESTIONS,
  PromptSuggestions,
} from '@/components/PromptSuggestions';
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
  threadId,
  withConsent,
}: {
  threadId: string | null;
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
        ) : messages.length === 0 ? (
          threadId ? null : (
            <PromptSuggestions
              onPick={setDraft}
              suggestions={AGENT_SUGGESTIONS}
            />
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
        {pending ? <Text style={{ color: c.textMuted }}>Thinking…</Text> : null}
      </ScrollView>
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
          threadId || sent.length
            ? 'Reply, or ask for something else'
            : 'Describe it'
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
      <View
        style={{
          alignItems: 'center',
          flexDirection: 'row',
          gap: 8,
          paddingHorizontal: 10,
        }}
      >
        <Pressable
          accessibilityLabel="Threads"
          accessibilityRole="button"
          onPress={() => router.push('/threads')}
          style={{ padding: 12 }}
        >
          <SymbolView
            name="line.3.horizontal"
            size={22}
            tintColor={colors.textPrimary}
          />
        </Pressable>
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          style={{
            color: colors.textPrimary,
            flex: 1,
            fontSize: 17,
            fontWeight: '600',
            textAlign: 'center',
          }}
        >
          {(thread && title) || 'Agent'}
        </Text>
        <Pressable
          accessibilityLabel="New thread"
          accessibilityRole="button"
          onPress={() =>
            router.setParams({
              fresh: String(Date.now()),
              thread: '',
              title: '',
            })
          }
          style={{ padding: 12 }}
        >
          <SymbolView
            name="square.and.pencil"
            size={22}
            tintColor={colors.textPrimary}
          />
        </Pressable>
      </View>
      <Conversation
        key={`${thread ?? ''}:${fresh ?? ''}`}
        threadId={thread || null}
        withConsent={withConsent}
      />
    </SafeAreaView>
  );
}
