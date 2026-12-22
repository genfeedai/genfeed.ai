import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import type { ActivityDocument } from '@api/collections/activities/schemas/activity.schema';
import { withoutHiddenYoutubeActivities } from '@api/collections/activities/utils/hidden-youtube-activities.util';
import { ActivityEntityModel } from '@genfeedai/contracts';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it } from 'vitest';

const ENTITIES = [
  { id: 'post-youtube', platform: 'youtube' },
  {
    credential: { platform: 'YOUTUBE' },
    id: 'post-by-channel',
    platform: null,
  },
  { id: 'post-instagram', platform: 'instagram' },
  { id: 'channel-youtube', platform: 'YOUTUBE' },
  { id: 'breakout-youtube', platform: 'youtube' },
];

const findMany = async ({ where }: { where: { id: { in: string[] } } }) =>
  ENTITIES.filter(({ id }) => where.id.in.includes(id));

const prisma = asPrismaService({
  breakoutResponse: { findMany },
  credential: { findMany },
  post: { findMany },
});

const ACTIVITIES = [
  { entityId: 'post-youtube', entityModel: ActivityEntityModel.POST, id: 'a' },
  {
    entityId: 'post-by-channel',
    entityModel: ActivityEntityModel.POST,
    id: 'b',
  },
  {
    entityId: 'post-instagram',
    entityModel: ActivityEntityModel.POST,
    id: 'c',
  },
  { entityId: 'channel-youtube', entityModel: 'credential', id: 'd' },
  { entityId: 'breakout-youtube', entityModel: 'BreakoutResponse', id: 'e' },
  { id: 'f', value: 'Published to youtube' },
  { id: 'g', value: 'Published to instagram' },
].map((activity) => ({
  ...activity,
  organizationId: 'org-1',
})) as unknown as ActivityDocument[];

const listIds = async () =>
  (await withoutHiddenYoutubeActivities(prisma, ACTIVITIES)).map(
    ({ id }) => id,
  );

describe('withoutHiddenYoutubeActivities', () => {
  it.each(OUTSIDE_CALLERS)(
    'leaves out what is about YouTube for %s',
    async (_name, caller) => {
      expect(await runWithActionOrigin(caller, listIds)).toEqual(['c', 'g']);
    },
  );

  it.each(IN_APP_CALLERS)('keeps every row for %s', async (_name, caller) => {
    expect(await runWithActionOrigin(caller, listIds)).toHaveLength(
      ACTIVITIES.length,
    );
  });
});
