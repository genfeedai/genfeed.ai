import type { ReactNode } from 'react';

type PromptBarNoticeTone = 'error' | 'warning' | 'info';

export interface PromptBarNoticeProps {
  children: ReactNode;
  'data-testid'?: string;
  /**
   * `error` is announced as an alert; `warning` (something the person may
   * want to act on, such as a draft that did not save) and `info` as a
   * status. @default 'error'
   */
  tone?: PromptBarNoticeTone;
}
