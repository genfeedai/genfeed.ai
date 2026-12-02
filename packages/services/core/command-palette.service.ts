/**
 * Command Palette Service
 * Manages command registration, search, and execution
 */

import type { ICommand } from '@genfeedai/contracts/interfaces/ui/command-palette.interface';
import { logger } from '@services/core/logger.service';

/**
 * The commands of the page the user is on come first, in the order they were
 * ranked. Everything else keeps its order after them.
 */
function pageCommandsFirst(commands: ICommand[]): ICommand[] {
  return [
    ...commands.filter((command) => command.category === 'page'),
    ...commands.filter((command) => command.category !== 'page'),
  ];
}

class CommandPaletteServiceClass {
  private commands: Map<string, ICommand> = new Map();
  private readonly registryListeners = new Set<() => void>();
  private recentCommands: string[] = [];
  private readonly maxRecentCommands = 10;
  private readonly storageKey = 'command-palette-recent';

  constructor() {
    this.loadRecentCommands();
  }

  subscribeRegistry(listener: () => void): () => void {
    this.registryListeners.add(listener);
    return () => {
      this.registryListeners.delete(listener);
    };
  }

  private notifyRegistryChanged(): void {
    for (const listener of this.registryListeners) listener();
  }

  /**
   * Register commands.
   *
   * Returns the ids that were actually added (already-registered ids are
   * skipped) so callers can unregister exactly what they own on cleanup.
   */
  registerCommands(commands: readonly ICommand[]): string[] {
    const registeredIds: string[] = [];
    const skippedIds: string[] = [];

    for (const next of commands) {
      if (this.commands.has(next.id)) {
        skippedIds.push(next.id);
        continue;
      }

      this.commands.set(next.id, next);
      registeredIds.push(next.id);
    }

    if (registeredIds.length > 0) {
      logger.debug('Commands registered', {
        commandIds: registeredIds,
        count: registeredIds.length,
      });
    }

    if (skippedIds.length > 0) {
      logger.warn('Commands already registered', {
        commandIds: skippedIds,
        count: skippedIds.length,
      });
    }

    if (registeredIds.length > 0) this.notifyRegistryChanged();

    return registeredIds;
  }

  /**
   * Unregister command ids. Missing ids are a no-op.
   */
  unregisterCommands(commandIds: readonly string[]): void {
    const removedIds: string[] = [];
    const missingIds: string[] = [];

    for (const id of commandIds) {
      if (this.commands.delete(id)) {
        removedIds.push(id);
      } else {
        missingIds.push(id);
      }
    }

    if (removedIds.length > 0) {
      logger.debug('Commands unregistered', {
        commandIds: removedIds,
        count: removedIds.length,
      });
    }

    if (missingIds.length > 0) {
      logger.debug('Commands not found for unregistration', {
        commandIds: missingIds,
        count: missingIds.length,
      });
    }

    if (removedIds.length > 0) this.notifyRegistryChanged();
  }

  /**
   * Check if command passes its condition
   */
  private passesCondition(command: ICommand): boolean {
    return !command.condition || command.condition();
  }

  /**
   * Get all registered commands
   */
  getAllCommands(): ICommand[] {
    return pageCommandsFirst(
      Array.from(this.commands.values()).filter((command) =>
        this.passesCondition(command),
      ),
    );
  }

  /**
   * Search commands by query
   */
  searchCommands(query: string): ICommand[] {
    const normalizedQuery = query.toLowerCase().trim();

    if (!normalizedQuery) {
      return this.getAllCommands();
    }

    const allCommands = this.getAllCommands();
    const scored = allCommands.map((command) => ({
      command,
      score: this.calculateScore(command, normalizedQuery),
    }));

    return pageCommandsFirst(
      scored
        .filter((item) => item.score > 0)
        .sort((a, b) => {
          // Sort by score, then by priority
          if (a.score !== b.score) {
            return b.score - a.score;
          }
          const aPriority = a.command.priority || 0;
          const bPriority = b.command.priority || 0;
          return bPriority - aPriority;
        })
        .map((item) => item.command),
    );
  }

