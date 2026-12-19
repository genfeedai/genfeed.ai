import NotFoundState from '@ui/feedback/NotFoundState';
import { useTranslations } from 'next-intl';
import type { EditorNotFoundProps } from '@/features/studio/props/editor-not-found.props';

export default function EditorNotFound({ onBack }: EditorNotFoundProps) {
  const translate = useTranslations('pages.studioEditorPanels.notFound');

  return (
    <NotFoundState
      backLinkLabel="Go Back"
      className="h-full min-h-64 flex-none"
      onBack={onBack}
      title={translate('projectNotFound')}
    />
  );
}
