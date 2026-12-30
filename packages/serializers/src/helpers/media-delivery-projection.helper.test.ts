import type { MediaResourceProjection } from '@genfeedai/contracts/interfaces';
import { testId } from '@genfeedai/helpers/testing/test-id.helper';
import {
  assetResponseIds,
  ingredientResponseIds,
  inspectMediaResponse,
  projectMediaResponse,
  projectSocialAvatarUrls,
} from '@serializers/helpers/media-delivery-projection.helper';
import { ClipperProjectSerializer } from '@serializers/server/content/clipper-project.serializer';
import { ClipperResultSerializer } from '@serializers/server/content/clipper-result.serializer';
import {
  PostListSerializer,
  PostSerializer,
} from '@serializers/server/content/post.serializer';
import { IngredientSerializer } from '@serializers/server/ingredients/ingredient.serializer';
import { CredentialSerializer } from '@serializers/server/organizations/credential.serializer';
import { describe, expect, it } from 'vitest';

const id = testId('ingredient', 1);
const metadataId = testId('metadata', 1);
const assetId = testId('asset', 1);
const preview: MediaResourceProjection = {
  ingredientId: id,
  metadataId,
  grant: {
    id,
    purpose: 'preview',
    state: 'READY',
    expiresAt: null,
    url: 'https://cdn.example/protected-preview.png',
  },
};

