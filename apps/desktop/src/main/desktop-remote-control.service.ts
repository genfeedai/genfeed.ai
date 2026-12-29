import { AGENT_DEVICE_CHECK_IN_MS } from '@genfeedai/contracts/constants/agent-device.constant';
import { AGENT_DEVICE_REMOVED_CODE } from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import type {
  IDesktopCliAgentTurnHandle,
  IDesktopRemoteControlState,
} from '@genfeedai/contracts/desktop';
import type {
  IAgentDeviceCheckIn,
  IAgentRemoteControlSession,
  IAgentRemoteControlSessionInput,
  IAgentRemoteMessage,
} from '@genfeedai/contracts/interfaces/ai/agent-device.interface';
import type { DesktopCliAgentTurnQuestions } from './cli-agent-runtime.service';
import { DesktopCloudResponseError } from './cloud.service';
import type { DesktopDevice } from './desktop-device.service';
import {
  DesktopRemotePermissions,
  type DesktopRemotePermissionsClient,
  type DesktopRemotePermissionsOptions,
} from './desktop-remote-permissions';
import type { DesktopKeyValueStore } from './store.service';

const ACCOUNT_KEY = 'agentRemoteControlAccount';
const FOLDERS_KEY = 'agentThreadFolders';
/** Folders are remembered for this many of the latest conversations. */
const MAX_FOLDERS = 200;
const RETRY_MS = 15_000;
/** How long signing out waits for the server to hear about it. */
const TURN_OFF_WAIT_MS = 3_000;
/** A credential is replaced this long before it runs out. */
const RENEW_BEFORE_MS = 60_000;

type OpenSession = Extract<IAgentRemoteControlSession, { isOn: true }>;

interface DesktopRemoteControlClient extends DesktopRemotePermissionsClient {
  checkInDevice(credential: string): Promise<IAgentDeviceCheckIn>;
  openRemoteControl(
    input: IAgentRemoteControlSessionInput,
  ): Promise<IAgentRemoteControlSession>;
  refuseRemoteMessage(threadId: string, turnId: string): Promise<void>;
  turnOffRemoteControl(deviceId: string): Promise<void>;
}

export interface DesktopRemoteControlOptions {
  /** Asks at this computer about a turn another client started. */
  askPermissionHere: DesktopRemotePermissionsOptions['askHere'];
  checkInMs?: number;
  cloud: DesktopRemoteControlClient;
  /** Asks at this computer before its first message can come in. */
  confirmTurnOn: () => Promise<boolean>;
  /** The signed-in account on the selected server. Null while signed out. */
  getAccount: () => string | null;
  getDevice: () => Promise<DesktopDevice>;
  /** The project folders the member allowed at this computer. */
  listApprovedFolders: () => Promise<string[]>;
  log: (level: 'error' | 'info', message: string) => void;
  /** The member took this computer off their list. */
  onDeviceRemoved: () => Promise<void>;
  onStateChanged: (state: IDesktopRemoteControlState) => void;
  respondPermission: DesktopRemotePermissionsOptions['respond'];
  startTurn: (
    request: unknown,
    questions: DesktopCliAgentTurnQuestions,
  ) => Promise<IDesktopCliAgentTurnHandle>;
  store: DesktopKeyValueStore;
}

/**
 * Lets the member's other clients send messages to this computer (#14336).
 *
 * The switch is kept here, for one account, and only a native question at this
 * computer turns it on, so neither the server nor the page can. While it is on,
 * Desktop asks the server for messages; no port is opened. A message runs as
 * the member's own would, except that nobody may be here: a folder that was not
 * allowed at this computer before is refused, and what the agent asks on the
 * way is asked on the member's other clients too.
 */
