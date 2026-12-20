import type {
  AgentPublishTimeSuggestion,
  AgentPublishValidationIssue,
  AgentWhatWorkedMedia,
} from '@genfeedai/contracts/interfaces';
import type { ConnectedAccountData } from '@genfeedai/props/ui/display/connected-account.props';

export interface PublishPostCardChannel {
  account: ConnectedAccountData;
  caption?: string;
  id: string;
  /** What blocks this channel or is worth a look, when nothing else shows it. */
  issues: AgentPublishValidationIssue[];
}

export interface PublishPostCardCaptionGroup {
  caption?: string;
  channels: PublishPostCardChannel[];
}

export interface PublishPostCardSummaryProps {
  channels: PublishPostCardChannel[];
  media?: AgentWhatWorkedMedia;
  /** Browser-local date and time, empty when the post goes out now. */
  scheduledAt: string;
  /** Set while the time is still the one Genfeed picked. */
  timeSuggestion?: AgentPublishTimeSuggestion;
  title: string;
}
