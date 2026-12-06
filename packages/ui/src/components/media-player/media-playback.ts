'use client';

import {
  useEffect,
  useEffectEvent,
  useMemo,
  useSyncExternalStore,
} from 'react';
import {
  clampPlaybackTime,
  isPlaybackAbortError,
  readFiniteDuration,
  urlsMatch,
} from './playback-utils';

type SharedAudioStatus = 'idle' | 'loading' | 'paused' | 'playing' | 'error';

type SharedAudioSnapshot = {
  currentUrl: string | null;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  status: SharedAudioStatus;
};

const listeners = new Set<() => void>();

let sharedAudio: HTMLAudioElement | null = null;
let activeRequestId = 0;
let pendingSeekTime: number | null = null;
let sharedSnapshot: SharedAudioSnapshot = {
  currentUrl: null,
  currentTime: 0,
  duration: 0,
  volume: 1,
  isMuted: false,
  status: 'idle',
};

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return sharedSnapshot;
}

function emitSnapshot() {
  listeners.forEach((listener) => {
    listener();
  });
}

function setSharedSnapshot(nextSnapshot: Partial<SharedAudioSnapshot>) {
  sharedSnapshot = { ...sharedSnapshot, ...nextSnapshot };
  emitSnapshot();
}

function ensureSharedAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined') {
    return null;
  }

  if (!sharedAudio) {
    sharedAudio = new Audio();
    sharedAudio.preload = 'none';
    sharedAudio.muted = sharedSnapshot.isMuted;
    sharedAudio.volume = sharedSnapshot.volume;

    sharedAudio.addEventListener('playing', () => {
      setSharedSnapshot({
        currentUrl: sharedAudio?.src ?? null,
        status: 'playing',
      });
    });
    sharedAudio.addEventListener('pause', () => {
      if (!sharedAudio?.ended) {
        setSharedSnapshot({
          currentUrl: sharedAudio?.src ?? null,
          status: 'paused',
        });
      }
    });
    sharedAudio.addEventListener('ended', () => {
      pendingSeekTime = null;
      setSharedSnapshot({
        currentTime: 0,
        currentUrl: null,
        duration: 0,
        status: 'idle',
      });
    });
    sharedAudio.addEventListener('error', () => {
      pendingSeekTime = null;
      setSharedSnapshot({
        currentUrl: sharedAudio?.src ?? null,
        status: 'error',
      });
    });

    const updateProgress = () => {
      const duration = readFiniteDuration(sharedAudio);
      setSharedSnapshot({
        currentTime: clampPlaybackTime(sharedAudio?.currentTime ?? 0, duration),
        duration,
      });
    };

    sharedAudio.addEventListener('loadedmetadata', () => {
      const duration = readFiniteDuration(sharedAudio);
      if (sharedAudio && pendingSeekTime !== null) {
        const target = clampPlaybackTime(pendingSeekTime, duration);
        pendingSeekTime = null;
        if (Math.abs(sharedAudio.currentTime - target) > 0.05) {
          sharedAudio.currentTime = target;
        }
      }
      updateProgress();
    });
    sharedAudio.addEventListener('timeupdate', updateProgress);
    sharedAudio.addEventListener('seeked', updateProgress);
    sharedAudio.addEventListener('durationchange', updateProgress);
    sharedAudio.addEventListener('volumechange', () =>
      setSharedSnapshot({
        isMuted: sharedAudio?.muted ?? false,
        volume: sharedAudio?.volume ?? 1,
      }),
    );
  }

  return sharedAudio;
}

export interface UseMediaPlaybackParams {
  audioUrl?: string | null;
  onError?: () => void;
  stopOnUnmount?: boolean;
}

/**
 * One shared audio element for every MediaPlayer: playing a sample stops the
 * previous one. Exposed so a dense picker can lay out its own controls.
 */
export function useMediaPlayback({
  audioUrl,
  onError,
  stopOnUnmount = false,
}: UseMediaPlaybackParams) {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const handleErrorCallback = useEffectEvent(() => {
    onError?.();
  });

  // use-effect-audit: ignore pauses the shared audio element on unmount
  useEffect(
    () => () => {
      if (
        stopOnUnmount &&
        audioUrl &&
        sharedAudio &&
        urlsMatch(sharedAudio.src, audioUrl)
      ) {
        sharedAudio.pause();
      }
    },
    [audioUrl, stopOnUnmount],
  );

  const isCurrent = useMemo(
    () => urlsMatch(snapshot.currentUrl, audioUrl),
    [audioUrl, snapshot.currentUrl],
  );

  const isErrored = isCurrent && snapshot.status === 'error';
  // use-effect-audit: ignore reports a failed load to the parent
  useEffect(() => {
    if (isErrored) handleErrorCallback();
  }, [isErrored]);

  const isLoading = isCurrent && snapshot.status === 'loading';
  const isPlaying = isCurrent && snapshot.status === 'playing';

  const startOrToggle = async (startAt?: number) => {
    if (!audioUrl) {
      return;
    }

    const audio = ensureSharedAudio();

    if (!audio) {
      return;
    }

    if (isCurrent && !audio.paused && startAt === undefined) {
      activeRequestId += 1;
      pendingSeekTime = null;
      audio.pause();
      return;
    }

    const requestId = ++activeRequestId;
    const isSameSource = urlsMatch(audio.src, audioUrl);
    const nextTime =
      startAt !== undefined
        ? clampPlaybackTime(
            startAt,
            isSameSource ? readFiniteDuration(audio) : 0,
          )
        : undefined;

    pendingSeekTime = nextTime ?? null;

    setSharedSnapshot({
      currentUrl: audioUrl,
      status: 'loading',
      ...(isCurrent
        ? nextTime !== undefined
          ? { currentTime: nextTime }
          : {}
        : { currentTime: nextTime ?? 0, duration: 0 }),
    });

    if (!isSameSource) {
      audio.src = audioUrl;
    }

    if (nextTime !== undefined) {
      audio.currentTime = nextTime;
    }

    try {
      await audio.play();
    } catch (error: unknown) {
      // Ignore AbortError interruptions (pause/switch/unmount) and stale requests.
      if (requestId !== activeRequestId || isPlaybackAbortError(error)) {
        return;
      }
      pendingSeekTime = null;
      setSharedSnapshot({ currentUrl: audioUrl, status: 'error' });
    }
  };

  const toggle = () => {
    void startOrToggle();
  };

  /** Starts this clip at `time`, loading it first when another one is current. */
  const playFrom = (time: number) => {
    void startOrToggle(time);
  };

  const seek = (time: number) => {
    if (!sharedAudio || !isCurrent) {
      return;
    }
    const duration = readFiniteDuration(sharedAudio);
    const nextTime = clampPlaybackTime(time, duration);
    sharedAudio.currentTime = nextTime;
    setSharedSnapshot({ currentTime: nextTime });
  };

  const toggleMute = () => {
    const nextMuted = !(sharedAudio?.muted ?? sharedSnapshot.isMuted);
    if (sharedAudio) {
      sharedAudio.muted = nextMuted;
    }
    setSharedSnapshot({ isMuted: nextMuted });
  };

  return {
    currentTime: isCurrent ? snapshot.currentTime : 0,
    duration: isCurrent ? snapshot.duration : 0,
    isCurrent,
    isErrored,
    isLoading,
    isPlaying,
    isMuted: snapshot.isMuted,
    playFrom,
    seek,
    toggle,
    toggleMute,
    volume: snapshot.volume,
  };
}
