import {
  type ScopeFollowUpsParams,
  scopeFollowUps,
} from '@api/collections/post-groups/services/post-group-attachment-posts.util';
import { ReleaseAttachmentKind } from '@genfeedai/contracts';
import { getChannelThreadChildCapability } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import type {
  CreateReleaseGroupInput,
  ReleaseAttachmentInput,
} from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { BadRequestException } from '@nestjs/common';
import { extractUrls } from 'twitter-text';

const HOST_AND_REST = /^(?:https?:\/\/)?(?:www\.)?([^/?#]+)(.*)$/i;
const PATH_AND_SUFFIX = /^([^?#]*)(.*)$/;
const END_SLASHES = /\/+$/;

type FollowUp = {
  attachment: ReleaseAttachmentInput;
  scope: 'release' | 'target';
};

/**
 * `https://www.Example.com/a/` and `example.com/a` open the same page. Path case
 * and the query are kept: they can select another page.
 */
function linkKey(url: string): string {
  const [, host = '', rest = ''] = HOST_AND_REST.exec(url) ?? [];
  const [, path = '', suffix = ''] = PATH_AND_SUFFIX.exec(rest) ?? [];
  return `${host.toLowerCase()}${path.replace(END_SLASHES, '')}${suffix}`;
}

function describe({ attachment, scope }: FollowUp): string {
  const kind =
    attachment.kind === ReleaseAttachmentKind.THREAD
      ? 'thread post'
      : 'comment';
  const where = scope === 'release' ? 'release-wide' : "channel's own";
  return `the ${where} ${kind} "${attachment.body.trim()}"`;
}

/** Parts of one thread may come back to a link; separate replies may not. */
function isSameThread(first: FollowUp, second: FollowUp): boolean {
  return (
    first.scope === second.scope &&
    first.attachment.kind === ReleaseAttachmentKind.THREAD &&
    second.attachment.kind === ReleaseAttachmentKind.THREAD
  );
}

/**
 * Refuse two replies that put the same link under one post.
 *
 * A release-wide reply and a channel's own reply are written in different
 * places, so a link added in both goes out twice under the same post even when
 * the words around it differ. This runs where replies are written, not where
 * they are queued, so a release that already holds such a pair can still be
 * paused, moved or cancelled.
 */
export function assertNoRepeatedLinks(params: ScopeFollowUpsParams): void {
  // The release-wide replies never reach a channel without a comment surface.
  if (getChannelThreadChildCapability(params.platform).kind === 'unsupported') {
    return;
  }

  const { releaseScoped, targetScoped } = scopeFollowUps(params);
  const followUps: FollowUp[] = [
    ...releaseScoped.map((attachment) => ({
      attachment,
      scope: 'release' as const,
    })),
    ...targetScoped.map((attachment) => ({
      attachment,
      scope: 'target' as const,
    })),
  ];

  const seen = new Map<string, FollowUp[]>();
  for (const followUp of followUps) {
    const urls = new Map(
      extractUrls(followUp.attachment.body).map((url) => [linkKey(url), url]),
    );
    for (const [key, url] of urls) {
      const earlier = seen.get(key) ?? [];
      const repeated = earlier.find((other) => !isSameThread(other, followUp));
      if (repeated) {
        throw new BadRequestException(
          `Two replies on the ${params.platform} post carry the same link (${url}): ${describe(repeated)} and ${describe(followUp)}. Keep the link in one of them and remove it from the other.`,
        );
      }
      seen.set(key, [...earlier, followUp]);
    }
  }
}

/** Check every channel of a release that is about to be created. */
export function assertReleaseLinksNotRepeated(
  input: Pick<CreateReleaseGroupInput, 'attachments' | 'targets'>,
): void {
  for (const target of input.targets) {
    assertNoRepeatedLinks({
      platform: target.platform,
      releaseAttachments: input.attachments ?? [],
      targetAttachments: target.attachments ?? [],
    });
  }
}
