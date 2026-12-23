import fs from 'node:fs/promises';
import path from 'node:path';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import {
  type OrbitBlockoutScene,
  renderOrbitFrame,
} from '@files/services/orbit-blockout/orbit-blockout.scene';
import { safeSharp } from '@libs/media/safe-sharp.util';
import { Inject, Injectable } from '@nestjs/common';

const FPS = 24;
/** Frames rasterized at once; each one is a full uncompressed picture. */
const FRAME_BATCH = 4;

/** Draws a blockout frame by frame and encodes it as a silent guide video. */
@Injectable()
export class OrbitBlockoutService {
  constructor(
    @Inject(FFmpegService) private readonly ffmpegService: FFmpegService,
  ) {}

  async render(scene: OrbitBlockoutScene, outputPath: string): Promise<void> {
    const framesDir = await fs.mkdtemp(`${outputPath}-frames-`);
    try {
      const frameCount = scene.durationSeconds * FPS;
      for (let start = 0; start < frameCount; start += FRAME_BATCH) {
        const batch = Math.min(FRAME_BATCH, frameCount - start);
        // Every frame settles first, so no late write outlives the cleanup.
        const frames = await Promise.allSettled(
          Array.from({ length: batch }, (_, offset) =>
            this.drawFrame(scene, start + offset, framesDir),
          ),
        );
        for (const frame of frames)
          if (frame.status === 'rejected') throw frame.reason;
      }
      await this.ffmpegService.encodeFrames(
        path.join(framesDir, 'frame-%04d.png'),
        FPS,
        outputPath,
      );
    } finally {
      await fs.rm(framesDir, { force: true, recursive: true });
    }
  }

  private async drawFrame(
    scene: OrbitBlockoutScene,
    frame: number,
    framesDir: string,
  ): Promise<void> {
    await safeSharp(Buffer.from(renderOrbitFrame(scene, frame / FPS)))
      .removeAlpha()
      .png({ compressionLevel: 1 })
      .toFile(
        path.join(framesDir, `frame-${String(frame).padStart(4, '0')}.png`),
      );
  }
}
