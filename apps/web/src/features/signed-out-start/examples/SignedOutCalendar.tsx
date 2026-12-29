'use client';

import { formatPlatformLabel, PostStatus } from '@genfeedai/contracts';
import {
  PLATFORM_COLORS,
  type PlatformId,
} from '@genfeedai/contracts/constants';
import { useState } from 'react';
import ContentCalendar from '@/features/posts/components/calendar/content-calendar/ContentCalendar';
import type {
  CalendarItem,
  CalendarToolbar,
  CalendarViewKey,
} from '@/props/components/calendar.props';
import type {
  SignedOutExamplePost,
  SignedOutPostsProps,
} from '../props/signed-out-examples.props';
import SignedOutExampleEmpty from './SignedOutExampleEmpty';
import SignedOutExampleFrame from './SignedOutExampleFrame';

interface ExampleCalendarItem extends CalendarItem {
  post: SignedOutExamplePost;
}

const VIEWS: CalendarViewKey[] = ['month', 'week', 'list'];

function doNothing() {}

function getEventColor({ post }: ExampleCalendarItem): string {
  return (
    PLATFORM_COLORS[post.platforms[0] as PlatformId]?.base ??
    'var(--muted-foreground)'
  );
}

function getEventChannels({ post }: ExampleCalendarItem) {
  return post.platforms.map((id) => ({
    id,
    label: formatPlatformLabel(id) ?? id,
  }));
}

function openPost({ post }: ExampleCalendarItem) {
  window.open(post.href, '_blank', 'noopener,noreferrer');
}

/** The Calendar with the days Genfeed published on its own channels. */
export default function SignedOutCalendar({ posts }: SignedOutPostsProps) {
  const [toolbar, setToolbar] = useState<CalendarToolbar | null>(null);
  const items = posts.flatMap((post): ExampleCalendarItem[] =>
    post.publishedAt
      ? [
          {
            id: post.id,
            post,
            scheduledDate: post.publishedAt,
            status: PostStatus.PUBLIC,
            title: post.title,
          },
        ]
      : [],
  );
  // The month of the newest post, so the page never opens on an empty one.
  const latest = items
    .map((item) => String(item.scheduledDate))
    .toSorted()
    .at(-1);

  return (
    <SignedOutExampleFrame
      left={toolbar?.navigation}
      right={toolbar?.viewMenu}
      section="publishing"
    >
      {items.length > 0 ? (
        <ContentCalendar
          embedded
          getEventChannels={getEventChannels}
          getEventColor={getEventColor}
          initialDate={latest}
          initialView="month"
          items={items}
          onDatesChange={doNothing}
          onEventClick={openPost}
          onToolbarChange={setToolbar}
          timezone="UTC"
          views={VIEWS}
        />
      ) : (
        <SignedOutExampleEmpty />
      )}
    </SignedOutExampleFrame>
  );
}
