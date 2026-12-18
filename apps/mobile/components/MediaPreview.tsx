import type { NativeThemeColors } from '@genfeedai/ui/semantic/mobile';
import { Image } from 'expo-image';
import { useFocusEffect } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback } from 'react';
import { Linking, Pressable, StyleSheet, Text } from 'react-native';
import { borderRadius } from '@/constants';
import { useThemedStyles } from '@/hooks/use-themed-styles';

type MediaKind = 'audio' | 'image' | 'video';

interface MediaPreviewProps {
  kind?: MediaKind;
  url: string | null;
}

const IMAGE_EXTENSION = /\.(avif|gif|heic|jpe?g|png|webp)$/i;
const QUERY_OR_HASH = /[?#]/;
const VIDEO_EXTENSION = /\.(m4v|mov|mp4|webm)$/i;

function kindFromUrl(url: string): MediaKind | null {
  const path = url.split(QUERY_OR_HASH)[0] ?? '';
  if (IMAGE_EXTENSION.test(path)) {
    return 'image';
  }

  return VIDEO_EXTENSION.test(path) ? 'video' : null;
}

function VideoPreview({ url }: { url: string }) {
  const player = useVideoPlayer(url);
  const styles = useThemedStyles(createStyles);
  useFocusEffect(useCallback(() => () => player.pause(), [player]));
  return (
    <VideoView
      style={styles.image}
      player={player}
      nativeControls
      contentFit="contain"
    />
  );
}

export function MediaPreview({ kind, url }: MediaPreviewProps) {
  const styles = useThemedStyles(createStyles);

  if (!url?.startsWith('https://')) {
    return kind ? (
      <Text style={styles.missing}>The {kind} can’t be shown here.</Text>
    ) : null;
  }

  const mediaKind = kind ?? kindFromUrl(url);
  if (
    mediaKind === 'video' &&
    !IMAGE_EXTENSION.test(url.split(QUERY_OR_HASH)[0])
  )
    return <VideoPreview url={url} />;
  if (mediaKind === 'image' || mediaKind === 'video') {
    return (
      <Image
        accessibilityLabel="Attached image"
        contentFit="contain"
        source={{ uri: url }}
        style={styles.image}
      />
    );
  }

  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => void Linking.openURL(url)}
      style={styles.link}
    >
      <Text style={styles.linkLabel}>Open {mediaKind ?? 'media'}</Text>
    </Pressable>
  );
}

const createStyles = (colors: NativeThemeColors) =>
  StyleSheet.create({
    image: {
      aspectRatio: 1,
      backgroundColor: colors.bgSecondary,
      borderRadius: borderRadius.xl,
      width: '100%',
    },
    link: {
      justifyContent: 'center',
      minHeight: 44,
    },
    linkLabel: {
      color: colors.primary,
      fontSize: 14,
      fontWeight: '600',
    },
    missing: {
      color: colors.textMuted,
      fontSize: 13,
    },
  });
