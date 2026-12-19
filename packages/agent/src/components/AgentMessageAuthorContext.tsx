'use client';

import type { AgentMessageAuthors } from '@genfeedai/agent/models/agent-message-authors.model';
import { createContext, use } from 'react';

/**
 * Who wrote each turn of a thread several members write in, supplied by the
 * host so the agent package never reads the organization's roster. Absent
 * elsewhere, where no turn names its author.
 */
const AgentMessageAuthorContext = createContext<AgentMessageAuthors | null>(
  null,
);

export const AgentMessageAuthorProvider = AgentMessageAuthorContext;

export function useAgentMessageAuthors(): AgentMessageAuthors | null {
  return use(AgentMessageAuthorContext);
}
