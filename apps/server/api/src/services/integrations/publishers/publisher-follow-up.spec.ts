/**
 * Follow-up publishing: an X repost and quote, a LinkedIn reshare and an
 * Instagram Story promotion, each acting on the source's own provider id.
 */
vi.mock('@libs/security/destination-guard', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@libs/security/destination-guard')>();
  return { ...actual, safeFetch: vi.fn() };
});

import { InstagramPublisherService } from '@api/services/integrations/publishers/instagram-publisher.service';
import type { FollowUpPublishContext } from '@api/services/integrations/publishers/interfaces/publisher.interface';
import { LinkedInPublisherService } from '@api/services/integrations/publishers/linkedin-publisher.service';
import { TwitterPublisherService } from '@api/services/integrations/publishers/twitter-publisher.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import { PostFollowUpAction } from '@genfeedai/contracts/api-types/contracts/post-follow-up.contract';
import { X_QUOTE_REFUSED_CODE } from '@genfeedai/contracts/api-types/contracts/x-quote-post.contract';

const config = { ingredientsEndpoint: 'https://cdn.example.com' } as never;
const logger = { error: vi.fn(), log: vi.fn(), warn: vi.fn() } as never;

function context(
  overrides: Partial<FollowUpPublishContext> = {},
): FollowUpPublishContext {
  return {
    action: PostFollowUpAction.REPOST,
    brandId: 'brand-1',
    commentary: '',
    credential: {
      externalHandle: '@maker',
      id: 'cred-1',
      platform: CredentialPlatform.TWITTER,
    } as never,
    followUpId: 'follow-up-1',
    organization: { id: 'org-1' } as never,
    organizationId: 'org-1',
    settings: {},
    source: {
      externalId: '1850',
      ingredients: [],
      isVideo: false,
      postId: 'post-1',
      url: 'https://x.com/maker/status/1850',
    },
    ...overrides,
  };
}

describe('TwitterPublisherService follow-ups', () => {
  const twitterService = {
    buildTweetUrl: vi.fn(
      (id: string, handle: string) => `https://x.com/${handle}/status/${id}`,
    ),
    quoteTweet: vi.fn(),
    repostTweet: vi.fn(),
  };
  const service = new TwitterPublisherService(
    config,
    logger,
    {} as never,
    twitterService as never,
    {} as never,
    {} as never,
  );

  beforeEach(() => vi.clearAllMocks());

  it('reposts the source by its own id, with no commentary', async () => {
    twitterService.repostTweet.mockResolvedValue({
      reposted: true,
      tweetId: '1850',
    });

    const result = await service.publishFollowUp(context());

    expect(twitterService.repostTweet).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
      '1850',
      'cred-1',
    );
    expect(result).toMatchObject({
      externalId: '1850',
      success: true,
      url: 'https://x.com/maker/status/1850',
    });
  });

  it('quotes the source with the commentary and returns the new post', async () => {
    twitterService.quoteTweet.mockResolvedValue('1900');

    const result = await service.publishFollowUp(
      context({
        action: PostFollowUpAction.QUOTE,
        commentary: 'More on this',
      }),
    );

    expect(twitterService.quoteTweet).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
      'More on this',
      '1850',
      {},
      'cred-1',
    );
    expect(result).toMatchObject({
      externalId: '1900',
      success: true,
      url: 'https://x.com/@maker/status/1900',
    });
  });

  it('reports a quote X refuses with the code that makes it a manual task', async () => {
    twitterService.quoteTweet.mockRejectedValue({
      code: 403,
      data: { detail: 'Quote posts need an Enterprise plan' },
      message: 'Request failed with code 403',
    });

    const result = await service.publishFollowUp(
      context({
        action: PostFollowUpAction.QUOTE,
        commentary: 'More on this',
      }),
    );

    expect(result).toMatchObject({
      errorCode: X_QUOTE_REFUSED_CODE,
      success: false,
    });
  });

  it('does not take an action X has no version of', async () => {
    const result = await service.publishFollowUp(
      context({ action: PostFollowUpAction.RESHARE }),
    );

    expect(result).toMatchObject({
      errorCode: 'follow_up_action_unsupported',
      success: false,
    });
    expect(twitterService.repostTweet).not.toHaveBeenCalled();
  });
});

