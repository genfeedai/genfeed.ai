import type {
  IEditorClip,
  IEditorExportCompositionSnapshot,
  IEditorTextOverlay,
} from '@genfeedai/contracts/interfaces';
import {
  buildEditorRenderStyle,
  buildEditorTextOverlayStyle,
  editorStillScale,
  editorTextOverlaySegments,
} from '@genfeedai/utils/media/editor-render-style.util';
import type { CSSProperties, ReactNode } from 'react';
import {
  AbsoluteFill,
  Audio,
  Img,
  OffthreadVideo,
  Sequence,
  useCurrentFrame,
} from 'remotion';

export interface EditorCompositionProps extends Record<string, unknown> {
  snapshot: IEditorExportCompositionSnapshot;
}

function VisualLayer({
  children,
  clip,
}: {
  children: ReactNode;
  clip: IEditorClip;
}) {
  const frame = useCurrentFrame();
  const style: CSSProperties = {
    ...buildEditorRenderStyle(frame, clip),
  };

  return <AbsoluteFill style={style}>{children}</AbsoluteFill>;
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

export function EditorComposition({ snapshot }: EditorCompositionProps) {
  const activeTracks = snapshot.tracks.filter((track) => !track.isMuted);

  return (
    <AbsoluteFill
      style={{ backgroundColor: snapshot.settings.backgroundColor }}
    >
      {activeTracks
        .filter((track) => track.type === 'video')
        .flatMap((track) =>
          track.clips.map((clip) => (
            <Sequence
              key={clip.id}
              durationInFrames={clip.durationFrames}
              from={clip.startFrame}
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
          )),
        )}

      {activeTracks
        .filter((track) => track.type === 'text')
        .flatMap((track) =>
          track.clips.map((clip) => {
            const overlay = clip.textOverlay;
            if (!overlay) {
              return null;
            }

            return (
              <Sequence
                key={clip.id}
                durationInFrames={clip.durationFrames}
                from={clip.startFrame}
              >
                <VisualLayer clip={clip}>
                  <TextLayer overlay={overlay} />
                </VisualLayer>
              </Sequence>
            );
          }),
        )}

      {activeTracks
        .filter((track) => track.type === 'audio')
        .flatMap((track) =>
          track.clips.map((clip) => (
            <Sequence
              key={clip.id}
              durationInFrames={clip.durationFrames}
              from={clip.startFrame}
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
