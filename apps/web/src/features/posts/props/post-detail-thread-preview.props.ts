import type {
  TargetPreviewProps,
  TargetPreviewReply,
} from '@/props/ui/previews.props';

export interface PostDetailThreadPreviewProps {
  /** The first post as its platform renders it. */
  preview: TargetPreviewProps;
  /** The rest of the thread, in order, as plain text. */
  replies: TargetPreviewReply[];
}
