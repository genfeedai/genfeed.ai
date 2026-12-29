type PostHogProperties = Record<string, unknown>;

export interface FakePostHogEvent {
  app?: unknown;
  event: string;
  /** The organization group the event is counted under, if any. */
  organization: string | null;
  /** The identified person, or `null` for an anonymous visitor. */
  person: string | null;
}

/**
 * `posthog-js` as the browser holds it: an identity and groups that persist
 * until they are cleared, stamped on every captured event. Specs run the real
 * analytics client over it and read what PostHog would have received.
 */
export function createFakePostHog() {
  const state = {
    /** Which anonymous visitor this browser is; a reset starts a new one. */
    anonymousVisitor: 1,
    events: [] as FakePostHogEvent[],
    groups: {} as Record<string, string>,
    person: null as string | null,
    /** Person properties PostHog stores, by person id. */
    persons: {} as Record<string, PostHogProperties>,
  };
  const client = {
    capture: (event: string, properties: PostHogProperties = {}) => {
      state.events.push({
        app: properties.app,
        event,
        organization: state.groups.organization ?? null,
        person: state.person,
      });
    },
    get_property: (key: string) =>
      key === '$user_id' ? (state.person ?? undefined) : undefined,
    getGroups: () => state.groups,
    group: (type: string, id: string) => {
      state.groups = { ...state.groups, [type]: id };
    },
    identify: (
      id: string,
      set: PostHogProperties = {},
      setOnce: PostHogProperties = {},
    ) => {
      state.person = id;
      state.persons[id] = { ...setOnce, ...state.persons[id], ...set };
    },
    init: (_key: string, options: { loaded: (client: unknown) => void }) =>
      options.loaded(client),
    reset: () => {
      state.anonymousVisitor += 1;
      state.person = null;
      state.groups = {};
    },
    resetGroups: () => {
      state.groups = {};
    },
  };

  return {
    client,
    /** What an earlier page of this browser left behind. */
    restore: (
      previous: { organization?: string; person?: string } = {},
    ): void => {
      state.anonymousVisitor = 1;
      state.events = [];
      state.persons = {};
      state.person = previous.person ?? null;
      state.groups = previous.organization
        ? { organization: previous.organization }
        : {};
    },
    state,
  };
}
