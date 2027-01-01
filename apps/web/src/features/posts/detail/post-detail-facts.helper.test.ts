import {
  CredentialPlatform,
  PostCategory,
  PostStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildPostDetailFacts } from '@/features/posts/detail/post-detail-facts.helper';

vi.mock('@helpers/formatting/timezone/timezone.helper', () => ({
  getBrowserTimezone: () => 'America/New_York',
}));

function buildPost(overrides: Partial<IPost> = {}): IPost {
  return {
    createdAt: '2026-01-01T00:00:00.000Z',
    id: 'post-1',
    isDeleted: false,
    status: 'draft',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  } as unknown as IPost;
}

describe('buildPostDetailFacts', () => {
  // A schedule shows its time only within the current year.
  beforeEach(() => {
    vi.useFakeTimers({
      now: new Date('2026-10-01T12:00:00.000Z'),
      toFake: ['Date'],
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('omits facts the post has no value for', () => {
    const facts = buildPostDetailFacts(buildPost(), false);

    const byId = new Map(facts.map((fact) => [fact.id, fact.value]));
    expect(byId.get('platform')).toBeUndefined();
    expect(byId.get('category')).toBeUndefined();
    expect(byId.get('seoScore')).toBeUndefined();
    expect(byId.get('views')).toBeUndefined();
  });

  it('shows a paused target even when its summary status is scheduled', () => {
    const facts = buildPostDetailFacts(
      buildPost({
        status: PostStatus.SCHEDULED,
        targetExecutionState: TargetExecutionState.PAUSED,
      }),
      false,
    );
    expect(facts.find((fact) => fact.id === 'status')?.value).toBe('Paused');
  });

  it('reads the Inbox delivery label in place of the stored status', () => {
    const facts = buildPostDetailFacts(
      buildPost({ status: PostStatus.PUBLIC }),
      true,
      'Delivered',
    );

    const byId = new Map(facts.map((fact) => [fact.id, fact.value]));
    expect(byId.get('status')).toBe('Delivered');
  });

  it('gives a provider draft its schedule, not a publish date or views', () => {
    const facts = buildPostDetailFacts(
      buildPost({
        scheduledDate: '2026-05-01T12:00:00.000Z',
        status: PostStatus.PUBLIC,
        totalViews: 0,
      }),
      true,
      'Draft on Dev.to',
    );

    const byId = new Map(facts.map((fact) => [fact.id, fact]));
    expect(byId.get('status')?.value).toBe('Draft on Dev.to');
    expect(byId.get('when')?.label).toBe('Scheduled');
    expect(byId.get('when')?.value).toBeDefined();
    expect(byId.get('views')?.value).toBeUndefined();
  });

  it('includes the known platform, status and category', () => {
    const facts = buildPostDetailFacts(
      buildPost({
        category: PostCategory.POST,
        platform: CredentialPlatform.TWITTER,
        status: PostStatus.SCHEDULED,
      }),
      false,
    );

    const byId = new Map(facts.map((fact) => [fact.id, fact.value]));
    expect(byId.get('platform')).toBe('(X) Twitter');
    expect(byId.get('status')).toBe('Scheduled');
    expect(byId.get('category')).toBe(PostCategory.POST);
  });

  it('reads the scheduled date before publish and the publication date after', () => {
    const scheduled = buildPostDetailFacts(
      buildPost({ scheduledDate: '2026-05-01T12:00:00.000Z' }),
      false,
    );
    expect(scheduled.find((fact) => fact.id === 'when')?.value).toBeDefined();
    expect(scheduled.find((fact) => fact.id === 'when')?.label).toBe(
      'Scheduled',
    );

    const published = buildPostDetailFacts(
      buildPost({ publicationDate: '2026-05-02T12:00:00.000Z' }),
      true,
    );
    expect(published.find((fact) => fact.id === 'when')?.value).toBeDefined();
    expect(published.find((fact) => fact.id === 'when')?.label).toBe(
      'Published',
    );
  });

  it('only reports views once the post is published', () => {
    const draft = buildPostDetailFacts(buildPost({ totalViews: 42 }), false);
    expect(draft.find((fact) => fact.id === 'views')?.value).toBeUndefined();

    const published = buildPostDetailFacts(buildPost({ totalViews: 42 }), true);
    expect(published.find((fact) => fact.id === 'views')?.value).toBe(42);
  });

  it('treats a zero SEO score as a known fact', () => {
    const facts = buildPostDetailFacts(buildPost({ seoScore: 0 }), false);
    expect(facts.find((fact) => fact.id === 'seoScore')?.value).toBe(0);
  });

  it('formats a saved schedule in the post timezone', () => {
    const facts = buildPostDetailFacts(
      buildPost({
        scheduledDate: '2026-10-15T21:00:00.000Z',
        timezone: 'Europe/Malta',
      }),
      false,
    );

    const when = facts.find((fact) => fact.id === 'when')?.value;
    expect(when).toContain('11:00');
    expect(when).toContain('PM');
    expect(when).toContain('15');
  });

  it('formats the schedule time in the browser timezone, matching the schedule editor', () => {
    // Noon UTC on Jan 1 is 7am in America/New_York (UTC-5 in January) — a
    // UTC-only formatter would show a different hour than the editor, which
    // renders in the viewer's own timezone via the same `getBrowserTimezone`.
    const facts = buildPostDetailFacts(
      buildPost({ scheduledDate: '2026-01-01T12:00:00.000Z' }),
      false,
    );

    const when = facts.find((fact) => fact.id === 'when')?.value;
    expect(when).toContain('7:00');
    expect(when).not.toContain('12:00');
  });
});
