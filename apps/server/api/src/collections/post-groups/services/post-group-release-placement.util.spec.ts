import type {
  SchedulerPostGroup,
  SchedulerPostTarget,
} from '@api/collections/post-groups/services/post-group.types';
import {
  placedAtOrBeforePublish,
  releasePlacement,
} from '@api/collections/post-groups/services/post-group-release-placement.util';
import { ReleaseStatus, TargetExecutionState } from '@genfeedai/contracts';

const SLOT = new Date('2026-12-05T13:00:00Z');
const LIVE = new Date('2026-12-04T15:01:52Z');

function group(overrides: Partial<SchedulerPostGroup>): SchedulerPostGroup {
  return {
    publishedAt: null,
    scheduledAt: SLOT,
    ...overrides,
  } as SchedulerPostGroup;
}

function target(overrides: Partial<SchedulerPostTarget>): SchedulerPostTarget {
  return {
    publishedAt: null,
    scheduledDate: SLOT,
    targetExecutionState: TargetExecutionState.SCHEDULED,
    ...overrides,
  } as SchedulerPostTarget;
}

describe('placedAtOrBeforePublish', () => {
  it('places a post published ahead of its slot at the publish time', () => {
    expect(placedAtOrBeforePublish(SLOT, LIVE)).toEqual(LIVE);
  });

  it('keeps the slot when the post published after it', () => {
    expect(placedAtOrBeforePublish(LIVE, SLOT)).toEqual(LIVE);
  });

  it('keeps the slot while the post has not published', () => {
    expect(placedAtOrBeforePublish(SLOT, null)).toEqual(SLOT);
    expect(placedAtOrBeforePublish(null, LIVE)).toBeNull();
  });
});

describe('releasePlacement for a live release', () => {
  it('never sits in the future of its own publish time', () => {
    const published = target({
      publishedAt: LIVE,
      targetExecutionState: TargetExecutionState.PUBLISHED,
    });

    expect(
      releasePlacement(
        group({ publishedAt: LIVE }),
        [published],
        ReleaseStatus.PUBLISHED,
        new Date('2026-12-04T20:00:00Z'),
      ),
    ).toEqual(LIVE);
  });

  it('keeps a live card the operator moved away from the slot', () => {
    const moved = new Date('2026-12-08T09:00:00Z');
    const published = target({
      publishedAt: LIVE,
      targetExecutionState: TargetExecutionState.PUBLISHED,
    });

    expect(
      releasePlacement(
        group({ publishedAt: LIVE, scheduledAt: moved }),
        [published],
        ReleaseStatus.PUBLISHED,
        new Date('2026-12-04T20:00:00Z'),
      ),
    ).toEqual(moved);
  });

  it('keeps a queued release at the earliest queued target', () => {
    const later = new Date('2026-12-06T13:00:00Z');

    expect(
      releasePlacement(
        group({ scheduledAt: later }),
        [target({ scheduledDate: SLOT })],
        ReleaseStatus.SCHEDULED,
        new Date('2026-12-04T20:00:00Z'),
      ),
    ).toEqual(SLOT);
  });
});
