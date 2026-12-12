import type { PromptBarNoticeProps } from '@genfeedai/props/prompt-bars/prompt-bar-notice.props';
import { InlineMessage } from '@ui/primitives/inline-message';
import type { ReactElement } from 'react';

/**
 * A line of text inside a prompt bar's banner slot: an error or a status. The
 * one place the bar's notice padding and colours live, so every app's bar
 * reads the same when something goes wrong.
 */
export default function PromptBarNotice({
  children,
  tone = 'error',
}: PromptBarNoticeProps): ReactElement {
  return (
    <InlineMessage className="p-3" tone={tone === 'error' ? 'error' : 'muted'}>
      {children}
    </InlineMessage>
  );
}
