import { DateTimePicker } from '@expo/ui/community/datetime-picker';
import { Image } from 'expo-image';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Linking,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ActionButton } from '@/components/ActionButton';
import { createWorkflowScreenStyles } from '@/components/workflow-screen.styles';
import { WEB_LINKS } from '@/constants/web-links';
import { useMobileAuth } from '@/contexts/auth-context';
import { useStudio } from '@/contexts/studio-context';
import { useAsyncList } from '@/hooks/use-async-data';
import { type LibraryItem, useIngredients } from '@/hooks/use-ingredients';
import { useRefreshOnFocus } from '@/hooks/use-refresh-on-focus';
import { fetchUpcoming } from '@/hooks/use-schedule';
import { useThemedStyles } from '@/hooks/use-themed-styles';
import { fetchAccounts, schedulePost } from '@/services/api/social';
import { libraryMediaUrl, libraryTitle } from '@/utils/library-item';

function MediaRow({
  category,
  choose,
}: {
  category: 'image' | 'video';
  choose: (item: LibraryItem) => void;
}) {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { ingredients, isLoading, error } = useIngredients({
    category,
    limit: 20,
  });
  if (isLoading || error || !ingredients.length)
    return (
      <Text style={styles.meta}>
        {error?.message ?? (isLoading ? 'Loading…' : `No recent ${category}s`)}
      </Text>
    );
  return (
    <ScrollView horizontal contentContainerStyle={styles.actions}>
      {ingredients.map((item) => {
        const uri = libraryMediaUrl(item);
        return (
          <Pressable
            key={item.id}
            style={{ width: 96 }}
            onPress={() => choose(item)}
          >
            {uri && (
              <Image
                source={{ uri }}
                style={{ width: 96, height: 96, borderRadius: 14 }}
              />
            )}
            <Text numberOfLines={2} style={styles.meta}>
              {libraryTitle(item, category)}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function initialDate(day?: string) {
  const soon = new Date(Date.now() + 5 * 60000);
  soon.setSeconds(0, 0);
  const selected = new Date(Number(day));
  selected.setHours(10, 0, 0, 0);
  return selected > soon ? selected : soon;
}

export default function Compose() {
  const { day } = useLocalSearchParams<{ day?: string }>();
  const router = useRouter();
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { getToken } = useMobileAuth();
  const { data, isLoading, refresh, error } = useAsyncList(
    fetchAccounts,
    'social accounts',
  );
  useRefreshOnFocus(refresh);
  // Accounts are connected on the web, so check again when the user is back.
  useFocusEffect(
    useCallback(() => {
      const listener = AppState.addEventListener('change', (state) => {
        if (state === 'active') void refresh();
      });
      return () => listener.remove();
    }, [refresh]),
  );
  const [id, select] = useState('');
  const { caption, setCaption: edit, getSession } = useStudio();
  const [date, setDate] = useState(() => initialDate(day));
  const [media, attach] = useState<LibraryItem>();
  const [picker, show] = useState(false);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const ready = data.filter((a) => a.ready);
  const account = ready.find((a) => a.id === id);
  function handleReview() {
    if (!account || !caption.trim() || lock.current) return;
    const target = account;
    const session = getSession();
    if (date <= new Date()) {
      setFailure('Choose a future time.');
      return;
    }
    Alert.alert(
      'Schedule post?',
      [
        target.label,
        date.toLocaleString(),
        caption.trim(),
        media ? libraryTitle(media, 'Attachment') : '',
      ].join('\n'),
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Schedule',
          onPress: async () => {
            if (lock.current) return;
            lock.current = true;
            setBusy(true);
            setFailure('');
            try {
              const token = await getToken();
              if (!token) throw new Error('Sign in again.');
              if (session.aborted) return;
              await schedulePost(token, target, caption, date, media?.id);
              edit('');
              if (session.aborted) return;
              void fetchUpcoming(token, undefined, session).catch(() => {});
              router.dismissTo('/schedule');
            } catch (e) {
              setFailure(
                e instanceof Error ? e.message : 'Could not schedule post.',
              );
              lock.current = false;
              setBusy(false);
            }
          },
        },
      ],
    );
  }
  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      style={styles.container}
      contentContainerStyle={styles.contentContainer}
    >
      <Text style={styles.sectionTitle}>Publish to</Text>
      {isLoading ? (
        <Text style={styles.meta}>Loading accounts…</Text>
      ) : (
        ready.length === 0 &&
        (error ? (
          <Text style={styles.errorText}>{error.message}</Text>
        ) : (
          <View>
            <Text style={styles.meta}>
              {data.length === 0
                ? 'No social account is connected to this brand. Connect one on the web, then come back.'
                : 'Your social accounts need attention before they can publish. Fix them on the web, then come back.'}
            </Text>
            <Pressable
              accessibilityRole="link"
              onPress={() => void Linking.openURL(WEB_LINKS.socialAccounts)}
            >
              <Text style={styles.link}>Open social accounts on the web</Text>
            </Pressable>
          </View>
        ))
      )}
      {ready.map((a) => (
        <Pressable
          accessibilityRole="radio"
          accessibilityState={{ checked: a.id === id }}
          key={a.id}
          onPress={() => select(a.id)}
          style={styles.card}
        >
          <Text style={styles.title}>
            {a.id === id ? '✓  ' : ''}
            {a.label}
          </Text>
        </Pressable>
      ))}
      <TextInput
        multiline
        value={caption}
        onChangeText={edit}
        style={styles.input}
        placeholder="Write a caption…"
        accessibilityLabel="Caption"
      />
      {media ? (
        <Pressable onPress={() => attach(undefined)}>
          <Text style={styles.link}>
            {libraryTitle(media, 'Attachment')}, remove attachment
          </Text>
        </Pressable>
      ) : (
        <Pressable onPress={() => show(!picker)}>
          <Text style={styles.link}>
            {picker ? 'Close library' : '＋ Add from Library'}
          </Text>
        </Pressable>
      )}
      {picker && !media && (
        <View style={styles.section}>
          {(['image', 'video'] as const).map((category) => (
            <MediaRow
              key={category}
              category={category}
              choose={(item) => {
                attach(item);
                show(false);
              }}
            />
          ))}
        </View>
      )}
      <Text style={styles.sectionTitle}>Publish time (local)</Text>
      <View style={styles.actions}>
        {(['date', 'time'] as const).map((mode) => (
          <DateTimePicker
            key={mode}
            mode={mode}
            value={date}
            onValueChange={(_, value) => setDate(value)}
          />
        ))}
      </View>
      {!!failure && (
        <Text accessibilityRole="alert" style={styles.errorText}>
          {failure}
        </Text>
      )}
      <ActionButton
        label="Review post"
        onPress={handleReview}
        isDisabled={!account || !caption.trim()}
        isLoading={busy}
      />
    </ScrollView>
  );
}
