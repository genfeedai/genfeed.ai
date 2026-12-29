import { useAgentDraftContext } from '@genfeedai/agent';
import type { ITurboRunItem } from '@genfeedai/contracts/interfaces';
import { starterThumbnail } from '@genfeedai/helpers/media/starter/starter-thumbnail.helper';
import { ClipboardCheck, Pencil, SquarePen, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { createElement, useMemo } from 'react';
import { getReviewItemTitle } from './components/review-item.helpers';
import { isReadingFormat } from './components/review-piece.helpers';
import { isReadyToReview } from './components/review-state';

const ICON_CLASS = 'size-5 text-foreground/50';

/** Tells the agent beside the page which draft the reviewer is reading. */
export function useReviewAgentContext(item: ITurboRunItem | null): void {
  const translate = useTranslations('pages.publishing.review');
  const title = item ? getReviewItemTitle(item, translate) : '';
  const text = item?.caption?.trim() || item?.prompt?.trim() || '';

  const suggestedActions = useMemo(() => {
    if (!item) return [];
    const decision = { id: item.id, title };
    return [
      ...(isReadyToReview(item)
        ? [
            {
              icon: createElement(ClipboardCheck, { className: ICON_CLASS }),
              label: translate('decision.approve'),
              prompt: translate('context.approvePrompt', decision),
              thumbnailUrl: starterThumbnail('agent', 'ready-check'),
            },
            {
              icon: createElement(SquarePen, { className: ICON_CLASS }),
              label: translate('decision.requestChanges'),
              prompt: translate('context.changesPrompt', decision),
              thumbnailUrl: starterThumbnail('agent', 'edit'),
            },
            {
              icon: createElement(X, { className: ICON_CLASS }),
              label: translate('decision.reject'),
              prompt: translate('context.rejectPrompt', decision),
              thumbnailUrl: starterThumbnail('agent', 'compare'),
            },
          ]
        : []),
      {
        icon: createElement(Pencil, { className: ICON_CLASS }),
        label: translate('context.rewrite'),
        prompt: translate('context.rewritePrompt', {
          caption: text || translate('context.emptyCaption'),
          id: item.id,
        }),
        thumbnailUrl: starterThumbnail('agent', 'write'),
      },
    ];
  }, [item, text, title, translate]);

  useAgentDraftContext({
    body: text,
    contentFormat: item?.format,
    draftType: isReadingFormat(item?.format) ? 'article' : 'post',
    isEnabled: item !== null,
    placeholder: translate('context.selectedPlaceholder'),
    suggestedActions,
    title,
  });
}