describe('LinkedInPublisherService follow-ups', () => {
  const linkedInService = { createReshare: vi.fn() };
  const service = new LinkedInPublisherService(
    config,
    logger,
    linkedInService as never,
    {} as never,
  );
  const linkedInContext = (
    overrides: Partial<FollowUpPublishContext> = {},
  ): FollowUpPublishContext =>
    context({
      action: PostFollowUpAction.RESHARE,
      commentary: '<p>Worth a read</p>',
      credential: {
        id: 'cred-2',
        platform: CredentialPlatform.LINKEDIN,
      } as never,
      source: {
        externalId: 'urn:li:share:6957408550713184256',
        ingredients: [],
        isVideo: false,
        postId: 'post-2',
      },
      ...overrides,
    });

  beforeEach(() => vi.clearAllMocks());

  it('reshares the source by its URN with the commentary as plain text', async () => {
    linkedInService.createReshare.mockResolvedValue('urn:li:share:9');

    const result = await service.publishFollowUp(linkedInContext());

    expect(linkedInService.createReshare).toHaveBeenCalledWith({
      brandId: 'brand-1',
      commentary: expect.stringContaining('Worth a read'),
      credentialId: 'cred-2',
      organizationId: 'org-1',
      parentUrn: 'urn:li:share:6957408550713184256',
      visibility: 'PUBLIC',
    });
    expect(
      linkedInService.createReshare.mock.calls[0][0].commentary,
    ).not.toContain('<p>');
    expect(result).toMatchObject({
      externalId: 'urn:li:share:9',
      success: true,
    });
  });

  it('fails, rather than succeeds, when LinkedIn returns no id', async () => {
    linkedInService.createReshare.mockResolvedValue(null);

    const result = await service.publishFollowUp(linkedInContext());

    expect(result.success).toBe(false);
  });

  it('does not take a quote', async () => {
    const result = await service.publishFollowUp(
      linkedInContext({ action: PostFollowUpAction.QUOTE }),
    );

    expect(result).toMatchObject({
      errorCode: 'follow_up_action_unsupported',
      success: false,
    });
    expect(linkedInService.createReshare).not.toHaveBeenCalled();
  });
});

describe('InstagramPublisherService follow-ups', () => {
  const instagramService = { uploadStory: vi.fn() };
  const service = new InstagramPublisherService(
    config,
    logger,
    instagramService as never,
    {} as never,
  );
  const storyContext = (
    overrides: Partial<FollowUpPublishContext['source']> = {},
  ): FollowUpPublishContext =>
    context({
      action: PostFollowUpAction.STORY_PROMOTION,
      credential: {
        externalHandle: '@maker',
        id: 'cred-3',
        platform: CredentialPlatform.INSTAGRAM,
      } as never,
      source: {
        externalId: '1789',
        ingredients: [{ id: 'ingredient-1' }],
        isVideo: false,
        postId: 'post-3',
        ...overrides,
      },
    });

  beforeEach(() => vi.clearAllMocks());

  it('publishes the source’s own media as a new Story', async () => {
    instagramService.uploadStory.mockResolvedValue({ mediaId: 'story-1' });

    const result = await service.publishFollowUp(storyContext());

    expect(instagramService.uploadStory).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
      'https://cdn.example.com/images/ingredient-1',
      false,
      'cred-3',
      false,
    );
    expect(result).toMatchObject({
      externalId: 'story-1',
      success: true,
      url: 'https://www.instagram.com/stories/maker/story-1/',
    });
  });

  it('refuses a source with more than one media item', async () => {
    const result = await service.publishFollowUp(
      storyContext({ ingredients: [{ id: 'a' }, { id: 'b' }] }),
    );

    expect(result).toMatchObject({
      errorCode: 'follow_up_story_media_count',
      success: false,
    });
    expect(instagramService.uploadStory).not.toHaveBeenCalled();
  });
});