describe('media delivery response projection', () => {
  it('uses real ingredient serialization, removes original alternatives and keeps the cached input intact', () => {
    const response = IngredientSerializer.serialize({
      id,
      category: 'IMAGE',
      cdnUrl: 'https://cdn.example/original.png',
      s3Key: 'ingredients/images/original.png',
      generationHarness: {
        providerUrl: 'https://provider.example/original.png',
        isEnhancementFailed: true,
      },
      metadata: {
        id: metadataId,
        label: 'Photo',
        result: 'https://provider.example/original.png',
      },
    });
    const snapshot = JSON.stringify(response);
    expect(ingredientResponseIds(response)).toEqual([id]);
    const projected = JSON.stringify(
      projectMediaResponse(response, [preview], false),
    );
    expect(projected).toContain('protected-preview');
    expect(projected).toContain('"isEnhancementFailed":true');
    expect(projected).toContain('"generationHarness":null');
    expect(projected).not.toContain('original.png');
    expect(JSON.stringify(response)).toBe(snapshot);
  });

  it('projects a grant onto a 3D model so the GLB is never served from its unsigned URL', () => {
    const response = IngredientSerializer.serialize({
      id,
      category: 'MODEL_3D',
      cdnUrl: 'https://cdn.example/original.glb',
      s3Key: 'ingredients/models3d/original.glb',
      metadata: { id: metadataId, label: 'Chair' },
    });
    expect(ingredientResponseIds(response)).toEqual([id]);
    const projected = JSON.stringify(
      projectMediaResponse(response, [preview], false),
    );
    expect(projected).toContain('protected-preview');
    expect(projected).not.toContain('original.glb');
    expect(projected).not.toContain('ingredients/models3d/');
  });

  it('projects a grant onto the minimal ingredient rows of a serialized post list', () => {
    // The shape `PopulatePatterns.ingredientsMinimal` loads for the list.
    const response = PostListSerializer.serialize([
      {
        id: testId('post', 1),
        ingredients: [
          { id, category: 'VIDEO', status: 'GENERATED', s3Key: 'videos/key' },
        ],
      },
    ]);
    expect(ingredientResponseIds(response)).toEqual([id]);
    const projected = JSON.stringify(
      projectMediaResponse(response, [preview], true),
    );
    expect(projected).toContain('protected-preview');
    expect(projected).not.toContain('videos/key');
  });

  it('projects a grant onto every ingredient included with a serialized post', () => {
    const secondId = testId('ingredient', 2);
    const response = PostSerializer.serialize({
      id: testId('post', 1),
      ingredients: [secondId, id].map((ingredientId) => ({
        id: ingredientId,
        category: 'IMAGE',
        cdnUrl: `https://cdn.example/${ingredientId}-original.png`,
        s3Key: `ingredients/images/${ingredientId}`,
        metadata: { id: testId('metadata', 9), label: 'Photo' },
      })),
    });
    expect(ingredientResponseIds(response).sort()).toEqual(
      [id, secondId].sort(),
    );
    const projected = JSON.stringify(
      projectMediaResponse(response, [preview], false),
    );
    // Every ingredient carries a delivery grant: READY for the authorized
    // one, an explicit UNSUPPORTED for the other. None keeps an original URL,
    // so the client never falls back to the unsigned route.
    expect(projected.match(/"mediaDelivery"/g)).toHaveLength(2);
    expect(projected).toContain('protected-preview');
    expect(projected).toContain('UNSUPPORTED');
    expect(projected).not.toContain('original.png');
    expect(projected).not.toContain('ingredients/images/');
  });

  it('covers nested persona ingredient url fields and omits foreign/deleted projections', () => {
    const response = {
      data: { type: 'persona', id: testId('persona', 1), attributes: {} },
      included: [
        {
          type: 'ingredient',
          id,
          attributes: {
            url: 'https://cdn.example/original.png',
            thumbnailUrl: 'https://cdn.example/original.png',
          },
        },
      ],
    };
    const projected = JSON.stringify(projectMediaResponse(response, [], false));
    expect(projected).not.toContain('original.png');
    expect(projected).toContain('UNSUPPORTED');
  });

  it('covers raw agent media envelopes and raw bootstrap/import asset contracts', () => {
    const response = {
      agent: { ingredientId: id, url: 'https://cdn.example/original.png' },
      brands: [
        {
          id: testId('brand', 1),
          slug: 'test',
          logo: {
            id: assetId,
            category: 'LOGO',
            cdnUrl: 'https://cdn.example/logo-original.png',
          },
        },
      ],
      imported: { assetId, url: 'https://cdn.example/logo-original.png' },
    };
    expect(ingredientResponseIds(response)).toEqual([id]);
    expect(assetResponseIds(response)).toEqual([assetId]);
    expect(
      JSON.stringify(projectMediaResponse(response, [preview], false)),
    ).not.toContain('original.png');
    const paid = JSON.stringify(
      projectMediaResponse(response, [preview], true, [
        { assetId, url: 'https://cdn.example/authorized-logo.png' },
      ]),
    );
    expect(paid).toContain('authorized-logo');
    expect(paid).not.toContain('logo-original');
  });

  it('keeps the brand logo for plans without clean access but withholds references', () => {
    const response = {
      brands: [
        {
          id: testId('brand', 1),
          slug: 'test',
          logo: {
            id: assetId,
            category: 'LOGO',
            cdnUrl: 'https://cdn.example/logo-original.png',
          },
          references: [{ id: 'ref-1', cdnUrl: 'https://cdn.example/ref.png' }],
        },
      ],
    };
    const [brand] = (
      projectMediaResponse(response, [], false, [
        { assetId, url: 'https://cdn.example/authorized-logo.png' },
      ]) as { brands: Record<string, unknown>[] }
    ).brands;
    expect(brand.logo).toMatchObject({
      cdnUrl: 'https://cdn.example/authorized-logo.png',
    });
    expect(brand.logoUrl).toBe('https://cdn.example/authorized-logo.png');
    expect(brand.references).toBeNull();
  });

  it('signs a brand logo and banner serialized as included JSON:API resources', () => {
    const bannerId = testId('asset', 2);
    const response = {
      data: {
        id: testId('brand', 1),
        attributes: { slug: 'test' },
        type: 'brand',
      },
      included: [
        {
          id: assetId,
          attributes: {
            category: 'LOGO',
            cdnUrl: 'https://cdn.example/logos/unsigned',
          },
          type: 'logo',
        },
        {
          id: bannerId,
          attributes: {
            category: 'BANNER',
            cdnUrl: 'https://cdn.example/banners/unsigned',
          },
          type: 'banner',
        },
      ],
    };
    expect(assetResponseIds(response)).toEqual([assetId, bannerId]);

    const projected = projectMediaResponse(response, [], true, [
      { assetId, url: 'https://cdn.example/logos/unsigned?Signature=a' },
    ]) as {
      included: { attributes: Record<string, unknown> }[];
    };

    expect(projected.included[0].attributes.cdnUrl).toBe(
      'https://cdn.example/logos/unsigned?Signature=a',
    );
    // An asset the caller cannot see is withheld instead of left unsigned.
    expect(projected.included[1].attributes.cdnUrl).toBeNull();
  });

  it('does not rewrite arbitrary strings or the authorized upload PUT capability', () => {
    const response = {
      prompt: 'https://provider.example/a?b#c%2F',
      uploadUrl: 'https://s3.example/put?signature=1',
    };
    expect(projectMediaResponse(response, [], false)).toEqual(response);
  });
});

