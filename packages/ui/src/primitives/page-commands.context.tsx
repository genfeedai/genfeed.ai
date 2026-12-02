'use client';

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useId,
  useRef,
  useSyncExternalStore,
} from 'react';

/**
 * An action the current page offers, shown at the top of the command palette
 * while the page is mounted.
 */
interface PageCommandBase {
  id: string;
  label: string;
  icon?: ReactNode;
  keywords?: string[];
}

/** Runs in place (open a dialog, mark as read). */
interface PageCommandAction extends PageCommandBase {
  run: () => void;
  href?: undefined;
  isExternal?: undefined;
}

/** Goes somewhere. The shell navigates, so the page needs no router. */
interface PageCommandLink extends PageCommandBase {
  href: string;
  isExternal?: boolean;
  run?: undefined;
}

export type PageCommand = PageCommandAction | PageCommandLink;

/**
 * The shell's side of page commands. `register` returns the function that
 * takes the commands back out. `null` means the shell has no command palette
 * (console, marketplace, Storybook), so pages register nothing.
 */
export interface PageCommandsValue {
  register: (commands: PageCommand[]) => () => void;
}

export const PageCommandsContext = createContext<PageCommandsValue | null>(
  null,
);

/**
 * Offer these actions in the command palette while the calling component is
 * mounted. Ids only need to be unique inside the call: two mounted callers
 * may use the same ids.
 *
 * `run` may change on every render; the palette always calls the latest one.
 * Commands are registered again only when an id, label or keyword changes.
 */
export function usePageCommands(commands: readonly PageCommand[]): void {
  const value = useContext(PageCommandsContext);
  const instanceId = useId();
  const latest = useRef(commands);
  latest.current = commands;
  const signature = JSON.stringify(
    commands.map(({ id, keywords, label }) => [id, label, keywords]),
  );

  // The palette's registry is an external store, so the commands are a
  // subscription: React subscribes on mount, resubscribes when the commands
  // change and unsubscribes on unmount. The snapshot is always the same.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the signature is the change key; the handlers are read through the ref
  const subscribe = useCallback(() => {
    if (!value || latest.current.length === 0) {
      return noop;
    }

    return value.register(
      latest.current.map((command, index): PageCommand => {
        const id = `${instanceId}:${command.id}`;

        return command.href !== undefined
          ? { ...command, id }
          : { ...command, id, run: () => latest.current[index]?.run?.() };
      }),
    );
  }, [instanceId, signature, value]);

  useSyncExternalStore(subscribe, getNoSnapshot, getNoSnapshot);
}

function noop(): void {}

function getNoSnapshot(): null {
  return null;
}
