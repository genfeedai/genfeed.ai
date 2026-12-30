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
import { AgentCards } from '@/components/AgentCards';
import { InlineNotice } from '@/components/InlineNotice';
import { PromptComposer } from '@/components/PromptComposer';
import { ThreadList } from '@/components/ThreadList';
import { useGuest } from '@/contexts/guest-context';
import { useMobileTheme } from '@/contexts/theme-context';
import { useWorkspace } from '@/contexts/workspace-context';
import { useAIConsent } from '@/hooks/use-ai-consent';
import { useConversation } from '@/hooks/use-conversation';
import { useRefreshOnFocus } from '@/hooks/use-refresh-on-focus';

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
  const {
    cardStates,
    error,
    isWorking,
    load,
    loadError,
    messages,
    notice,
    press,
    question,
    send: sendMessage,
    threadId: openThreadId,
  } = useConversation(threadId);
  const [draft, setDraft] = useState(threadId ? '' : agentDraft);
  const list = useRef<ComponentRef<typeof ScrollView>>(null);

  // Without a thread this is the Agent's home: past threads and the prompt.
  const isHome = threadId === null && messages?.length === 0;
  // A thread is only continued once its earlier messages are on screen.
  const isBlocked = isWorking || messages === null;

  async function send(text: string) {
    const content = text.trim();
    if (!content || isBlocked) return;
    setDraft('');
    setAgentDraft('');
    if (!(await sendMessage(content))) setDraft(content);
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, paddingHorizontal: 18 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={110}
    >
      {isHome ? null : (
        <View style={{ alignItems: 'center', flexDirection: 'row' }}>
          <Pressable
            accessibilityLabel="Threads"
            accessibilityRole="button"
            onPress={() => onOpen('', '')}
            style={{ marginLeft: -12, padding: 12 }}
          >
            <SymbolView
              name="chevron.left"
              size={22}
              tintColor={c.textPrimary}
            />
          </Pressable>
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            style={{
              color: c.textPrimary,
              flex: 1,
              fontSize: 17,
              fontWeight: '600',
            }}
          >
            {title || 'New thread'}
          </Text>
        </View>
      )}
      {isHome ? (
        <ThreadList onOpen={onOpen} onPick={setDraft} />
      ) : (
        <ScrollView
          ref={list}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => {
            if (messages?.length) list.current?.scrollToEnd();
          }}
          style={{ marginHorizontal: -18 }}
          contentContainerStyle={{
            flexGrow: 1,
            gap: 16,
            paddingHorizontal: 18,
            paddingVertical: 16,
          }}
        >
          {messages === null ? (
            loadError ? (
              <View style={{ gap: 12 }}>
                <Text accessibilityRole="alert" style={{ color: c.error }}>
                  {loadError}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void load()}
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
              <View key={m.id} style={{ gap: 10 }}>
                {m.text ? (
                  <Text
                    selectable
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
                ) : null}
                {m.cards?.length && openThreadId ? (
                  <AgentCards
                    cards={m.cards}
                    isBusy={isBlocked}
                    onPress={(action, payload) =>
                      // Only this one sends a prompt to an AI provider.
                      action === 'confirm_generate_media'
                        ? withConsent(() => press(action, payload))
                        : void press(action, payload)
                    }
                    onSay={(prompt) => withConsent(() => send(prompt))}
                    states={cardStates}
                    threadId={openThreadId}
                  />
                ) : null}
              </View>
            ))
          )}
          {isWorking ? (
            <Text
              accessibilityLiveRegion="polite"
              style={{ color: c.textMuted }}
            >
              Thinking…
            </Text>
          ) : null}
          {question ? (
            <View style={{ gap: 10 }}>
              <Text
                style={{
                  color: c.textPrimary,
                  fontSize: 17,
                  lineHeight: 25,
                  padding: 4,
                }}
              >
                {question.prompt}
              </Text>
              {question.options.map((option) => (
                <Pressable
                  key={option}
                  accessibilityRole="button"
                  onPress={() => withConsent(() => send(option))}
                  style={{
                    alignSelf: 'flex-start',
                    borderColor: c.bgBorder,
                    borderRadius: 18,
                    borderWidth: 1,
                    justifyContent: 'center',
                    minHeight: 44,
                    paddingHorizontal: 16,
                    paddingVertical: 8,
                  }}
                >
                  <Text style={{ color: c.textPrimary, fontSize: 16 }}>
                    {option}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          {notice ? <InlineNotice message={notice} /> : null}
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
        isBusy={isWorking}
        isSendDisabled={isBlocked}
        maxLength={32000}
        onChangeText={setDraft}
        onSend={() => withConsent(() => send(draft))}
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
  const { refresh, visit } = useWorkspace();
  // The computer may have opened another workspace meanwhile.
  useRefreshOnFocus(() => void refresh());
  const params = useLocalSearchParams<{
    fresh?: string;
    thread?: string;
    title?: string;
    visit?: string;
  }>();
  const { fresh } = params;
  // The computer may have changed the brand while a thread of the old was open.
  const isOtherBrand =
    params.visit !== undefined && params.visit !== String(visit);
  const thread = isOtherBrand ? '' : params.thread;
  const title = isOtherBrand ? '' : params.title;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bgPrimary }}>
      <Conversation
        key={`${thread ?? ''}:${fresh ?? ''}`}
        // A new `fresh` value loads the thread again, even the same one.
        onOpen={(id, name) =>
          router.setParams({
            fresh: String(Date.now()),
            thread: id,
            title: name,
            visit: String(visit),
          })
        }
        threadId={thread || null}
        title={title ?? ''}
        withConsent={withConsent}
      />
    </View>
  );
}