it('projects rows that reference an ingredient (editor clips, analytics top content)', () => {
  const rows = {
    clips: [
      {
        id: 'clip-1',
        ingredientId: id,
        ingredientUrl: 'https://cdn.example/ingredients/videos/x',
      },
    ],
    top: [
      {
        id: 'row-1',
        ingredientId: id,
        ingredientUrl: 'https://cdn.example/ingredients/videos/x',
        isVideo: true,
        thumbnailUrl: 'https://cdn.example/ingredients/thumbnails/x',
      },
      {
        id: 'row-2',
        ingredientId: id,
        ingredientUrl: 'https://cdn.example/ingredients/images/x',
        isVideo: false,
        thumbnailUrl: 'https://cdn.example/ingredients/images/x',
      },
    ],
  };
  expect(ingredientResponseIds(rows)).toEqual([id]);
  const projected = projectMediaResponse(rows, [preview], true) as typeof rows;
  expect(projected.clips[0].ingredientUrl).toBe(preview.grant.url);
  expect(projected.top[0].ingredientUrl).toBe(preview.grant.url);
  expect(projected.top[0].thumbnailUrl).toBeNull();
  expect(projected.top[1].thumbnailUrl).toBe(preview.grant.url);
  expect(JSON.stringify(projected)).not.toContain('/ingredients/');
  const unauthorized = projectMediaResponse(rows, [], true) as typeof rows;
  expect(unauthorized.clips[0].ingredientUrl).toBeNull();
});

it('projects typed agent tool data and preview-card media arrays by canonical ingredient identity', () => {
  const response = {
    data: { id, status: 'GENERATED', url: 'https://provider.test/original' },
    nextActions: [
      {
        type: 'content_preview_card',
        assetKind: 'image',
        assetId: id,
        images: ['https://provider.test/original'],
      },
    ],
  };
  expect(ingredientResponseIds(response)).toEqual([id]);
  expect(
    JSON.stringify(projectMediaResponse(response, [preview], false)),
  ).not.toContain('provider.test');
});

it('preserves binary streams and non-plain values without walking their internals', () => {
  class BinaryResponse {
    self: BinaryResponse = this;
  }
  const stream = new BinaryResponse();
  const date = new Date('2026-10-03T00:00:00Z');
  const buffer = Buffer.from('media');
  expect(ingredientResponseIds(stream)).toEqual([]);
  expect(projectMediaResponse(stream, [], false)).toBe(stream);
  const projected = projectMediaResponse({ date, buffer }, [], false) as {
    date: Date;
    buffer: Buffer;
  };
  expect(projected.date).toBe(date);
  expect(projected.buffer).toBe(buffer);
});