  /**
   * Calculate relevance score for a command
   */
  private calculateScore(command: ICommand, query: string): number {
    let score = 0;
    const label = command.label.toLowerCase();
    const description = command.description?.toLowerCase() || '';
    const keywords =
      command.keywords?.map((k: string) => k.toLowerCase()) || [];

    // Exact match
    if (label === query) {
      score += 100;
    }

    if (label.startsWith(query)) {
      score += 50;
    }

    // Contains query
    if (label.includes(query)) {
      score += 25;
    }

    // Description match
    if (description.includes(query)) {
      score += 15;
    }

    // Keyword match
    keywords.forEach((keyword: string) => {
      if (keyword.includes(query)) {
        score += 10;
      }
    });

    // Fuzzy match for each word
    const words = query.split(' ');
    words.forEach((word) => {
      if (word.length < 2) {
        return;
      }

      if (label.includes(word)) {
        score += 5;
      }
      if (description.includes(word)) {
        score += 2;
      }
    });

    // Priority ranks matching commands; it must not create a search match.
    if (score > 0 && command.priority) {
      score += command.priority;
    }

    return score;
  }

  /**
   * Execute a command
   */
  async executeCommand(commandId: string): Promise<void> {
    const command = this.commands.get(commandId);

    if (!command) {
      logger.error('Command not found', { commandId });
      throw new Error(`Command not found: ${commandId}`);
    }

    if (command.condition && !command.condition()) {
      return logger.error('Command condition not met', { commandId });
    }

    try {
      await command.action();
      this.addToRecentCommands(commandId);
      logger.info('Command executed', { commandId });
    } catch (error) {
      logger.error('Command execution failed', { commandId, error });
      throw error;
    }
  }

  /**
   * Add command to recent commands
   */
  private addToRecentCommands(commandId: string): void {
    // Remove if already exists
    this.recentCommands = this.recentCommands.filter((id) => id !== commandId);

    // Add to beginning
    this.recentCommands.unshift(commandId);

    // Limit size
    if (this.recentCommands.length > this.maxRecentCommands) {
      this.recentCommands = this.recentCommands.slice(
        0,
        this.maxRecentCommands,
      );
    }

    this.saveRecentCommands();
  }

  /**
   * Get recent commands
   */
  getRecentCommands(): string[] {
    return this.recentCommands;
  }

  /**
   * Get recent commands as command objects
   */
  getRecentCommandsObjects(): ICommand[] {
    return this.recentCommands
      .map((id) => this.commands.get(id))
      .filter((cmd): cmd is ICommand => cmd !== undefined)
      .filter((cmd) => this.passesCondition(cmd));
  }

  /**
   * Clear recent commands
   */
  clearRecentCommands(): void {
    this.recentCommands = [];
    this.saveRecentCommands();
  }

  /**
   * Save recent commands to localStorage
   */
  private saveRecentCommands(): void {
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem(
          this.storageKey,
          JSON.stringify(this.recentCommands),
        );
      }
    } catch (error) {
      logger.error('Failed to save recent commands', { error });
    }
  }

  /**
   * Load recent commands from localStorage
   */
  private loadRecentCommands(): void {
    try {
      if (typeof window !== 'undefined') {
        const stored = localStorage.getItem(this.storageKey);
        if (stored) {
          this.recentCommands = JSON.parse(stored);
        }
      }
    } catch (error) {
      logger.error('Failed to load recent commands', { error });
      this.recentCommands = [];
    }
  }

  /**
   * Clear all commands
   */
  clearCommands(): void {
    const hadCommands = this.commands.size > 0;
    this.commands.clear();
    if (hadCommands) this.notifyRegistryChanged();
    logger.debug('All commands cleared');
  }

  /**
   * Get command count
   */
  getCommandCount(): number {
    return this.commands.size;
  }
}

export const CommandPaletteService = new CommandPaletteServiceClass();
