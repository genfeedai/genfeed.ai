import path from 'node:path';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import { S3Service } from '@files/services/s3/s3.service';
import { UploadService } from '@files/services/upload/upload.service';
import {
  CLIPPER_REFERENCE_FRAME_SCHEMA_VERSION,
  type ClipperReferenceFrameCandidate,
  type ClipperReferenceFrameDiagnostic,
  type ClipperReferenceFrameExtractionInput,
  type ClipperReferenceFrameSet,
} from '@genfeedai/contracts/interfaces';
import { normalizeClipperReferenceTimestamps } from '@genfeedai/helpers';
import { LoggerService } from '@libs/logger/logger.service';
import { Injectable } from '@nestjs/common';

function unavailableReferenceFrames(
  code: string,
  message: string,
): ClipperReferenceFrameSet {
  return {
    candidates: [],
    diagnostics: [{ code, message, severity: 'warning' }],
    schemaVersion: CLIPPER_REFERENCE_FRAME_SCHEMA_VERSION,
    selectedCandidateId: null,
    status: 'unavailable',
  };
}

function storageSegment(value: string): string {
  if (value.trim().length === 0) {
    throw new Error('Storage scope is missing');
  }

  return encodeURIComponent(value.trim());
}

@Injectable()
export class ClipperReferenceFrameExtractionService {
  constructor(
    private readonly ffmpegService: FFmpegService,
    private readonly uploadService: UploadService,
    private readonly logger: LoggerService,
    private readonly s3Service: S3Service,
  ) {}

  async extract(
    input: ClipperReferenceFrameExtractionInput,
  ): Promise<ClipperReferenceFrameSet> {
    const timestamps = normalizeClipperReferenceTimestamps(input.timestamps);
    if (timestamps.length === 0) {
      return unavailableReferenceFrames(
        'clip_reference_no_timestamps',
        'No valid source timestamps were available for reference extraction.',
      );
    }

    // Frames are cut from the stored copy only; no remote page is downloaded.
    const sourceStorageKey = input.sourceStorageKey?.trim();
    let organizationId: string;
    let projectId: string;
    try {
      if (!sourceStorageKey) {
        throw new Error('Source has no stored copy');
      }
      organizationId = storageSegment(input.organizationId);
      projectId = storageSegment(input.projectId);
    } catch (error: unknown) {
      this.logger.warn('Clip reference source validation failed', error);
      return unavailableReferenceFrames(
        'clip_reference_invalid_source',
        'The source could not be used for reference extraction.',
      );
    }

    const tempDir = this.ffmpegService.getTempPath(
      'clipper-reference-frames',
      projectId,
    );
    const sourcePath = path.join(tempDir, 'source.mp4');
    const framePaths = timestamps.map((_, index) =>
      path.join(tempDir, `frame-${index + 1}.jpg`),
    );

    try {
      await this.s3Service.downloadFile(sourceStorageKey, sourcePath);

      const candidates: ClipperReferenceFrameCandidate[] = [];
      for (const [index, timestampSeconds] of timestamps.entries()) {
        const timestampMs = Math.round(timestampSeconds * 1000);
        const candidateId = `frame-${index + 1}-${timestampMs}`;
        const framePath = path.join(tempDir, `frame-${index + 1}.jpg`);
        const uploadKey =
          `organizations/${organizationId}/clips/${projectId}/` +
          `reference-frames/${candidateId}.jpg`;
        const storageKey = `ingredients/images/${uploadKey}`;

        try {
          await this.ffmpegService.extractFrame(
            sourcePath,
            framePath,
            timestampSeconds,
          );
          const uploaded = await this.uploadService.uploadToS3(
            uploadKey,
            'images',
            { path: framePath, type: 'file' },
          );

          candidates.push({
            assetId: candidateId,
            diagnostics: [],
            height: uploaded.height || undefined,
            id: candidateId,
            mimeType: 'image/jpeg',
            status: 'available',
            storageKey,
            timestampSeconds,
            url: uploaded.publicUrl,
            width: uploaded.width || undefined,
          });
        } catch (error: unknown) {
          this.logger.warn('Clip reference candidate extraction failed', {
            candidateId,
            error,
            projectId: input.projectId,
          });
          candidates.push({
            assetId: candidateId,
            diagnostics: [
              {
                candidateId,
                code: 'clip_reference_candidate_failed',
                message: 'This reference frame could not be extracted.',
                severity: 'warning',
              },
            ],
            id: candidateId,
            status: 'failed',
            timestampSeconds,
          });
        }
      }

      const availableCount = candidates.filter(
        (candidate) => candidate.status === 'available',
      ).length;
      const diagnostics: ClipperReferenceFrameDiagnostic[] =
        availableCount === candidates.length
          ? []
          : [
              {
                code: 'clip_reference_candidates_incomplete',
                message: `${candidates.length - availableCount} reference frame candidate(s) could not be extracted.`,
                severity: 'warning',
              },
            ];

      return {
        candidates,
        diagnostics,
        schemaVersion: CLIPPER_REFERENCE_FRAME_SCHEMA_VERSION,
        selectedCandidateId: null,
        status:
          availableCount === candidates.length
            ? 'ready'
            : availableCount > 0
              ? 'partial'
              : 'unavailable',
      };
    } catch (error: unknown) {
      this.logger.warn('Clip reference source download failed', {
        error,
        projectId: input.projectId,
      });
      return unavailableReferenceFrames(
        'clip_reference_download_failed',
        'The source video was unavailable for reference extraction.',
      );
    } finally {
      await this.ffmpegService.cleanupTempFiles(sourcePath, ...framePaths);
    }
  }
}