describe('social avatar projection', () => {
  const avatar = 'https://cdn.example/ingredients/social-avatars/cred-1';
  const sign = (url: string) => `${url}?Signature=abc`;

  it('re-signs the avatar of a serialized credential without mutating the input', () => {
    const response = CredentialSerializer.serialize({
      id: 'cred-1',
      platform: 'INSTAGRAM',
      externalAvatar: avatar,
    });
    const serialized = JSON.stringify(response);
    const projected = projectSocialAvatarUrls(response, sign);
    expect(JSON.stringify(projected)).toContain(`${avatar}?Signature=abc`);
    expect(JSON.stringify(response)).toBe(serialized);
  });

  it('signs avatars nested in lists and relations, and only on the avatar prefix', () => {
    const other = 'https://cdn.example/ingredients/images/img-1';
    const provider = 'https://pbs.twimg.com/profile_images/1/a.jpg';
    expect(
      projectSocialAvatarUrls(
        { accounts: [{ externalAvatar: avatar }], other, provider },
        sign,
      ),
    ).toEqual({
      accounts: [{ externalAvatar: `${avatar}?Signature=abc` }],
      other,
      provider,
    });
  });

  it('withholds an avatar that cannot be signed instead of returning the unsigned link', () => {
    expect(
      projectSocialAvatarUrls({ externalAvatar: avatar }, () => {
        throw new Error('no key');
      }),
    ).toEqual({ externalAvatar: null });
  });

  it('returns the same reference when nothing needs signing', () => {
    const response = { data: [{ id: 'a', externalAvatar: null }] };
    expect(projectSocialAvatarUrls(response, sign)).toBe(response);
  });
});

describe('single-pass media inspection and copy-on-write projection', () => {
  it('inspects ingredients, assets, and social avatars in one pass and flags plain responses as clean', () => {
    const plain = {
      items: [
        { id: '1', name: 'Plain item', tags: ['a', 'b'] },
        { id: '2', name: 'Another item' },
      ],
      meta: { total: 2 },
    };
    expect(inspectMediaResponse(plain, true)).toEqual({
      assetIds: [],
      clipperFrames: [],
      clipperIngredientIds: [],
      hasMediaNodes: false,
      hasSocialAvatars: false,
      ingredientIds: [],
    });

    const mixed = {
      avatar: 'https://cdn.example/ingredients/social-avatars/cred-1',
      item: {
        category: 'IMAGE',
        cdnUrl: 'https://cdn.example/original.png',
        id,
      },
      logo: {
        category: 'LOGO',
        cdnUrl: 'https://cdn.example/logo.png',
        id: assetId,
      },
    };
    expect(inspectMediaResponse(mixed, true)).toEqual({
      assetIds: [assetId],
      clipperFrames: [],
      clipperIngredientIds: [],
      hasMediaNodes: true,
      hasSocialAvatars: true,
      ingredientIds: [id],
    });
  });

  it('returns the exact same object reference when no node needs projection', () => {
    const unchanged = {
      data: [{ id: 'row-1', label: 'No media here' }],
      meta: { count: 1 },
    };
    expect(projectMediaResponse(unchanged, [], true)).toBe(unchanged);
  });

  it('uses copy-on-write so unchanged sibling subtrees retain their original references', () => {
    const untouchedSibling = { id: 'note-1', nested: { text: 'untouched' } };
    const response = {
      media: {
        category: 'IMAGE',
        cdnUrl: 'https://cdn.example/original.png',
        id,
      },
      sibling: untouchedSibling,
    };
    const projected = projectMediaResponse(response, [preview], true) as {
      media: { cdnUrl: string | null };
      sibling: typeof untouchedSibling;
    };

    expect(projected).not.toBe(response);
    expect(projected.media.cdnUrl).toBe(preview.grant.url);
    expect(projected.sibling).toBe(untouchedSibling);
    expect(response.media.cdnUrl).toBe('https://cdn.example/original.png');
  });

  it('projects signed thumbnailUrl on organization views, strips thumbnailKey, and withholds thumbnails anonymously', () => {
    const withThumbnail: MediaResourceProjection = {
      ...preview,
      grant: {
        ...preview.grant,
        thumbnailUrl: 'https://cdn.example/protected-thumb.webp?sig=1',
      },
    };
    const response = IngredientSerializer.serialize({
      id,
      category: 'IMAGE',
      cdnUrl: 'https://cdn.example/original.png',
      s3Key: 'ingredients/images/original.png',
      thumbnailKey: 'ingredients/images/original-thumb.webp',
      thumbnailUrl: 'https://cdn.example/unsigned-thumb.webp',
    });

    const orgProjected = projectMediaResponse(
      response,
      [withThumbnail],
      true,
    ) as {
      data: {
        attributes: {
          cdnUrl: string | null;
          mediaDelivery: { thumbnailUrl?: string | null; url: string | null };
          thumbnailUrl: string | null;
        };
      };
    };
    expect(orgProjected.data.attributes.cdnUrl).toBe(preview.grant.url);
    expect(orgProjected.data.attributes.thumbnailUrl).toBe(
      'https://cdn.example/protected-thumb.webp?sig=1',
    );
    expect(orgProjected.data.attributes.mediaDelivery.thumbnailUrl).toBe(
      'https://cdn.example/protected-thumb.webp?sig=1',
    );
    expect(JSON.stringify(orgProjected)).not.toContain('unsigned-thumb.webp');
    expect(JSON.stringify(orgProjected)).not.toContain('original-thumb.webp');

    const anonProjected = projectMediaResponse(
      response,
      [withThumbnail],
      false,
    ) as {
      data: { attributes: { thumbnailUrl: string | null } };
    };
    expect(anonProjected.data.attributes.thumbnailUrl).toBeNull();
  });
});

