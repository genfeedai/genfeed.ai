import { API_ENDPOINTS } from '@genfeedai/contracts/constants';
import { BaseService } from '@services/core/base.service';

/** What a scheduled conversation last did; null before its first run. */
export type ScheduledConversationRunStatus = 'completed' | 'failed' | 'running';

export class ScheduledConversation {
  id!: string;
  agentType!: string;
  brandId!: string;
  isEnabled!: boolean;
  label!: string;
  lastError?: string | null;
  lastExecutionId?: string | null;
  lastRunAt?: string | null;
  lastStatus?: ScheduledConversationRunStatus | null;
  nextRunAt?: string | null;
  prompt!: string;
  schedule!: string;
  threadId?: string | null;
  timezone!: string;
  createdAt!: string;
  updatedAt!: string;

  constructor(partial: Partial<ScheduledConversation>) {
    Object.assign(this, partial);
  }
}

export interface CreateScheduledConversationInput {
  agentType?: string;
  brandId?: string;
  isEnabled?: boolean;
  label: string;
  prompt: string;
  schedule: string;
  timezone: string;
}

/** A schedule never moves to another brand, so `brandId` is create-only. */
export type UpdateScheduledConversationInput = Partial<
  Omit<CreateScheduledConversationInput, 'brandId'>
>;

/** Conversations an agent holds on a cron, listed on Automation > Scheduled. */
export class ScheduledConversationsService extends BaseService<
  ScheduledConversation,
  CreateScheduledConversationInput,
  UpdateScheduledConversationInput
> {
  constructor(token: string) {
    super(API_ENDPOINTS.SCHEDULED_CONVERSATIONS, token, ScheduledConversation);
  }

  public static getInstance(token: string): ScheduledConversationsService {
    return BaseService.getDataServiceInstance(
      ScheduledConversationsService,
      token,
    );
  }

  /** Every conversation of the brand; the API answers with the whole list. */
  async list(params?: { brandId?: string }): Promise<ScheduledConversation[]> {
    return this.findAllPages((params ?? {}) as Record<string, unknown>);
  }

  async create(
    data: CreateScheduledConversationInput,
  ): Promise<ScheduledConversation> {
    return this.post(data);
  }

  async update(
    id: string,
    data: UpdateScheduledConversationInput,
  ): Promise<ScheduledConversation> {
    return this.patch(id, data);
  }

  async remove(id: string): Promise<ScheduledConversation> {
    return this.delete(id);
  }

  /** Starts a run now; the answer is the updated row with its `threadId` set. */
  async runNow(id: string): Promise<ScheduledConversation> {
    const response = await this.instance.post(`/${id}/run-now`);
    return this.mapOne(response.data);
  }
}
