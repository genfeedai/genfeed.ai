'use client';

import type { useAgentApiService } from '@genfeedai/agent';
import type { AttachmentItem } from '@genfeedai/props/ui/attachments.props';
import { useAttachments } from '@hooks/ui/use-attachments/use-attachments';
import { useCallback } from 'react';

const STUDIO_REFERENCE_TYPES = ['image/*', 'video/*'];

interface UseStudioAttachmentUploadsParams {
  agentApiService: ReturnType<typeof useAgentApiService>;
  isAudioAccepted: boolean;
  restoredAttachments: AttachmentItem[];
}

/** Composer uploads: Studio's accepted media types and the 8-file cap. */
export function useStudioAttachmentUploads({
  agentApiService,
  isAudioAccepted,
  restoredAttachments,
}: UseStudioAttachmentUploadsParams) {
  const uploadReference = useCallback(
    async (file: File, onProgress?: (percentage: number) => void) => {
      if (!agentApiService) {
        throw new Error('Workspace media service is unavailable');
      }

      return await agentApiService.uploadAttachment(file, onProgress);
    },
    [agentApiService],
  );
  return useAttachments({
    acceptedTypes: isAudioAccepted
      ? [...STUDIO_REFERENCE_TYPES, 'audio/*']
      : STUDIO_REFERENCE_TYPES,
    initialAttachments: restoredAttachments,
    maxFiles: 8,
    onUpload: uploadReference,
  });
}