describe('Clipper media projection', () => {
  const signedUrl = 'https://cdn.example/protected-preview.png';
  const sourceUrl = 'https://cdn.example/ingredients/videos/source';
  const cutUrl = 'https://cdn.example/ingredients/videos/cut';
  const captionedUrl = 'https://cdn.example/ingredients/videos/captioned';
  const project = () =>
    ClipperProjectSerializer.serialize({
      id: testId('clipper-project', 1),
      name: 'Recap',
      source: {
        artifact: {
          contentType: 'video/mp4',
          mediaUrl: sourceUrl,
          storageKey: 'ingredients/videos/source',
        },
        ingredientId: id,
        kind: 'upload',
      },
    });
  const clip = (fields: Record<string, unknown> = {}) =>
    ClipperResultSerializer.serialize({
      captionedVideoUrl: null,
      id: testId('clipper-result', 1),
      ingredientId: id,
      projectId: testId('clipper-project', 1),
      videoS3Key: 'ingredients/videos/cut',
      videoUrl: cutUrl,
      ...fields,
    });
  const deliver = (
    response: unknown,
    projections: MediaResourceProjection[] = [preview],
  ) => projectMediaResponse(response, projections, true);

  it('plays a project source through the grant of its Library record', () => {
    const response = project();
    const snapshot = JSON.stringify(response);

    expect(inspectMediaResponse(response, true)).toMatchObject({
      hasMediaNodes: true,
      ingredientIds: [id],
    });
    expect(deliver(response)).toMatchObject({
      data: {
        attributes: {
          source: {
            artifact: { contentType: 'video/mp4', mediaUrl: signedUrl },
            ingredientId: id,
          },
        },
      },
    });
    expect(JSON.stringify(response)).toBe(snapshot);
  });

  it('plays a finished clip through the grant of its Library record', () => {
    const response = clip();

    expect(inspectMediaResponse(response, true).ingredientIds).toEqual([id]);
    expect(deliver(response)).toMatchObject({
      data: { attributes: { videoUrl: signedUrl } },
    });
  });

  it('signs the captioned cut, which is the one saved in the Library', () => {
    expect(deliver(clip({ captionedVideoUrl: captionedUrl }))).toMatchObject({
      data: {
        attributes: { captionedVideoUrl: signedUrl, videoUrl: cutUrl },
      },
    });
  });

  it('never signs a clip without an authorized Library record', () => {
    const unlinked = clip({ ingredientId: null });

    expect(inspectMediaResponse(unlinked, true).ingredientIds).toEqual([]);
    expect(deliver(unlinked)).toBe(unlinked);
    const foreign = clip({ ingredientId: testId('ingredient', 9) });
    expect(deliver(foreign)).toBe(foreign);
  });

  it('does not look up Clipper records for public responses', () => {
    for (const response of [project(), clip()]) {
      expect(inspectMediaResponse(response, false).ingredientIds).toEqual([]);
      expect(projectMediaResponse(response, [preview], false)).toBe(response);
    }
  });

  it('says when the stored file of a source or a clip has expired', () => {
    const storageExpiredAt = '2026-12-27T00:00:00.000Z';
    const expired: MediaResourceProjection = {
      ...preview,
      grant: { ...preview.grant, state: 'FAILED', url: null },
      storageExpiredAt,
    };

    expect(deliver(project(), [expired])).toMatchObject({
      data: { attributes: { source: { storageExpiredAt } } },
    });
    expect(deliver(clip(), [expired])).toMatchObject({
      data: { attributes: { storageExpiredAt, videoUrl: cutUrl } },
    });
  });

  it('says when the Library record of a source or a clip was deleted', () => {
    const deliverDeleted = (response: unknown, ids: string[]) =>
      projectMediaResponse(response, [preview], true, [], ids);

    expect(inspectMediaResponse(clip(), true).clipperIngredientIds).toEqual([
      id,
    ]);
    expect(deliverDeleted(project(), [id])).toMatchObject({
      data: { attributes: { source: { isDeletedFromLibrary: true } } },
    });
    expect(deliverDeleted(clip(), [id])).toMatchObject({
      data: { attributes: { isDeletedFromLibrary: true, videoUrl: cutUrl } },
    });
    expect(
      JSON.stringify(deliverDeleted(clip(), [testId('ingredient', 9)])),
    ).not.toContain('isDeletedFromLibrary');
  });

  describe('still pictures of a source', () => {
    const projectId = testId('clipper-project', 1);
    const storedUrl = 'https://cdn.example/stored-frame.jpg';
    const frame = { frameId: 'frame-0-1000', projectId };
    const signedFrame = { ...frame, url: 'https://cdn.example/signed-frame' };
    const withFrames = (candidates: unknown[]) =>
      ClipperProjectSerializer.serialize({
        id: projectId,
        name: 'Recap',
        referenceFrames: { candidates, status: 'ready' },
      });
    const available = {
      id: frame.frameId,
      status: 'available',
      url: storedUrl,
    };
    const deliverFrames = (response: unknown, isOrganizationView = true) =>
      projectMediaResponse(
        response,
        [],
        isOrganizationView,
        [],
        [],
        [signedFrame],
      );

    const expectNoPictureLink = (delivered: unknown) => {
      const text = JSON.stringify(delivered);
      expect(text).not.toContain(signedFrame.url);
      expect(text).not.toContain(storedUrl);
    };

    it('shows a signed link for each available picture and leaves the others alone', () => {
      const pending = { id: 'frame-1-2000', status: 'pending', url: null };
      const response = withFrames([available, pending, 'not a picture']);
      const snapshot = JSON.stringify(response);

      expect(inspectMediaResponse(response, true)).toMatchObject({
        clipperFrames: [frame],
        hasMediaNodes: true,
      });
      expect(deliverFrames(response)).toMatchObject({
        data: {
          attributes: {
            name: 'Recap',
            referenceFrames: {
              candidates: [
                { ...available, url: signedFrame.url },
                pending,
                'not a picture',
              ],
              status: 'ready',
            },
          },
        },
      });
      expect(JSON.stringify(response)).toBe(snapshot);
    });

    it('signs the pictures of a project that is not wrapped in a resource', () => {
      expect(
        deliverFrames({
          id: projectId,
          referenceFrames: { candidates: [available] },
        }),
      ).toMatchObject({
        id: projectId,
        referenceFrames: {
          candidates: [{ ...available, url: signedFrame.url }],
        },
      });
    });

    it('never asks for a picture whose id could name another file', () => {
      const response = withFrames([{ ...available, id: '../../other/file' }]);

      expect(inspectMediaResponse(response, true).clipperFrames).toEqual([]);
      expectNoPictureLink(deliverFrames(response));
    });

    it('does not sign the pictures of another project or of a public response', () => {
      const other = ClipperProjectSerializer.serialize({
        id: testId('clipper-project', 2),
        referenceFrames: { candidates: [available] },
      });
      expectNoPictureLink(deliverFrames(other));

      const response = withFrames([available]);
      expect(inspectMediaResponse(response, false).clipperFrames).toEqual([]);
      expectNoPictureLink(deliverFrames(response, false));
    });
  });
});
