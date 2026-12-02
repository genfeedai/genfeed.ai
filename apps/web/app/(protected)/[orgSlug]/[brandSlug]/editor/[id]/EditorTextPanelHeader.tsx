import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { useTranslations } from 'next-intl';
import type { EditorTextPanelHeaderProps } from '@/features/studio/props/editor-text-panel-header.props';

function EditorTextPanelHeader({
  isExpanded,
  onToggleExpanded,
  onAddText,
  isReadOnly = false,
}: EditorTextPanelHeaderProps) {
  const translate = useTranslations('pages.studioEditorPanels.textPanel');

  return (
    <div className="flex items-center justify-between px-3 py-2 border-b border-border">
      <Button
        withWrapper={false}
        variant={ButtonVariant.UNSTYLED}
        size={ButtonSize.SM}
        className="flex items-center gap-1 text-sm font-medium"
        onClick={onToggleExpanded}
      >
        <span
          className={`transition-transform ${isExpanded ? 'rotate-90' : ''}`}
        >
          ▸
        </span>

        {translate('textOverlays')}
      </Button>
      <Button
        withWrapper={false}
        variant={ButtonVariant.GHOST}
        size={ButtonSize.XS}
        onClick={onAddText}
        isDisabled={isReadOnly}
        tooltip={translate('addTextLayer')}
      >
        {translate('addText')}
      </Button>
    </div>
  );
}

export default EditorTextPanelHeader;
