import { randomUUID } from 'expo-crypto';
import { SymbolView } from 'expo-symbols';
import { type ComponentRef, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useMobileAuth } from '@/contexts/auth-context';
import { useMobileTheme } from '@/contexts/theme-context';
import { apiRequest } from '@/services/api/base-http.service';
import { loadRequestScope } from '@/services/api/request-scope';

interface Turn {
  threadId: string;
  message: { content: string };
  runOutcome?: { error: string };
}
interface Message {
  id: string;
  text: string;
  mine: boolean;
}

export function AgentConversation({
  initialDraft = '',
}: {
  initialDraft?: string;
}) {
  const { colors: c } = useMobileTheme();
  const { getToken } = useMobileAuth();
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState(initialDraft);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const thread = useRef<string | null>(null);
  const list = useRef<ComponentRef<typeof ScrollView>>(null);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  async function send() {
    const content = draft.trim();
    if (!content || pending) return;
    setPending(true);
    setError('');
    setDraft('');
    const id = randomUUID();
    setMessages((prev) => [...prev, { id, text: content, mine: true }]);
    try {
      const token = await getToken();
      if (!token) throw new Error('Sign in again to continue.');
      const { brandId } = await loadRequestScope(token);
      const endpoint = thread.current
        ? `agent/threads/${encodeURIComponent(thread.current)}/turns`
        : 'agent/threads/turns';
      const turn = await apiRequest<Turn>(token, endpoint, {
        method: 'POST',
        body: { brandId, content, clientRequestId: id },
      });
      thread.current = turn.threadId;
      if (turn.runOutcome?.error || !turn.message?.content)
        throw new Error(turn.runOutcome?.error || 'No reply received.');
      setMessages((prev) => [
        ...prev,
        { id: `${id}-reply`, text: turn.message.content, mine: false },
      ]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send message.');
      setDraft(content);
      setMessages((prev) => prev.filter((m) => m.id !== id));
    } finally {
      setPending(false);
    }
  }
  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: c.bgPrimary, padding: 18 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={110}
    >
      <ScrollView
        ref={list}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => list.current?.scrollToEnd()}
        contentContainerStyle={{ flexGrow: 1, gap: 16, paddingVertical: 16 }}
      >
        {messages.length === 0 && !initialDraft ? (
          <View style={{ flex: 1, justifyContent: 'center', gap: 12 }}>
            <SymbolView name="sparkles" size={40} tintColor={c.primary} />
            <Text
              style={{
                color: c.textPrimary,
                fontSize: 30,
                fontWeight: '700',
                marginBottom: 16,
              }}
            >
              What should we create?
            </Text>
            {[
              'Plan my next week of posts',
              'Draft a launch announcement',
              'Suggest ideas for a short video',
            ].map((prompt) => (
              <Pressable
                accessibilityRole="button"
                key={prompt}
                onPress={() => {
                  setDraft(prompt);
                  input.current?.focus();
                }}
                style={{
                  padding: 18,
                  borderRadius: 18,
                  backgroundColor: c.bgSecondary,
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                }}
              >
                <Text style={{ color: c.textPrimary, fontSize: 16, flex: 1 }}>
                  {prompt}
                </Text>
                <SymbolView
                  name="arrow.up.left"
                  tintColor={c.textMuted}
                  size={16}
                />
              </Pressable>
            ))}
          </View>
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
      <View
        style={{
          marginBottom: 10,
          backgroundColor: c.bgSecondary,
          borderRadius: 26,
          borderWidth: 1,
          borderColor: c.bgBorder,
          padding: 7,
          flexDirection: 'row',
          alignItems: 'center',
        }}
      >
        <TextInput
          ref={input}
          accessibilityLabel="Message Agent"
          multiline
          maxLength={32000}
          editable={!pending}
          value={draft}
          onChangeText={setDraft}
          placeholder="Ask Genfeed…"
          placeholderTextColor={c.textMuted}
          style={{
            flex: 1,
            color: c.textPrimary,
            fontSize: 17,
            paddingHorizontal: 12,
            maxHeight: 130,
          }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send"
          disabled={pending || !draft.trim()}
          onPress={send}
          style={{
            alignItems: 'center',
            justifyContent: 'center',
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: c.primary,
            opacity: draft.trim() ? 1 : 0.45,
          }}
        >
          <SymbolView
            name="arrow.up"
            tintColor={c.primaryForeground}
            size={22}
          />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}
