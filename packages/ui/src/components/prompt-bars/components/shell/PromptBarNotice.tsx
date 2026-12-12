import type { PromptBarNoticeProps } from '@genfeedai/props/prompt-bars/prompt-bar-notice.props';
import {
  InlineMessage,
  type InlineMessageTone,
} from '@ui/primitives/inline-message';
import type { ReactElement } from 'react';

/**
 * A line of text inside a prompt bar's banner slot: an error or a status. The
 * one place the bar's notice padding and colours live, so every app's bar
 * reads the same when something goes wrong.
 */
const TONE: Record<
  NonNullable<PromptBarNoticeProps['tone']>,
  InlineMessageTone
> = {
  error: 'error',
  info: 'muted',
  warning: 'warning',
};

export default function PromptBarNotice({
  children,
  'data-testid': testId,
  tone = 'error',
}: PromptBarNoticeProps): ReactElement {
  return (
    <InlineMessage
      className="p-3"
      data-testid={testId}
      role={tone === 'error' ? 'alert' : 'status'}
      tone={TONE[tone]}
    >
      {children}
    </InlineMessage>
  );
}
