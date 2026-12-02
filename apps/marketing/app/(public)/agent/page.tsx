import AgentContent from '@public/agent/agent-content';
import { buildAgentMetadata } from './agent-page-data';

export const generateMetadata = buildAgentMetadata('en');

export default function Agent() {
  return <AgentContent />;
}
