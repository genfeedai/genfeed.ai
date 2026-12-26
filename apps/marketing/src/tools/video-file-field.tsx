import {
  ACCEPTED_VIDEO_TYPES,
  PUBLIC_TOOL_UPLOAD_MAX_BYTES,
} from '@genfeedai/contracts/constants';
import Field from '@ui/primitives/field';
import { Input } from '@ui/primitives/input';
import { Progress } from '@ui/primitives/progress';
import { Text } from '@ui/typography/text';

interface VideoFileFieldProps {
  readonly description: string;
  readonly isDisabled: boolean;
  readonly onChange: (file: File | null) => void;
  /** Percent sent so far, or null when nothing is uploading. */
  readonly uploadPercent: number | null;
}

/** Why a free tool cannot take this file, or null when it can. */
export function getVideoFileProblem(file: File): string | null {
  if (!ACCEPTED_VIDEO_TYPES.includes(file.type)) {
    return 'Choose an MP4, MOV or WebM video.';
  }
  return file.size > PUBLIC_TOOL_UPLOAD_MAX_BYTES
    ? 'Choose a video of up to 1 GB.'
    : null;
}

/** The one source the website's free video tools take: the visitor's file. */
export default function VideoFileField({
  description,
  isDisabled,
  onChange,
  uploadPercent,
}: VideoFileFieldProps): React.ReactElement {
  return (
    <>
      <Field description={description} label="Your video">
        <Input
          accept={ACCEPTED_VIDEO_TYPES.join(',')}
          disabled={isDisabled}
          onChange={(event) => onChange(event.target.files?.[0] ?? null)}
          type="file"
        />
      </Field>
      {uploadPercent === null ? null : (
        <div aria-live="polite" className="grid gap-2">
          <Text className="text-sm font-semibold">
            {`Uploading your video… ${uploadPercent}%`}
          </Text>
          <Progress
            aria-label={`${uploadPercent}% uploaded`}
            size="xs"
            tone="neutral"
            value={Math.max(2, uploadPercent)}
          />
        </div>
      )}
    </>
  );
}
