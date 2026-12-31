import { agentWakeTargetAttributes } from '@serializers/attributes/users/agent-wake-target.attributes';
import { simpleConfig } from '@serializers/builders';

export const agentWakeTargetSerializerConfig = simpleConfig(
  'agent-wake-target',
  agentWakeTargetAttributes,
);
