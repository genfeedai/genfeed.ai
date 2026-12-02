'use client';

import { EditorTrackType } from '@genfeedai/contracts';
import type { IEditorClip } from '@genfeedai/contracts/interfaces';
import {
  buildEditorRenderStyle,
  editorStillScale,
} from '@genfeedai/utils/media/editor-render-style.util';
import { Player, type PlayerRef } from '@remotion/player';
import { useTranslations } from 'next-intl';
import {
  type ComponentType,
  type ReactNode,
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  AbsoluteFill,
  Audio,
  Img,
  OffthreadVideo,
  Sequence,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import type {
  EditorCompositionProps,
  EditorPreviewPlayerProps,
  EditorPreviewProps,
  EditorPreviewRef,
} from '@/props/studio/editor-preview.props';

export type { EditorPreviewRef } from '@/props/studio/editor-preview.props';

const EditorPreviewPlayer = Player as unknown as ComponentType<
  EditorPreviewPlayerProps & { ref?: Ref<PlayerRef> }
>;

function RemotionPlayer({
  component,
  inputProps,
  ref,
  ...props
}: EditorPreviewPlayerProps) {
  return (
    <EditorPreviewPlayer
      ref={ref}
      {...props}
      component={component}
      inputProps={inputProps}
    />
  );
}

function VisualLayer({
  children,
  clip,
}: {
  children: ReactNode;
  clip: IEditorClip;
}) {
  const frame = useCurrentFrame();

  return (
    <AbsoluteFill style={buildEditorRenderStyle(frame, clip)}>
      {children}
    </AbsoluteFill>
  );
}

/** A still on a video track: a slow push-in so it never reads as frozen. */
function StillLayer({ clip }: { clip: IEditorClip }) {
  const frame = useCurrentFrame();

  return (
    <Img
      src={clip.ingredientUrl}
      style={{
        height: '100%',
        objectFit: 'cover',
        transform: `scale(${editorStillScale(frame, clip.durationFrames)})`,
        width: '100%',
      }}
    />
  );
}

function EditorComposition({
  backgroundColor,
  tracks,
}: EditorCompositionProps) {
  const translateText = useTranslations('pages.studioEditorPanels.preview');

  useVideoConfig();

  const videoTracks = tracks.filter(
    (track) => track.type === EditorTrackType.VIDEO && !track.isMuted,
  );
  const textTracks = tracks.filter(
    (track) => track.type === EditorTrackType.TEXT && !track.isMuted,
  );
  const audioTracks = tracks.filter(
    (track) => track.type === EditorTrackType.AUDIO && !track.isMuted,
  );

  if (tracks.length === 0) {
    return (
      <AbsoluteFill
        style={{
          alignItems: 'center',
          backgroundColor: '#0a0a0f',
          display: 'flex',
          justifyContent: 'center',
        }}
      >
        <div style={{ color: '#666', fontSize: 18, textAlign: 'center' }}>
          <div>{translateText('addAVideoTrackTo')}</div>
          <div style={{ fontSize: 14, marginTop: 8 }}>
            {translateText('audioAndTextLayersCan')}
          </div>
        </div>
      </AbsoluteFill>
    );
  }

  return (
    <AbsoluteFill style={{ backgroundColor }}>
      {videoTracks.map((track) =>
        track.clips.map((clip) => {
          return (
            <Sequence
              key={clip.id}
              from={clip.startFrame}
              durationInFrames={clip.durationFrames}
            >
              <VisualLayer clip={clip}>
                {clip.mediaType === 'image' ? (
                  <StillLayer clip={clip} />
                ) : (
                  <OffthreadVideo
                    src={clip.ingredientUrl}
                    style={{
                      height: '100%',
                      objectFit: 'contain',
                      width: '100%',
                    }}
                    trimAfter={clip.sourceEndFrame}
                    trimBefore={clip.sourceStartFrame}
                    volume={(track.volume / 100) * ((clip.volume ?? 100) / 100)}
                  />
                )}
              </VisualLayer>
            </Sequence>
          );
        }),
      )}

      {textTracks.map((track) =>
        track.clips.map((clip) => {
          if (!clip.textOverlay) {
            return null;
          }
          return (
            <Sequence
              key={clip.id}
              from={clip.startFrame}
              durationInFrames={clip.durationFrames}
            >
              <VisualLayer clip={clip}>
                <div
                  style={{
                    backgroundColor: clip.textOverlay.backgroundColor,
                    color: clip.textOverlay.color,
                    fontFamily: clip.textOverlay.fontFamily ?? 'Arial',
                    fontSize: clip.textOverlay.fontSize,
                    fontWeight: clip.textOverlay.fontWeight ?? 700,
                    left: `${clip.textOverlay.position.x}%`,
                    padding: clip.textOverlay.padding ?? 8,
                    position: 'absolute',
                    textShadow: '2px 2px 4px rgba(0,0,0,0.5)',
                    top: `${clip.textOverlay.position.y}%`,
                    transform: 'translate(-50%, -50%)',
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {clip.textOverlay.text}
                </div>
              </VisualLayer>
            </Sequence>
          );
        }),
      )}

      {/* Render audio tracks */}
      {audioTracks.map((track) =>
        track.clips.map((clip) => (
          <Sequence
            key={clip.id}
            from={clip.startFrame}
            durationInFrames={clip.durationFrames}
          >
            <Audio
              src={clip.ingredientUrl}
              trimAfter={clip.sourceEndFrame}
              trimBefore={clip.sourceStartFrame}
              volume={(track.volume / 100) * ((clip.volume ?? 100) / 100)}
            />
          </Sequence>
        )),
      )}
    </AbsoluteFill>
  );
}

function EditorPreview({
  backgroundColor = '#0a0a0f',
  tracks,
  width,
  height,
  fps,
  totalFrames,
  onFrameChange,
  onPlayingChange,
  ref,
}: EditorPreviewProps & { ref?: Ref<EditorPreviewRef> }) {
  const playerRef = useRef<PlayerRef>(null);
  const [_isPlaying, setIsPlaying] = useState(false);
  const onFrameChangeRef = useRef(onFrameChange);
  onFrameChangeRef.current = onFrameChange;
  const onPlayingChangeRef = useRef(onPlayingChange);
  onPlayingChangeRef.current = onPlayingChange;

  useImperativeHandle(ref, () => ({
    getCurrentFrame: () => playerRef.current?.getCurrentFrame() ?? 0,
    pause: () => playerRef.current?.pause(),
    play: () => playerRef.current?.play(),
    seekToFrame: (frame: number) => playerRef.current?.seekTo(frame),
    toggle: () => playerRef.current?.toggle(),
  }));

  const handleFrameUpdateRef = useRef(() => {
    const frame = playerRef.current?.getCurrentFrame() ?? 0;
    onFrameChangeRef.current?.(frame);
  });

  const handlePlayRef = useRef(() => {
    setIsPlaying(true);
    onPlayingChangeRef.current?.(true);
  });

  const handlePauseRef = useRef(() => {
    setIsPlaying(false);
    onPlayingChangeRef.current?.(false);
  });

  // use-effect-audit: ignore subscribes to browser events
  useEffect(() => {
    const player = playerRef.current;
    if (!player) {
      return;
    }

    const onFrameUpdate = () => handleFrameUpdateRef.current();
    const onPlay = () => handlePlayRef.current();
    const onPause = () => handlePauseRef.current();

    player.addEventListener('frameupdate', onFrameUpdate);
    player.addEventListener('play', onPlay);
    player.addEventListener('pause', onPause);

    return () => {
      player.removeEventListener('frameupdate', onFrameUpdate);
      player.removeEventListener('play', onPlay);
      player.removeEventListener('pause', onPause);
    };
  }, []);

  // Calculate aspect ratio for container
  const aspectRatio = width / height;

  return (
    <div
      className={
        'relative w-full bg-black overflow-hidden' /* design-system-allow-content-color -- video letterbox */
      }
    >
      <div
        className="relative mx-auto"
        style={{
          aspectRatio: aspectRatio.toString(),
          maxWidth: '100%',
        }}
      >
        <RemotionPlayer
          ref={playerRef}
          component={EditorComposition}
          inputProps={{ backgroundColor, tracks }}
          compositionWidth={width}
          compositionHeight={height}
          durationInFrames={Math.max(1, totalFrames)}
          fps={fps}
          style={{
            height: '100%',
            width: '100%',
          }}
          controls={false}
          loop={false}
          clickToPlay={false}
        />
      </div>
    </div>
  );
}

export default EditorPreview;
