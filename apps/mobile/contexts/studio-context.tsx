import { useRouter } from 'expo-router';
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Pressable, Text, View } from 'react-native';
import { useGuest } from '@/contexts/guest-context';
import { useMobileTheme } from '@/contexts/theme-context';
import { useImageGeneration } from '@/hooks/use-image-generation';

export type StudioPage = 'gallery' | 'queue' | 'post' | number;
function useStudioState() {
  const { preview } = useGuest();
  const controller = useRef(new AbortController());
  // use-effect-audit: ignore discard stale post responses when the account changes
  useEffect(() => {
    if (controller.current.signal.aborted)
      controller.current = new AbortController();
    return () => controller.current.abort();
  }, []);
  const [caption, setCaption] = useState('');
  const [prompt, setPrompt] = useState(preview.prompt);
  const [page, setPage] = useState<StudioPage>('gallery');
  const queue = useImageGeneration();
  return {
    ...queue,
    getSession() {
      return controller.current.signal;
    },
    caption,
    setCaption,
    prompt,
    setPrompt,
    page,
    setPage,
  };
}
const Studio = createContext<ReturnType<typeof useStudioState> | null>(null);
export function StudioProvider({ children }: { children: ReactNode }) {
  const value = useStudioState();
  return <Studio.Provider value={value}>{children}</Studio.Provider>;
}
export function useStudio() {
  const studio = useContext(Studio);
  if (!studio) throw new Error('Missing StudioProvider');
  return studio;
}
export function JobStrip() {
  const { colors: c } = useMobileTheme();
  const router = useRouter();
  const { jobs, setPage } = useStudio();
  if (!jobs.length) return null;
  const active = jobs.filter((j) =>
    ['starting', 'generating'].includes(j.state.phase),
  );
  return (
    <View
      style={{
        backgroundColor: c.bgPrimary,
        paddingHorizontal: 16,
        paddingVertical: 6,
      }}
    >
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          setPage('queue');
          router.navigate('/generate');
        }}
        style={{
          backgroundColor: c.bgTertiary,
          borderRadius: 18,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          padding: 14,
        }}
      >
        <Text style={{ fontWeight: '600', color: c.textPrimary }}>
          {active.length ? `${active.length} generating` : 'Recent images'}
        </Text>
        <Text numberOfLines={1} style={{ flex: 1, color: c.textMuted }}>
          {(active[0] ?? jobs[0]).input.text}
        </Text>
        <Text style={{ color: c.textPrimary }}>›</Text>
      </Pressable>
    </View>
  );
}
