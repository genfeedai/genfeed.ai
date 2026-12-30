import { AgentThreadOwnerFilter } from '@genfeedai/contracts';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type ThreadRowSize = 'compact' | 'large';

export interface ThreadListSettings {
  owner: AgentThreadOwnerFilter;
  /** Kept on this phone, as the web keeps it per device. */
  rowSize: ThreadRowSize;
  /** Working threads to keep out of the way until they finish. */
  snoozed: ReadonlySet<string>;
}

const ROW_SIZE_KEY = 'genfeed.thread-row-size';

/** The thread list's choices. They outlive the list, which closes per thread. */
class ThreadListSettingsStore {
  private isRead = false;
  private readonly listeners = new Set<() => void>();
  private settings: ThreadListSettings = {
    owner: AgentThreadOwnerFilter.ALL,
    rowSize: 'large',
    snoozed: new Set(),
  };

  readonly getSnapshot = (): ThreadListSettings => this.settings;

  readonly subscribe = (onChange: () => void): (() => void) => {
    this.listeners.add(onChange);
    if (!this.isRead) void this.readRowSize();
    return () => this.listeners.delete(onChange);
  };

  setOwner(owner: AgentThreadOwnerFilter): void {
    this.set({ owner });
  }

  setRowSize(rowSize: ThreadRowSize): void {
    this.isRead = true;
    this.set({ rowSize });
    void AsyncStorage.setItem(ROW_SIZE_KEY, rowSize).catch(() => undefined);
  }

  setSnoozed(threadId: string, isSnoozed: boolean): void {
    const snoozed = new Set(this.settings.snoozed);
    if (isSnoozed) snoozed.add(threadId);
    else snoozed.delete(threadId);
    this.set({ snoozed });
  }

  /** A thread that finished comes back, and its next run is not snoozed. */
  wake(finishedIds: string[]): void {
    const snoozed = new Set(this.settings.snoozed);
    for (const id of finishedIds) snoozed.delete(id);
    if (snoozed.size !== this.settings.snoozed.size) this.set({ snoozed });
  }

  private async readRowSize(): Promise<void> {
    const stored = await AsyncStorage.getItem(ROW_SIZE_KEY).catch(() => null);
    // A choice made meanwhile is newer than the stored one.
    if (this.isRead) return;
    this.isRead = true;
    if (stored === 'compact') this.set({ rowSize: stored });
  }

  private set(change: Partial<ThreadListSettings>): void {
    this.settings = { ...this.settings, ...change };
    for (const listener of this.listeners) listener();
  }
}

export const threadListSettings = new ThreadListSettingsStore();
