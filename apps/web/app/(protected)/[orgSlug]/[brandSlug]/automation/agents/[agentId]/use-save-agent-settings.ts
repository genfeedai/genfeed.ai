import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { AgentStrategiesService } from '@services/automation/agent-strategies.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useState } from 'react';
import type {
  UseSaveAgentSettingsOptions,
  UseSaveAgentSettingsResult,
} from '@/features/automation/props/agent-settings.props';

/** Saves one changed setting of an agent and says whether it worked. */
export function useSaveAgentSettings<T>({
  agentId,
  errorMessage,
  onSaved,
  savedMessage,
  toInput,
}: UseSaveAgentSettingsOptions<T>): UseSaveAgentSettingsResult<T> {
  const getService = useAuthedService((token: string) =>
    AgentStrategiesService.getInstance(token),
  );
  const [pending, setPending] = useState<T | null>(null);

  async function save(update: T): Promise<boolean> {
    const notifications = NotificationsService.getInstance();
    setPending(update);
    try {
      const service = await getService();
      await service.update(agentId, toInput(update));
      await onSaved();
      notifications.success(savedMessage);
      return true;
    } catch (error) {
      logger.error('Failed to save agent settings', { error });
      notifications.error(errorMessage);
      return false;
    } finally {
      setPending(null);
    }
  }

  return { isSaving: pending !== null, pending, save };
}
