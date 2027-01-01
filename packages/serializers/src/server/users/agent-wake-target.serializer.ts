import { buildSerializer } from '@serializers/builders';
import { agentWakeTargetSerializerConfig } from '@serializers/configs';

export const { AgentWakeTargetSerializer } = buildSerializer(
  'server',
  agentWakeTargetSerializerConfig,
);
