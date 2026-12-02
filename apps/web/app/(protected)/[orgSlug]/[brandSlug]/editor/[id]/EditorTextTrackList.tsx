import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { hoverRevealClassName } from '@ui/styles/hover-reveal';
import { useTranslations } from 'next-intl';
import type { EditorTextTrackListProps } from '@/features/studio/props/editor-text-track-list.props';

function EditorTextTrackList({
  textTracks,
  fps,
  selectedClipId,
  onClipSelect,
  onDeleteTrack,
  isReadOnly = false,
}: EditorTextTrackListProps) {
  const translate = useTranslations('pages.studioEditorPanels.textTracks');

  if (textTracks.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center p-6 text-muted-foreground">
        <span className="text-xs text-center">
          {translate('noTextLayersYetUse')}
        </span>
      </div>
    );
  }

  return (
    <div className="divide-y divide-border/80">
      {textTracks.map((track) =>
        track.clips.map((clip) => (
          <div key={clip.id} className="group relative">
            <Button
              withWrapper={false}
              variant={ButtonVariant.UNSTYLED}
              onClick={() => onClipSelect(track.id, clip.id)}
              className={`flex w-full flex-col items-start gap-1 px-3 py-2 text-left text-sm transition-colors hover:bg-muted/50 ${
                selectedClipId === clip.id
                  ? 'bg-primary/10 border-l-2 border-primary'
                  : ''
              }`}
            >
              <span className="truncate font-medium">
                {clip.textOverlay?.text || 'Empty Text'}
              </span>
              <span className="text-xs text-muted-foreground">
                {translate('trackDuration', {
                  name: track.name,
                  seconds: Math.round(clip.durationFrames / fps),
                })}
              </span>
            </Button>
            <Button
              withWrapper={false}
              variant={ButtonVariant.DESTRUCTIVE}
              size={ButtonSize.XS}
              onClick={() => onDeleteTrack(track.id)}
              isDisabled={isReadOnly}
              className={`absolute right-2 top-2 ${hoverRevealClassName()}`}
            >
              {translate('delete')}
            </Button>
          </div>
        )),
      )}
    </div>
  );
}

export default EditorTextTrackList;
