import type { DesktopKeyValueStore } from './store.service';

const APPROVED_FOLDERS_KEY = 'workspaceAgentFolders';

/**
 * The project folders the user has allowed the agent to work in. A folder is
 * asked about natively the first time it is used and remembered after that;
 * the renderer can name a folder but cannot approve one.
 */
export class DesktopWorkspaceAgentApprovalService {
  /** Every read-modify-write runs here, so two folders never overwrite each other. */
  private writes: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: DesktopKeyValueStore,
    private readonly ask: (folder: string) => Promise<boolean>,
  ) {}

  /** `folder` is already a real path (see `resolveWorkspaceAgentFolder`). */
  async confirm(folder: string): Promise<boolean> {
    if ((await this.readApproved()).includes(folder)) {
      return true;
    }

    if (!(await this.ask(folder))) {
      return false;
    }

    await this.update((approved) =>
      approved.includes(folder) ? approved : [...approved, folder],
    );
    return true;
  }

  async revoke(folder: string): Promise<void> {
    await this.update((approved) =>
      approved.filter((entry) => entry !== folder),
    );
  }

  async list(): Promise<string[]> {
    return this.readApproved();
  }

  private update(change: (approved: string[]) => string[]): Promise<void> {
    const run = this.writes.then(async () => {
      const approved = await this.readApproved();
      await this.store.setValue(
        APPROVED_FOLDERS_KEY,
        JSON.stringify(change(approved)),
      );
    });
    this.writes = run.catch(() => undefined);
    return run;
  }

  private async readApproved(): Promise<string[]> {
    const raw = await this.store.getValue(APPROVED_FOLDERS_KEY);
    if (!raw) {
      return [];
    }

    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((entry): entry is string => typeof entry === 'string')
        : [];
    } catch {
      return [];
    }
  }
}
