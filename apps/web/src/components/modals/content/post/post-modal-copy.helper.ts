/** The dialog's heading and description for each way it can be opened. */
export function getPostModalCopy(
  translate: (key: string) => string,
  mode: {
    isDestinationComposer: boolean;
    isEditMode: boolean;
    isThreadReply: boolean;
  },
): { description: string; title: string } {
  if (mode.isEditMode) {
    return {
      description: translate('editDescription'),
      title: translate('editTitle'),
    };
  }
  if (mode.isThreadReply) {
    return {
      description: translate('threadReplyDescription'),
      title: translate('threadReplyTitle'),
    };
  }
  if (mode.isDestinationComposer) {
    return {
      description: translate('createDescription'),
      title: translate('createTitle'),
    };
  }
  return {
    description: translate('draftDescription'),
    title: translate('draftTitle'),
  };
}
