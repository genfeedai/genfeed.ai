import type { AgentContentMentionItem } from '@genfeedai/contracts/interfaces';
import type {
  StudioGenerateDraftReference,
  StudioPlaygroundReferenceRole,
  StudioPlaygroundType,
} from '@genfeedai/contracts/interfaces/studio/studio-playground.interface';
import type { StudioWorkspaceScope } from '@/features/studio/props/studio-playground-workspace.props';

export function getStudioReferenceKind(
  contentType: string,
): 'image' | 'video' | 'audio' {
  const type = contentType.toLowerCase();
  if (['audio', 'voice', 'music'].some((kind) => type.includes(kind)))
    return 'audio';
  return type.includes('video') ? 'video' : 'image';
}

export function filterStudioReferenceLibrary(
  items: readonly AgentContentMentionItem[],
  role: StudioPlaygroundReferenceRole,
): AgentContentMentionItem[] {
  return items.filter((item) => {
    const kind = getStudioReferenceKind(item.contentType);
    if (role === 'audioReference') return kind === 'audio';
    return (
      Boolean(item.thumbnailUrl) &&
      kind === (role === 'videoReference' ? 'video' : 'image')
    );
  });
}

export function resolveStudioUploadReferenceRole(
  kind: 'image' | 'video' | 'audio',
  type: StudioPlaygroundType,
  explicitRole?: StudioPlaygroundReferenceRole,
): StudioPlaygroundReferenceRole {
  if (explicitRole) return explicitRole;
  if (kind === 'audio') return 'audioReference';
  if (type === 'video')
    return kind === 'video' ? 'videoReference' : 'startFrame';
  return type === 'image-edit' ? 'editSource' : 'reference';
}

const IMAGE_INPUT_ROLES: readonly (
  | StudioPlaygroundReferenceRole
  | undefined
)[] = ['reference', 'startFrame', 'endFrame'];

/**
 * Whether the request carries an image, the server's own test for choosing
 * the image-to-video default.
 */
export function hasStudioImageInput({
  attachments,
  contentReferences,
  getAttachmentRole,
  type,
}: Pick<
  StudioWorkspaceScope,
  'attachments' | 'contentReferences' | 'getAttachmentRole' | 'type'
>): boolean {
  return (
    contentReferences.some(({ role }) => IMAGE_INPUT_ROLES.includes(role)) ||
    attachments.some((attachment) =>
      IMAGE_INPUT_ROLES.includes(
        resolveStudioUploadReferenceRole(
          attachment.kind,
          type,
          getAttachmentRole(attachment),
        ),
      ),
    )
  );
}

export function studioAudioReferenceIds(
  entries: readonly StudioGenerateDraftReference[],
): string[] {
  return entries
    .filter((entry) => entry.role === 'audioReference')
    .map((entry) => entry.id);
}