export class DesktopRemoteControlService {
  readonly permissions: DesktopRemotePermissions;
  private session: OpenSession | null = null;
  private timer: NodeJS.Timeout | null = null;
  /** Rises when the loop starts or stops, so an older one ends by itself. */
  private generation = 0;
  private folderWrites: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: DesktopRemoteControlOptions) {
    this.permissions = new DesktopRemotePermissions({
      askHere: options.askPermissionHere,
      cloud: options.cloud,
      getCredential: () => this.session?.credential ?? null,
      log: options.log,
      respond: options.respondPermission,
    });
  }

  async getState(): Promise<IDesktopRemoteControlState> {
    const account = this.options.getAccount();
    return {
      isOn:
        account !== null &&
        (await this.options.store.getValue(ACCOUNT_KEY)) === account,
    };
  }

  async setOn(isOn: boolean): Promise<IDesktopRemoteControlState> {
    const account = this.options.getAccount();
    if (isOn && account && !(await this.getState()).isOn) {
      if (await this.options.confirmTurnOn()) {
        const session = await this.options.cloud
          .openRemoteControl({
            ...(await this.options.getDevice()),
            isTurningOn: true,
          })
          .catch(async (error: unknown) => {
            if (
              error instanceof DesktopCloudResponseError &&
              error.code === AGENT_DEVICE_REMOVED_CODE
            ) {
              await this.options.onDeviceRemoved();
            }
            throw error;
          });
        if (session.isOn && this.options.getAccount() === account) {
          await this.options.store.setValue(ACCOUNT_KEY, account);
          this.start(session);
        }
      }
    } else if (!isOn) {
      await this.turnOff();
    }
    return this.getState();
  }

  /** Follows sign-in, sign-out and account changes. */
  async sync(): Promise<void> {
    this.stop();
    if ((await this.getState()).isOn) this.start(null);
  }

  /** Off here first, then on the server, which may be out of reach. */
  async turnOff(): Promise<void> {
    if (!(await this.getState()).isOn) return;
    const known = this.session;
    this.stop();
    await this.options.store.deleteValue(ACCOUNT_KEY);
    let waited: NodeJS.Timeout | undefined;
    await Promise.race([
      this.turnOffOnServer(known).catch(() =>
        this.options.log(
          'info',
          'remote control was turned off without the server',
        ),
      ),
      new Promise<void>((resolve) => {
        waited = setTimeout(resolve, TURN_OFF_WAIT_MS);
      }),
    ]);
    clearTimeout(waited);
  }

  private async turnOffOnServer(known: OpenSession | null): Promise<void> {
    const { cloud, getDevice } = this.options;
    const session =
      known ??
      (await cloud.openRemoteControl({
        ...(await getDevice()),
        isTurningOn: false,
      }));
    if (session.isOn) await cloud.turnOffRemoteControl(session.deviceId);
  }

  dispose(): void {
    this.stop();
  }

  /** A message from elsewhere works in the folder last used for its thread. */
  rememberFolder(threadId: string, folder: string | null): Promise<void> {
    const write = this.folderWrites.then(async () => {
      const folders = (await this.readFolders()).filter(
        ([id]) => id !== threadId,
      );
      if (folder) folders.push([threadId, folder]);
      await this.options.store.setValue(
        FOLDERS_KEY,
        JSON.stringify(Object.fromEntries(folders.slice(-MAX_FOLDERS))),
      );
    });
    this.folderWrites = write.catch(() => undefined);
    return write;
  }

  private start(session: OpenSession | null): void {
    this.stop();
    this.session = session;
    this.schedule(this.generation, 0);
  }

  private stop(): void {
    this.generation += 1;
    this.session = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(generation: number, delay: number): void {
    if (generation !== this.generation) return;
    this.timer = setTimeout(() => {
      void this.checkIn(generation).then(
        (next) => this.schedule(generation, next),
        () => this.schedule(generation, RETRY_MS),
      );
    }, delay);
  }

  /** One round. Returns how long to wait before the next one. */
  private async checkIn(generation: number): Promise<number> {
    const { checkInMs = AGENT_DEVICE_CHECK_IN_MS, cloud } = this.options;
    if (
      !this.session ||
      Date.parse(this.session.expiresAt) - Date.now() < RENEW_BEFORE_MS
    ) {
      const session = await cloud.openRemoteControl({
        ...(await this.options.getDevice()),
        isTurningOn: false,
      });
      if (generation !== this.generation) return 0;
      if (!session.isOn) {
        this.stop();
        await this.options.store.deleteValue(ACCOUNT_KEY);
        this.options.onStateChanged({ isOn: false });
        return 0;
      }
      this.session = session;
    }
    const { isAccepted, messages, permissionAnswers } =
      await cloud.checkInDevice(this.session.credential);
    if (generation !== this.generation) return 0;
    if (!isAccepted) {
      this.session = null;
      return checkInMs;
    }
    void this.permissions.answer(permissionAnswers ?? []);
    void this.permissions.send();
    for (const message of messages) void this.run(message);
    return checkInMs;
  }

  private async run(message: IAgentRemoteMessage): Promise<void> {
    const { cloud, listApprovedFolders, log, startTurn } = this.options;
    const { threadId, turnId } = message;
    try {
      const folder = (await this.readFolders()).find(
        ([id]) => id === threadId,
      )?.[1];
      await startTurn(
        {
          ...(message.model ? { model: message.model } : {}),
          prompt: message.message,
          runtimeKey: message.runtimeKey,
          threadId,
          turnId,
          ...(folder ? { workspaceFolder: folder } : {}),
        },
        {
          confirmContinueHere: async () => false,
          confirmWorkspaceFolder: async (requested) =>
            (await listApprovedFolders()).includes(requested),
        },
      );
    } catch {
      log(
        'error',
        `a message from another client did not start turn=${turnId}`,
      );
      await cloud.refuseRemoteMessage(threadId, turnId).catch(() => undefined);
    }
  }

  private async readFolders(): Promise<Array<[string, string]>> {
    try {
      const folders: unknown = JSON.parse(
        (await this.options.store.getValue(FOLDERS_KEY)) ?? '{}',
      );
      return isRecord(folders)
        ? Object.entries(folders).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string',
          )
        : [];
    } catch {
      return [];
    }
  }
}
