import { readFileSync } from 'node:fs';
import { ControllersModule } from '@files/controllers/controllers.module';
import { EditorRenderJobsController } from '@files/controllers/editor-render-jobs.controller';
import { FilesController } from '@files/controllers/files.controller';
import { FilesAudioOverlayController } from '@files/controllers/files-audio-overlay.controller';
import { FilesImageProcessController } from '@files/controllers/files-image-process.controller';
import { FilesMetadataController } from '@files/controllers/files-metadata.controller';
import { FilesPerceptionController } from '@files/controllers/files-perception.controller';
import { FilesPresignedRefreshController } from '@files/controllers/files-presigned-refresh.controller';
import { FilesProcessingController } from '@files/controllers/files-processing.controller';
import { FilesStorageController } from '@files/controllers/files-storage.controller';
import { FilesTrendPlaybackController } from '@files/controllers/files-trend-playback.controller';
import { FilesVideoComposeController } from '@files/controllers/files-video-compose.controller';
import { FilesVideoQaController } from '@files/controllers/files-video-qa.controller';
import { FilesVideoTileController } from '@files/controllers/files-video-tile.controller';
import { FilesWatermarkExportController } from '@files/controllers/files-watermark-export.controller';
import { RequestMethod } from '@nestjs/common';
import {
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';

const controllers = [
  [EditorRenderJobsController, 'files/job'],
  [FilesAudioOverlayController, 'files'],
  [FilesController, 'files'],
  [FilesImageProcessController, 'files'],
  [FilesMetadataController, 'files'],
  [FilesPerceptionController, 'files'],
  [FilesPresignedRefreshController, 'files'],
  [FilesProcessingController, 'files'],
  [FilesStorageController, 'files'],
  [FilesTrendPlaybackController, 'files'],
  [FilesVideoComposeController, 'files'],
  [FilesVideoQaController, 'files'],
  [FilesVideoTileController, 'files'],
  [FilesWatermarkExportController, 'files'],
] as const;

const routes = [
  [
    EditorRenderJobsController.prototype.cancel,
    RequestMethod.POST,
    ':jobId/cancel',
  ],
  [FilesController.prototype.processVideo, RequestMethod.POST, 'process/video'],
  [FilesController.prototype.processImage, RequestMethod.POST, 'process/image'],
  [FilesController.prototype.processFile, RequestMethod.POST, 'process/file'],
  [
    FilesController.prototype.processYoutube,
    RequestMethod.POST,
    'process/youtube',
  ],
  [FilesController.prototype.getJobStatus, RequestMethod.GET, 'job/:jobId'],
  [FilesController.prototype.getQueueStats, RequestMethod.GET, 'stats'],
  [
    FilesAudioOverlayController.prototype.audioOverlay,
    RequestMethod.POST,
    'processing/audio-overlay',
  ],
  [
    FilesVideoComposeController.prototype.splitScreen,
    RequestMethod.POST,
    'processing/split-screen',
  ],
  [
    FilesVideoComposeController.prototype.labelComposite,
    RequestMethod.POST,
    'processing/label-composite',
  ],
  [
    FilesVideoComposeController.prototype.orbitBlockout,
    RequestMethod.POST,
    'processing/orbit-blockout',
  ],
  [
    FilesVideoComposeController.prototype.textOverlay,
    RequestMethod.POST,
    'processing/text-overlay',
  ],
  [
    FilesVideoComposeController.prototype.trimVideo,
    RequestMethod.POST,
    'processing/trim',
  ],
  [
    FilesProcessingController.prototype.generateThumbnail,
    RequestMethod.POST,
    'processing/generate-thumbnail',
  ],
  [
    FilesProcessingController.prototype.resizeImage,
    RequestMethod.POST,
    'processing/resize-image',
  ],
  [
    FilesProcessingController.prototype.splitImage,
    RequestMethod.POST,
    'processing/split-image',
  ],
  [
    FilesVideoQaController.prototype.inspectVideoQa,
    RequestMethod.POST,
    'processing/video-qa',
  ],
  [
    FilesMetadataController.prototype.getSpeechLength,
    RequestMethod.POST,
    'speech-length',
  ],
  [
    FilesMetadataController.prototype.getFileMetadata,
    RequestMethod.POST,
    'metadata',
  ],
  [
    FilesImageProcessController.prototype.process,
    RequestMethod.POST,
    'images/process',
  ],
  [
    FilesPerceptionController.prototype.fingerprint,
    RequestMethod.POST,
    'perception/fingerprint',
  ],
  [
    FilesPerceptionController.prototype.artefacts,
    RequestMethod.POST,
    'perception/artefacts',
  ],
  [
    FilesMetadataController.prototype.getTempFile,
    RequestMethod.GET,
    'temp/:filename',
  ],
  [
    FilesMetadataController.prototype.cleanupTempFiles,
    RequestMethod.POST,
    'cleanup-temp-files',
  ],
  [
    FilesPresignedRefreshController.prototype.refreshPresignedDownloadUrls,
    RequestMethod.POST,
    'presigned-download/refresh',
  ],
  [FilesStorageController.prototype.uploadFile, RequestMethod.POST, 'upload'],
  [
    FilesStorageController.prototype.deleteStoredObject,
    RequestMethod.POST,
    'delete',
  ],
  [
    FilesStorageController.prototype.storedObjectExists,
    RequestMethod.POST,
    'exists',
  ],
  [
    FilesStorageController.prototype.uploadMultipart,
    RequestMethod.POST,
    'upload/multipart',
  ],
  [
    FilesStorageController.prototype.downloadFile,
    RequestMethod.GET,
    'download/:type/*key',
  ],
  [FilesStorageController.prototype.copyFile, RequestMethod.POST, 'copy'],
  [
    FilesStorageController.prototype.getPresignedUploadUrl,
    RequestMethod.POST,
    'presigned-upload',
  ],
  [
    FilesStorageController.prototype.getPresignedDownloadUrl,
    RequestMethod.GET,
    'presigned-download/:type/*key',
  ],
  [
    FilesTrendPlaybackController.prototype.prepareTrendPlayback,
    RequestMethod.POST,
    'process/trend-playback',
  ],
  [
    FilesTrendPlaybackController.prototype.removeTrendPlayback,
    RequestMethod.POST,
    'process/trend-playback/delete',
  ],
  [
    FilesVideoTileController.prototype.render,
    RequestMethod.POST,
    'processing/video-tile',
  ],
  [
    FilesWatermarkExportController.prototype.export,
    RequestMethod.POST,
    'watermark-export',
  ],
] as const;

describe('files controller boundaries', () => {
  it.each(controllers)(
    '%s keeps its files route prefix',
    (controller, expectedPath) => {
      expect(Reflect.getMetadata(PATH_METADATA, controller)).toBe(expectedPath);
    },
  );

  it.each(routes)(
    'preserves route metadata for %s',
    (handler, method, path) => {
      expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(method);
      expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
    },
  );

  it('moves audio overlay off the source processing controller', () => {
    expect(
      Reflect.get(FilesProcessingController.prototype, 'audioOverlay'),
    ).toBeUndefined();
  });

  it('registers the audio overlay sibling before the source processing controller', () => {
    expect(
      Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, ControllersModule),
    ).toEqual([
      EditorRenderJobsController,
      FilesController,
      FilesImageProcessController,
      FilesMetadataController,
      FilesPerceptionController,
      FilesAudioOverlayController,
      FilesProcessingController,
      FilesVideoComposeController,
      FilesVideoQaController,
      FilesStorageController,
      FilesPresignedRefreshController,
      FilesTrendPlaybackController,
      FilesVideoTileController,
      // FilesWatermarkExportController registers last: its only route
      // (`files/watermark-export`) is a static segment no earlier
      // controller's wildcard/param routes (e.g. `download/:type/*key`)
      // can shadow, so it cannot disturb the audio-overlay/processing order
      // above.
      FilesWatermarkExportController,
    ]);
  });

  it('keeps the split production surfaces within their line budgets', () => {
    const sourceController = readFileSync(
      new URL('./files-processing.controller.ts', import.meta.url),
      'utf8',
    );
    const audioOverlayController = readFileSync(
      new URL('./files-audio-overlay.controller.ts', import.meta.url),
      'utf8',
    );
    const audioOverlayService = readFileSync(
      new URL(
        '../services/audio-overlay/audio-overlay.service.ts',
        import.meta.url,
      ),
      'utf8',
    );

    expect(sourceController.trimEnd().split('\n').length).toBeLessThan(500);
    expect(audioOverlayController.trimEnd().split('\n').length).toBeLessThan(
      150,
    );
    expect(audioOverlayService.trimEnd().split('\n').length).toBeLessThan(500);
  });
});
