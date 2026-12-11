import { TargetExecutionState } from '@genfeedai/contracts';
import {
  placedAtOrBeforePublish,
  releasePlacement,
} from './post-group-release-placement.util';

const slot = new Date('2026-12-10T18:50:00Z');
const earlier = new Date('2026-12-10T18:15:00Z');
function target(
  scheduledDate: Date | null,
  targetExecutionState = TargetExecutionState.SCHEDULED,
  publishedAt: Date | null = null,
) {
  return { scheduledDate, targetExecutionState, publishedAt };
}

describe('placedAtOrBeforePublish', () => {
  it('places an early publication at its publish time', () => {
    expect(placedAtOrBeforePublish(slot, earlier)).toEqual(earlier);
  });
  it('preserves the schedule when publication was later or absent', () => {
    expect(placedAtOrBeforePublish(earlier, slot)).toEqual(earlier);
    expect(placedAtOrBeforePublish(slot, null)).toEqual(slot);
    expect(placedAtOrBeforePublish(null, earlier)).toBeNull();
  });
});

describe('releasePlacement', () => {
  it('follows each post schedule update, including moving earlier and unscheduling', () => {
    for (const scheduledDate of [slot, earlier, null]) {
      expect(releasePlacement([target(scheduledDate)])).toEqual(scheduledDate);
    }
  });
  it('uses the earliest active channel and ignores cancelled and skipped channels', () => {
    expect(
      releasePlacement([
        target(earlier, TargetExecutionState.CANCELLED),
        target(earlier, TargetExecutionState.SKIPPED),
        target(slot),
      ]),
    ).toEqual(slot);
    expect(releasePlacement([target(slot), target(earlier)])).toEqual(earlier);
  });
  it('preserves the actual schedule of a cancelled release', () => {
    expect(
      releasePlacement([target(slot, TargetExecutionState.CANCELLED)]),
    ).toEqual(slot);
  });
  it('uses publication time when a live post has no schedule', () => {
    expect(
      releasePlacement([target(null, TargetExecutionState.PUBLISHED, earlier)]),
    ).toEqual(earlier);
  });
  it('does not invent a time for unscheduled posts or empty releases', () => {
    expect(releasePlacement([target(null)])).toBeNull();
    expect(releasePlacement([])).toBeNull();
  });
});
