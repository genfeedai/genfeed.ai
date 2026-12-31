import type { IPost } from '@genfeedai/contracts/interfaces';

export interface PostSidebarLinkTrackingProps {
  onSaved?: () => Promise<void> | void;
  post: IPost;
}
