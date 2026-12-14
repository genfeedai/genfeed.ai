import { ListeningTopicCollectionWorkflowService } from '@api/collections/listening-topics/services/listening-topic-collection-workflow.service';
import { Injectable } from '@nestjs/common';

@Injectable()
export class CronListeningTopicsService {
  constructor(
    private readonly workflows: ListeningTopicCollectionWorkflowService,
  ) {}

  /**
   * Reads the sources of every active listening topic once a day. One topic's
   * failure is recorded on its sources and does not stop the others.
   */
  async collectDueTopics(): Promise<void> {
    await this.workflows.enqueueSweep();
  }
}
