'use client';

import { UploadStatus } from '@genfeedai/contracts';
import type { FileUploadStatus } from '@genfeedai/contracts/interfaces/modals/file-upload-status.interface';
import { Badge } from '@ui/primitives/badge';
import { Progress } from '@ui/primitives/progress';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { useTranslations } from 'next-intl';

type FileStatusVariant = 'success' | 'destructive' | 'info' | 'secondary';

function getStatusBadgeVariant(
  status: FileUploadStatus['status'],
): FileStatusVariant {
  switch (status) {
    case UploadStatus.COMPLETED:
      return 'success';
    case UploadStatus.FAILED:
      return 'destructive';
    case UploadStatus.UPLOADING:
      return 'info';
    default:
      return 'secondary';
  }
}

function getStatusBadgeLabel(fileStatus: FileUploadStatus): string {
  switch (fileStatus.status) {
    case UploadStatus.UPLOADING:
      return `${fileStatus.progress}%`;
    case UploadStatus.COMPLETED:
      return 'Done';
    case UploadStatus.FAILED:
      return 'Failed';
    default:
      return 'pending';
  }
}

function formatSize(bytes: number): string {
  const kb = bytes / 1024;
  const mb = kb / 1024;
  if (mb >= 1) {
    return `${mb.toFixed(1)} MB`;
  }
  if (kb >= 1) {
    return `${Math.ceil(kb)} KB`;
  }
  return `${bytes} B`;
}

type TrainingFileListProps = {
  files: File[];
  fileStatuses: Map<string, FileUploadStatus>;
  maxSize: number;
  completedCount: number;
  uploadingCount: number;
  failedCount: number;
};

export default function TrainingFileList({
  files,
  fileStatuses,
  maxSize,
  completedCount,
  uploadingCount,
  failedCount,
}: TrainingFileListProps) {
  const translate = useTranslations('ui.modalTraining');

  return (
    <div className="flex flex-col gap-y-4">
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-semibold">{translate('uploadedFiles')}</h4>
        {files.length > 0 && (
          <div className="flex gap-2">
            {completedCount > 0 && (
              <Badge variant="success" className="tabular-nums">
                {translate('completedCount', { count: completedCount })}
              </Badge>
            )}

            {uploadingCount > 0 && (
              <Badge variant="info" className="tabular-nums">
                {translate('uploadingCount', { count: uploadingCount })}
              </Badge>
            )}

            {failedCount > 0 && (
              <Badge variant="destructive" className="tabular-nums">
                {translate('failedCount', { count: failedCount })}
              </Badge>
            )}
          </div>
        )}
      </div>

      {files.length === 0 ? (
        <div className="flex items-center justify-center h-full min-h-52 border-2 border-dashed border-border">
          <p className="text-sm opacity-50">
            {translate('noFilesUploadedYetUpload')}
          </p>
        </div>
      ) : (
        <ul className="space-y-2 overflow-y-auto max-h-96">
          {files.map((f) => {
            const fileStatus = Array.from(fileStatuses.values()).find(
              (status) => status.file.name === f.name,
            );

            return (
              <li
                key={`${f.name}-${f.size}-${f.lastModified}`}
                className="space-y-1 p-2 bg-tertiary/50"
              >
                <div className="flex items-center justify-between gap-2">
                  <SimpleTooltip label={f.name}>
                    <span className="truncate max-w-56 text-sm">{f.name}</span>
                  </SimpleTooltip>

                  <div className="flex items-center gap-2">
                    <Badge
                      variant={
                        f.size > maxSize * 1024 * 1024
                          ? 'destructive'
                          : 'secondary'
                      }
                      size="lg"
                    >
                      {formatSize(f.size)}
                    </Badge>
                    {fileStatus && (
                      <Badge variant={getStatusBadgeVariant(fileStatus.status)}>
                        {getStatusBadgeLabel(fileStatus)}
                      </Badge>
                    )}
                  </div>
                </div>

                {fileStatus && fileStatus.status === UploadStatus.UPLOADING && (
                  <Progress aria-label={f.name} value={fileStatus.progress} />
                )}

                {fileStatus &&
                  fileStatus.status === UploadStatus.FAILED &&
                  fileStatus.error && (
                    <div className="text-xs text-destructive opacity-80">
                      {fileStatus.error}
                    </div>
                  )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
