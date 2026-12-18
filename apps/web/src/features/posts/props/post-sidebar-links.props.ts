import type { IPost } from '@genfeedai/contracts/interfaces';

export interface PostSidebarLinksProps {
  isPublished: boolean;
  onSaved?: () => Promise<void> | void;
  post: IPost;
}
