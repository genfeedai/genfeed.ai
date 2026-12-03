import { createContext, useContext } from 'react';

/**
 * How a creative app's projects list tells its workspace that the brand has no
 * projects at all, so the New pane can take the whole page. A list that is not
 * inside a workspace reports to nobody.
 */
export const CreativeProjectsStateContext = createContext<
  ((hasNoProjects: boolean) => void) | null
>(null);

export function useCreativeProjectsState(): (hasNoProjects: boolean) => void {
  return useContext(CreativeProjectsStateContext) ?? NOOP;
}

function NOOP(): void {}
