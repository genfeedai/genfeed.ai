import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ConfigService } from '@files/config/config.service';
import {
  FFmpegCoreService,
  FFmpegEffectsService,
} from '@files/services/ffmpeg/services';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';

describe('burning captions', () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(path.join(os.tmpdir(), 'burn-captions-'));
  });
  afterEach(() => rmSync(directory, { force: true, recursive: true }));

  it.each(['-filter_complex_script', '-/filter_complex'])(
    'hands the filtergraph to an ffmpeg that knows %s',
    async (option) => {
      // Stands in for an ffmpeg of any version: it records its arguments.
      const ffmpegPath = path.join(directory, 'ffmpeg');
      const received = path.join(directory, 'arguments.txt');
      writeFileSync(
        ffmpegPath,
        `#!/bin/sh\nprintf '%s\\n' "$@" > '${received}'\n`,
      );
      chmodSync(ffmpegPath, 0o755);
      const config: ConfigService = asConfigService({ get: () => undefined });
      const logger = createMockLogger();
      const core = new FFmpegCoreService(
        logger,
        {
          getBinaryPaths: () => ({ ffmpegPath, ffprobePath: '' }),
          getFilterGraphFileOption: () => option,
        } as never,
        config,
      );

      await new FFmpegEffectsService(core, logger).burnCaptions(
        path.join(directory, 'in.mp4'),
        path.join(directory, 'out.mp4'),
        path.join(directory, 'captions.filter'),
      );

      const args = readFileSync(received, 'utf8').split('\n');
      expect(args[args.indexOf(option) + 1]).toBe(
        path.join(directory, 'captions.filter'),
      );
    },
  );
});
