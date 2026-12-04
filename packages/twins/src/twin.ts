import {
  createEmulator,
  defineEmulator,
  type EmulatorContext,
  type EmulatorDefinition,
  type SeedConfig,
  type ServiceName,
} from 'emulate';

/** Status a twin answers with for a path it has no route for. */
export const UNROUTED_STATUS = 599;

export interface TwinRuntime {
  readonly url: string;
  reset(): Promise<void>;
  state(): unknown;
  close(): Promise<void>;
}

export interface Twin {
  readonly name: string;
  /** Provider hostnames this twin answers. `*.example.com` matches any subdomain. */
  readonly hosts: readonly string[];
  start(): Promise<TwinRuntime>;
}

export interface DefineTwinOptions<State extends object> {
  name: string;
  hosts: readonly string[];
  state: () => State;
  routes: (context: EmulatorContext<State>) => void;
}

export interface BuiltInTwinOptions {
  name: string;
  hosts: readonly string[];
  /** One of the services `emulate` ships. */
  service: ServiceName;
  seed?: SeedConfig;
}

const HOST_PATTERN = /^(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u;

function assertHosts(name: string, hosts: readonly string[]): void {
  if (hosts.length === 0) {
    throw new Error(`Twin "${name}" must serve at least one host.`);
  }
  for (const host of hosts) {
    if (!HOST_PATTERN.test(host)) {
      throw new Error(
        `Twin "${name}" has an invalid host "${host}". Use a lowercase hostname without scheme or port, or "*.domain".`,
      );
    }
  }
}

/**
 * A twin written here: stateful routes on top of an `emulate` custom emulator.
 * A request that no route answers returns 599, so a missing endpoint is never
 * mistaken for a missing resource. A route that returns 404 itself keeps it.
 */
export function defineTwin<State extends object>(
  options: DefineTwinOptions<State>,
): Twin {
  assertHosts(options.name, options.hosts);
  const definition: EmulatorDefinition<State> = defineEmulator({
    name: options.name,
    state: options.state,
    setup(context) {
      options.routes(context);
      context.app.notFound((c) =>
        c.json(
          {
            error: 'twin_route_not_implemented',
            method: c.req.method,
            path: c.req.path,
            twin: options.name,
          },
          UNROUTED_STATUS,
        ),
      );
    },
  });
  return {
    hosts: options.hosts,
    name: options.name,
    async start() {
      const emulator = await createEmulator({ port: 0, service: definition });
      return {
        close: () => emulator.close(),
        reset: () => emulator.reset(),
        state: () => emulator.snapshot().state,
        url: emulator.url,
      };
    },
  };
}

/**
 * A twin that `emulate` already ships (Stripe, Resend, Slack, S3, ...). Its own
 * routes decide what is unrouted, so the 599 rule applies to written twins only.
 */
export function defineBuiltInTwin(options: BuiltInTwinOptions): Twin {
  assertHosts(options.name, options.hosts);
  return {
    hosts: options.hosts,
    name: options.name,
    async start() {
      const emulator = await createEmulator({
        port: 0,
        seed: options.seed,
        service: options.service,
      });
      return {
        close: () => emulator.close(),
        reset: async () => {
          emulator.reset();
        },
        state: () => undefined,
        url: emulator.url,
      };
    },
  };
}
