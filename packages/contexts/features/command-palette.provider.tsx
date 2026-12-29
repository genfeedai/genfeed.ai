'use client';

import type {
  ICommand,
  ICommandPaletteContext,
  ICommandPaletteProviderProps,
  ICommandPaletteState,
} from '@genfeedai/contracts/interfaces/ui/command-palette.interface';
import { CommandPaletteService } from '@genfeedai/services/core/command-palette.service';
import { logger } from '@genfeedai/services/core/logger.service';
import {
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { CommandPaletteContext } from './command-palette.context';

export function CommandPaletteProvider({
  children,
  onOpen,
}: ICommandPaletteProviderProps): ReactElement {
  const [state, setState] = useState<ICommandPaletteState>(() => ({
    commands: CommandPaletteService.getAllCommands(),
    filteredCommands: CommandPaletteService.getAllCommands(),
    isOpen: false,
    query: '',
    recentCommands: CommandPaletteService.getRecentCommands(),
    selectedIndex: 0,
  }));
  const stateRef = useRef(state);
  stateRef.current = state;
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  // use-effect-audit: ignore subscribes to the command registry service
  useEffect(() => {
    const refreshCommands = (): void => {
      setState((prev) => ({
        ...prev,
        commands: CommandPaletteService.getAllCommands(),
        filteredCommands: CommandPaletteService.searchCommands(prev.query),
        selectedIndex: 0,
      }));
    };
    const unsubscribe =
      CommandPaletteService.subscribeRegistry(refreshCommands);
    refreshCommands();
    return unsubscribe;
  }, []);

  const getClosedState = useCallback(
    (): Partial<ICommandPaletteState> => ({
      isOpen: false,
      query: '',
      selectedIndex: 0,
    }),
    [],
  );

  const toggle = useCallback(() => {
    if (onOpenRef.current) {
      onOpenRef.current();
      return;
    }
    setState((prev) => {
      if (prev.isOpen) {
        logger.info('Command palette closed');
        return { ...prev, ...getClosedState() };
      }
      logger.info('Command palette opened');
      return {
        ...prev,
        filteredCommands: CommandPaletteService.getAllCommands(),
        isOpen: true,
        query: '',
        selectedIndex: 0,
      };
    });
  }, [getClosedState]);

  const selectNext = useCallback(() => {
    setState((prev) => ({
      ...prev,
      selectedIndex:
        prev.selectedIndex < prev.filteredCommands.length - 1
          ? prev.selectedIndex + 1
          : 0,
    }));
  }, []);

  const selectPrevious = useCallback(() => {
    setState((prev) => ({
      ...prev,
      selectedIndex:
        prev.selectedIndex > 0
          ? prev.selectedIndex - 1
          : prev.filteredCommands.length - 1,
    }));
  }, []);

  const executeCommand = useCallback(
    async (commandId: string) => {
      try {
        await CommandPaletteService.executeCommand(commandId);
        const recentCommands = CommandPaletteService.getRecentCommands();
        setState((prev) => ({
          ...prev,
          ...getClosedState(),
          recentCommands,
        }));
      } catch (error) {
        logger.error('Failed to execute command', { commandId, error });
      }
    },
    [getClosedState],
  );

  // use-effect-audit: ignore subscribes to window keydown for the palette shortcuts
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      const currentState = stateRef.current;

      if ((event.metaKey || event.ctrlKey) && event.key === 'k') {
        event.preventDefault();
        toggle();
      }

      if (event.key === 'Escape' && currentState.isOpen) {
        setState((prev) => ({ ...prev, ...getClosedState() }));
        logger.info('Command palette closed');
      }

      if (currentState.isOpen) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          selectNext();
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          selectPrevious();
        } else if (
          event.key === 'Enter' &&
          currentState.filteredCommands.length > 0
        ) {
          event.preventDefault();
          const selectedCommand =
            currentState.filteredCommands[currentState.selectedIndex];
          if (selectedCommand) {
            executeCommand(selectedCommand.id);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggle, selectNext, selectPrevious, executeCommand, getClosedState]);

  const open = useCallback(() => {
    if (onOpenRef.current) {
      onOpenRef.current();
      return;
    }
    setState((prev) => ({
      ...prev,
      filteredCommands: CommandPaletteService.getAllCommands(),
      isOpen: true,
      query: '',
      selectedIndex: 0,
    }));
    logger.info('Command palette opened');
  }, []);

  const close = useCallback(() => {
    setState((prev) => ({ ...prev, ...getClosedState() }));
    logger.info('Command palette closed');
  }, [getClosedState]);

  const setQuery = useCallback((query: string) => {
    const filteredCommands = CommandPaletteService.searchCommands(query);
    setState((prev) => ({
      ...prev,
      filteredCommands,
      query,
      selectedIndex: 0,
    }));
  }, []);

  const registerCommands = useCallback((commands: readonly ICommand[]) => {
    return CommandPaletteService.registerCommands(commands);
  }, []);

  const unregisterCommands = useCallback((commandIds: readonly string[]) => {
    CommandPaletteService.unregisterCommands(commandIds);
  }, []);

  const value = useMemo<ICommandPaletteContext>(
    () => ({
      close,
      executeCommand,
      open,
      registerCommands,
      selectNext,
      selectPrevious,
      setQuery,
      state,
      toggle,
      unregisterCommands,
    }),
    [
      close,
      executeCommand,
      open,
      registerCommands,
      selectNext,
      selectPrevious,
      setQuery,
      state,
      toggle,
      unregisterCommands,
    ],
  );

  return (
    <CommandPaletteContext.Provider value={value}>
      {children}
    </CommandPaletteContext.Provider>
  );
}
