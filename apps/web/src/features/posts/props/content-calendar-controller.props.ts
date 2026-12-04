import type {
  IArticle,
  ICalendarSlot,
  ICredential,
  IPostingCadence,
  IReleaseGroup,
} from '@genfeedai/contracts/interfaces';
import type { Newsletter } from '@models/content/newsletter.model';
import type { GlobalModalsContextValue } from '@props/modals/global-modals.props';
import type { ArticlesService } from '@services/content/articles.service';
import type { NewslettersService } from '@services/content/newsletters.service';
import type { PostingCadencesService } from '@services/content/posting-cadences.service';
import type { PostsService } from '@services/content/posts.service';
import type { ReleaseGroupsService } from '@services/content/release-groups.service';
import type { NotificationsService } from '@services/core/notifications.service';
import type { Dispatch, SetStateAction } from 'react';
import type { CalendarViewKey } from '@/props/components/calendar.props';
import type { ReleaseCalendarFilters } from '@/props/publisher/release-calendar.props';

export interface ContentCalendarPageProps {
  campaignId?: string;
  embedded?: boolean;
}
export interface ContentCalendarDateRange {
  start: Date;
  end: Date;
}
type ContentCalendarTranslate = (
  key: string,
  values?: Record<string, string | number>,
) => string;
export interface ContentCalendarItemsOptions {
  articles: IArticle[];
  newsletters: Newsletter[];
  releases: IReleaseGroup[];
  slots: ICalendarSlot[];
  globalFilterQuery: string;
  calendarView: CalendarViewKey;
  /** Cancelled posts are hidden unless the person filters for them. */
  includeCancelled?: boolean;
  translate: ContentCalendarTranslate;
}
export interface ContentCalendarLoadOptions {
  brandId: string;
  campaignId?: string;
  dateRange: ContentCalendarDateRange | null;
  filters: ReleaseCalendarFilters;
  notificationsService: Pick<NotificationsService, 'error'>;
}
/** One cached read of the calendar: everything it draws for a window. */
/** The services the content calendar read uses, built from one token. */
export interface ContentCalendarServices {
  articles: ArticlesService;
  cadences: PostingCadencesService;
  newsletters: NewslettersService;
  releaseGroups: ReleaseGroupsService;
}

export interface ContentCalendarData {
  articles: IArticle[];
  cadences: IPostingCadence[];
  newsletters: Newsletter[];
  releases: IReleaseGroup[];
  slots: ICalendarSlot[];
}
export interface CalendarReleaseActionsOptions {
  /** Set on a campaign calendar, which lists only that campaign's releases. */
  campaignId?: string;
  /**
   * The post a link opens (`?post=<id>`). It opens once the calendar has the
   * release; a post outside the loaded week stays closed and keeps its link.
   */
  initialSelectedReleaseId?: string | null;
  releases: IReleaseGroup[];
  setReleases: Dispatch<SetStateAction<IReleaseGroup[]>>;
  getReleaseGroupsService: () => Promise<ReleaseGroupsService>;
  getPostsService: () => Promise<PostsService>;
  notificationsService: NotificationsService;
  openPostRepurposeModal: GlobalModalsContextValue['openPostRepurposeModal'];
  push: (href: string) => void;
  href: (path: string) => string;
}
export interface CalendarSlotActionsOptions {
  brandId: string;
  defaultCredentialId: string;
  dateRange: ContentCalendarDateRange | null;
  cadences: IPostingCadence[];
  setCadences: Dispatch<SetStateAction<IPostingCadence[]>>;
  setSlots: Dispatch<SetStateAction<ICalendarSlot[]>>;
  selectedSlot: ICalendarSlot | null;
  setSelectedSlot: Dispatch<SetStateAction<ICalendarSlot | null>>;
  setSelectedReleaseId: (releaseId: string | null) => void;
  getPostingCadencesService: () => Promise<PostingCadencesService>;
  notificationsService: NotificationsService;
  push: (href: string) => void;
  href: (path: string) => string;
}
export interface CalendarBulkGenerationOptions {
  getPostingCadencesService: () => Promise<
    Pick<PostingCadencesService, 'generateBulk'>
  >;
  setSlots: Dispatch<SetStateAction<ICalendarSlot[]>>;
  setSelectedSlot: Dispatch<SetStateAction<ICalendarSlot | null>>;
  notificationsService: Pick<NotificationsService, 'error' | 'success'>;
  openConfirm: GlobalModalsContextValue['openConfirm'];
  translate: ContentCalendarTranslate;
}

export interface CalendarEventPresentationOptions {
  /** The brand's connected accounts, to draw the avatars a release goes to. */
  credentials: ICredential[];
  translate: ContentCalendarTranslate;
  generateSlotByIdentity: (
    identityKey: string,
    brief?: string,
  ) => Promise<void>;
}
export interface CalendarChannelOptionsInput {
  credentials: ICredential[];
  credentialIds: string[];
}
