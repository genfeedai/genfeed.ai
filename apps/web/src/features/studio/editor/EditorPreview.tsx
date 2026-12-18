'use client';

import { EditorTrackType } from '@genfeedai/contracts';
import type {
  IEditorClip,
  IEditorTextOverlay,
} from '@genfeedai/contracts/interfaces';
import {
  buildEditorRenderStyle,
  buildEditorTextOverlayStyle,
  editorStillScale,
  editorTextOverlaySegments,
} from '@genfeedai/utils/media/editor-render-style.util';
import { Player, type PlayerRef, Thumbnail } from '@remotion/player';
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
  EditorStillProps,
  EditorStillThumbnailProps,
} from '@/props/studio/editor-preview.props';

export type { EditorPreviewRef } from '@/props/studio/editor-preview.props';

const EditorPreviewPlayer = Player as unknown as ComponentType<
  EditorPreviewPlayerProps & { ref?: Ref<PlayerRef> }
>;

const EditorStillThumbnail =
  Thumbnail as unknown as ComponentType<EditorStillThumbnailProps>;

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
        objectFit: clip.stillMotion ?? 'cover',
        transform: `scale(${editorStillScale(frame, clip.durationFrames)}) translateY(${clip.stillMotion ? (-2 * frame) / clip.durationFrames : 0}%)`,
        width: '100%',
      }}
    />
  );
}

/** Text on a text track, lighting each word as it is spoken. */
function TextLayer({ overlay }: { overlay: IEditorTextOverlay }) {
  const frame = useCurrentFrame();

  return (
    <div style={buildEditorTextOverlayStyle(overlay)}>
      {editorTextOverlaySegments(overlay, frame).map((segment) =>
        segment.color ? (
          <span key="spoken" style={{ color: segment.color }}>
            {segment.text}
          </span>
        ) : (
          segment.text
        ),
      )}
    </div>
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
                      objectFit: clip.placement ? 'cover' : 'contain',
                      objectPosition:
                        clip.placement === 'bottom' ? 'center 25%' : 'center',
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
                <TextLayer overlay={clip.textOverlay} />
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

/** One frame of a timeline, drawn by the same composition as the preview. */
export function EditorStill({
  backgroundColor = '#0a0a0f',
  fps,
  frame,
  height,
  totalFrames,
  tracks,
  width,
}: EditorStillProps) {
  return (
    <EditorStillThumbnail
      component={EditorComposition}
      compositionHeight={height}
      compositionWidth={width}
      durationInFrames={Math.max(1, totalFrames)}
      fps={fps}
      frameToDisplay={frame}
      inputProps={{ backgroundColor, tracks }}
      style={{ aspectRatio: `${width} / ${height}`, width: '100%' }}
    />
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
