import type {
  IPublicContentPreview,
  IPublicContentPreviewItem,
} from '@genfeedai/contracts/interfaces';

export interface InviteRouteProps {
  params: Promise<{ handle: string; token: string }>;
}

export interface InviteViewProps {
  preview: IPublicContentPreview;
  token: string;
}

export interface InvitePostCardProps {
  avatarUrl?: string;
  brandName: string;
  handle: string;
  item: IPublicContentPreviewItem;
}
