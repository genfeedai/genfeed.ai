import {
  assertNoRepeatedLinks,
  assertReleaseLinksNotRepeated,
} from '@api/collections/post-groups/services/post-group-attachment-links.util';
import {
  CredentialPlatform,
  ReleaseAttachmentKind,
} from '@genfeedai/contracts';
import type { ReleaseAttachmentInput } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { BadRequestException } from '@nestjs/common';

const comment = (body: string, platform?: CredentialPlatform) =>
  ({
    body,
    kind: ReleaseAttachmentKind.COMMENT,
    ...(platform && { platform }),
  }) as ReleaseAttachmentInput;
const thread = (body: string) =>
  ({ body, kind: ReleaseAttachmentKind.THREAD }) as ReleaseAttachmentInput;

function check(
  releaseAttachments: ReleaseAttachmentInput[],
  targetAttachments: ReleaseAttachmentInput[] = [],
  platform: CredentialPlatform = CredentialPlatform.TWITTER,
) {
  return () =>
    assertNoRepeatedLinks({ platform, releaseAttachments, targetAttachments });
}

describe('assertNoRepeatedLinks', () => {
  it('refuses a channel comment and a release-wide thread post with one link, naming both', () => {
    const run = check(
      [thread('Make yours: genfeed.ai/christmas')],
      [comment('https://genfeed.ai/christmas')],
    );

    expect(run).toThrow(BadRequestException);
    expect(run).toThrow(
      'Two replies on the twitter post carry the same link (https://genfeed.ai/christmas): the release-wide thread post "Make yours: genfeed.ai/christmas" and the channel\'s own comment "https://genfeed.ai/christmas". Keep the link in one of them and remove it from the other.',
    );
  });

  it.each([
    [
      'scheme, www, host case and end slash',
      'https://WWW.Genfeed.ai/christmas/',
    ],
    ['a full stop after the link', 'Go to genfeed.ai/christmas.'],
  ])('treats a link as the same one despite %s', (_label, body) => {
    expect(check([comment('genfeed.ai/christmas'), comment(body)])).toThrow(
      BadRequestException,
    );
  });

  it.each([
    ['another page', 'genfeed.ai/pricing'],
    ['another query', 'genfeed.ai/christmas?ref=x'],
    ['another path case', 'genfeed.ai/Christmas'],
    ['no link', 'Make yours today'],
  ])('allows a second reply with %s', (_label, body) => {
    expect(
      check([comment('genfeed.ai/christmas'), comment(body)]),
    ).not.toThrow();
  });

  it('allows the parts of one thread to repeat a link, but not a comment beside them', () => {
    const parts = [thread('1/ genfeed.ai'), thread('2/ genfeed.ai')];

    expect(check(parts)).not.toThrow();
    expect(check([], parts)).not.toThrow();
    expect(check(parts, [comment('genfeed.ai')])).toThrow(BadRequestException);
  });

  it('refuses a channel thread post that repeats the link of a release-wide one', () => {
    expect(
      check([thread('1/ genfeed.ai')], [thread('See genfeed.ai')]),
    ).toThrow(BadRequestException);
  });

  it('allows one reply saved in both places, which is published once', () => {
    expect(
      check([comment('genfeed.ai')], [comment(' genfeed.ai ')]),
    ).not.toThrow();
  });

  it('ignores replies that never reach the channel', () => {
    expect(
      check(
        [comment('genfeed.ai', CredentialPlatform.LINKEDIN)],
        [comment('genfeed.ai now')],
      ),
    ).not.toThrow();
    expect(
      check(
        [comment('genfeed.ai'), comment('genfeed.ai now')],
        [],
        CredentialPlatform.GHOST,
      ),
    ).not.toThrow();
  });
});

describe('assertReleaseLinksNotRepeated', () => {
  it('checks every channel against the release-wide replies', () => {
    const targets = [
      { credentialId: 'c-1', platform: CredentialPlatform.LINKEDIN },
      {
        attachments: [comment('https://genfeed.ai')],
        credentialId: 'c-2',
        platform: CredentialPlatform.TWITTER,
      },
    ] as Parameters<typeof assertReleaseLinksNotRepeated>[0]['targets'];

    expect(() =>
      assertReleaseLinksNotRepeated({
        attachments: [thread('Make yours: genfeed.ai')],
        targets,
      }),
    ).toThrow(/twitter post/);
    expect(() => assertReleaseLinksNotRepeated({ targets })).not.toThrow();
  });
});
