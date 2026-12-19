import { ActivitySerializer } from '@serializers/server/common/activity.serializer';
import { describe, expect, it } from 'vitest';

describe('activity ingredient relationship', () => {
  it('includes the generated asset and metadata so clients can inspect it', () => {
    const result = ActivitySerializer.serialize({
      id: 'activity-1',
      key: 'image-generated',
      ingredient: {
        id: 'asset-1',
        category: 'IMAGE',
        status: 'GENERATED',
        metadata: { id: 'metadata-1', label: 'Created image' },
      },
    });
    expect(result).toMatchObject({
      data: {
        relationships: {
          ingredient: { data: { type: 'ingredient', id: 'asset-1' } },
        },
      },
      included: expect.arrayContaining([
        expect.objectContaining({
          type: 'ingredient',
          id: 'asset-1',
          attributes: expect.objectContaining({ status: 'GENERATED' }),
          relationships: {
            metadata: { data: { type: 'metadata', id: 'metadata-1' } },
          },
        }),
        expect.objectContaining({
          type: 'metadata',
          id: 'metadata-1',
          attributes: expect.objectContaining({ label: 'Created image' }),
        }),
      ]),
    });
  });
});

describe('activity organization label', () => {
  it('serializes the organization name for admin tables', () => {
    const result = ActivitySerializer.serialize({
      id: 'activity-2',
      key: 'post.lifecycle.transition',
      organizationLabel: 'Acme Studio',
    });

    expect(result).toMatchObject({
      data: { attributes: { organizationLabel: 'Acme Studio' } },
    });
  });
});

describe('activity charge output', () => {
  it('serializes whether the charged asset can be shown', () => {
    const result = ActivitySerializer.serialize({
      id: 'activity-3',
      key: 'credits-remove',
      chargeOutputState: 'deleted',
    });

    expect(result).toMatchObject({
      data: { attributes: { chargeOutputState: 'deleted' } },
    });
  });
});

describe('activity folded charges', () => {
  it('serializes the charge activities a generation row stands for', () => {
    const result = ActivitySerializer.serialize({
      foldedActivityIds: ['activity-5'],
      id: 'activity-4',
      key: 'video-completed',
    });

    expect(result).toMatchObject({
      data: { attributes: { foldedActivityIds: ['activity-5'] } },
    });
  });
});
