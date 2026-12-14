import process from 'node:process';
import { resolveProcessors } from '@files/processors/processor-role.util';
import { RenderTaskProtectionService } from '@files/processors/render-task-protection.service';
import { ServicesModule } from '@files/services/services.module';
import { YoutubeModule } from '@files/services/youtube/youtube.module';
import { FILE_QUEUE_NAMES as QUEUE_NAMES } from '@genfeedai/contracts/queue';
import { HttpModule } from '@nestjs/axios';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

@Module({
  imports: [
    HttpModule,
    ServicesModule,
    YoutubeModule,
    BullModule.registerQueue(
      { name: QUEUE_NAMES.EDITOR_RENDER },
      { name: QUEUE_NAMES.VIDEO_PROCESSING },
      { name: QUEUE_NAMES.IMAGE_PROCESSING },
      { name: QUEUE_NAMES.FILE_PROCESSING },
      { name: QUEUE_NAMES.TASK_PROCESSING },
      { name: QUEUE_NAMES.YOUTUBE_PROCESSING },
    ),
  ],
  providers: [RenderTaskProtectionService, ...resolveProcessors(process.argv)],
})
export class ProcessorsModule {}
