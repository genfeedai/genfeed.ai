import { isMcpRelocationTool, isMcpRemovalTool } from '@genfeedai/actions';

export const CONFIRM_THEN_REPEAT =
  'Only after they agree, repeat this same call with confirmed set to true. Never set confirmed on your own.';

/**
 * What the agent shows the person before an edit, a removal or a move.
 * Undefined for a tool that publishes, which has its own text.
 */
export function changeToConfirm(toolName: string): string | undefined {
  if (toolName === 'edit_published_post') {
    return 'Nothing was changed. Show the person the post, the exact new text or title, and whether this edits the live copy on the social network or only updates Genfeed’s stored copy (localOnly), then ask them to confirm in this conversation.';
  }
  if (toolName === 'remove_character_picture') {
    return 'Nothing was removed. Tell the person which picture will leave which character, that the image stays in the Library, and, when it is the first picture, that the next one becomes the primary, then ask them to confirm in this conversation.';
  }
  if (toolName === 'merge_characters') {
    return 'Nothing was merged. Read upload_media(action=character_usage) with both ids, then tell the person which character stays, which one is merged into it and deleted, how many pictures it will have, any that do not fit, any brand that gains it, and that this cannot be undone, then ask them to confirm in this conversation.';
  }
  if (toolName === 'delete_character') {
    return 'Nothing was deleted. Read upload_media(action=character_usage), then tell the person which character goes, what still uses it, that its @handle stops working and that its pictures stay in the Library, and offer upload_media(action=merge_duplicate) when it is a duplicate of the same person, then ask them to confirm in this conversation.';
  }
  if (isMcpRemovalTool(toolName)) {
    return 'Nothing was deleted. Tell the person exactly what will be deleted (the post and its channel and state, and the media) and whether it is also deleted on the social network (deleteOnPlatform) or stays live there, then ask them to confirm in this conversation.';
  }
  if (isMcpRelocationTool(toolName)) {
    return 'Nothing was moved. Tell the person exactly which assets move and to which brand and organization, that a folder or tag the target brand cannot see is let go, and that an asset a post uses stays where it is, then ask them to confirm in this conversation.';
  }
  return undefined;
}
