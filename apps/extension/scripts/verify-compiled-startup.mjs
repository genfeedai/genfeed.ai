import { createHash, webcrypto } from 'node:crypto';
import { readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM, VirtualConsole } from 'jsdom';

const URL_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:/i;
const QUERY_OR_HASH_PATTERN = /[?#]/;
const LEADING_SLASHES_PATTERN = /^\/+/;

const args = process.argv.slice(2);
const options = Object.fromEntries(
  args.flatMap((value, index) =>
    index % 2 === 0 ? [[value, args[index + 1]]] : [],
  ),
);
if (
  args.length !== 4 ||
  !options['--build-dir'] ||
  !options['--output'] ||
  !path.isAbsolute(options['--build-dir']) ||
  !path.isAbsolute(options['--output'])
) {
  throw new Error(
    'Require --build-dir <absolute directory> --output <absolute JSON file>.',
  );
}
const directory = await realpath(options['--build-dir']);
if (!(await stat(directory)).isDirectory())
  throw new Error('Build directory required.');
const evidence = { buildDirectory: directory, entries: [], pass: false };
const safe = (error) => String(error?.message ?? error).slice(0, 1000);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
async function localFile(reference) {
  if (
    URL_SCHEME_PATTERN.test(reference) ||
    reference.startsWith('//') ||
    reference.includes('\\')
  )
    throw new Error('Remote or unsupported script reference.');
  const pathname = decodeURIComponent(
    reference.split(QUERY_OR_HASH_PATTERN)[0],
  );
  if (pathname.split('/').includes('..'))
    throw new Error('Script traversal rejected.');
  const target = await realpath(
    path.resolve(directory, pathname.replace(LEADING_SLASHES_PATTERN, '')),
  );
  if (
    !target.startsWith(`${directory}${path.sep}`) ||
    !(await stat(target)).isFile()
  )
    throw new Error('Missing script or symlink escape.');
  return target;
}
async function probe(entry, contentScript = false) {
  const result = {
    entry,
    scripts: [],
    errors: [],
    rejections: [],
    consoleErrors: [],
    network: [],
    unexpectedNetwork: [],
    chromeCalls: [],
    unexpectedMessages: [],
    constructors: null,
    pass: false,
  };
  evidence.entries.push(result);
  let dom;
  const rejected = (reason) => result.rejections.push(safe(reason));
  process.on('unhandledRejection', rejected);
  try {
    const html = contentScript
      ? '<!doctype html><html><head></head><body><main>Offline content fixture</main></body></html>'
      : await readFile(await localFile(entry), 'utf8');
    result.htmlSha256 = hash(html);
    const fragment = JSDOM.fragment(html);
    if (contentScript) {
      const script = fragment.ownerDocument.createElement('script');
      script.setAttribute('src', entry);
      fragment.appendChild(script);
    }
    const scripts = [...fragment.querySelectorAll('script')];
    if (!scripts.length) throw new Error('No generated entry scripts.');
    const entries = [];
    for (const script of scripts) {
      if (
        script.type &&
        !['text/javascript', 'application/javascript'].includes(script.type)
      )
        throw new Error('Unexpected module or script loading.');
      if (!script.src || script.textContent.trim())
        throw new Error('Unexpected inline or missing entry script.');
      const file = await localFile(script.getAttribute('src'));
      const bytes = await readFile(file);
      result.scripts.push({
        path: path.relative(directory, file),
        sha256: hash(bytes),
      });
      entries.push(bytes);
    }
    const console = new VirtualConsole();
    console.on('jsdomError', (error) =>
      result.errors.push({ kind: 'jsdom', message: safe(error) }),
    );
    console.on('error', (...values) =>
      result.consoleErrors.push(values.map(safe).join(' ')),
    );
    dom = new JSDOM(html, {
      url: contentScript
        ? 'https://compiled-content.invalid/'
        : `https://compiled-extension.invalid/${entry}`,
      runScripts: 'outside-only',
      pretendToBeVisual: true,
      virtualConsole: console,
    });
    const w = dom.window;
    for (const name of ['Request', 'Response', 'Headers']) {
      if (typeof globalThis[name] !== 'function')
        throw new Error(`Missing verification runtime ${name} constructor.`);
      w[name] = globalThis[name];
    }
    const event = () => ({
      addListener() {},
      removeListener() {},
      hasListener: () => false,
    });
    const recorded = (method, value) =>
      result.chromeCalls.push({
        method,
        keys: value && typeof value === 'object' ? Object.keys(value) : [],
      });
    const storage = () => {
      const values = {};
      return {
        async get(keys, callback) {
          const answer =
            keys && !Array.isArray(keys) && typeof keys === 'object'
              ? { ...keys }
              : {};
          const names =
            keys == null
              ? Object.keys(values)
              : typeof keys === 'string'
                ? [keys]
                : Array.isArray(keys)
                  ? keys
                  : Object.keys(keys);
          for (const key of names) if (key in values) answer[key] = values[key];
          callback?.(answer);
          return answer;
        },
        async set(data, callback) {
          recorded('storage.set', data);
          Object.assign(values, data);
          callback?.();
        },
        async remove(keys, callback) {
          recorded('storage.remove');
          for (const key of Array.isArray(keys) ? keys : [keys])
            delete values[key];
          callback?.();
        },
        async clear(callback) {
          recorded('storage.clear');
          for (const key of Object.keys(values)) delete values[key];
          callback?.();
        },
      };
    };
    const reply = (value) => async (_options, callback) => {
      callback?.(value);
      return value;
    };
    const mutation = (method) => async (value) => {
      recorded(method, value);
      return {};
    };
    const events = (names) =>
      Object.fromEntries(names.map((name) => [name, event()]));
    const runtime = events(['onMessage', 'onConnect', 'onInstalled']);
    runtime.id = 'compiled-probe';
    runtime.getURL = (name) => `chrome-extension://compiled-probe/${name}`;
    runtime.getManifest = () => ({ version: '0.0.0' });
    runtime.sendMessage = async (message, callback) => {
      if (contentScript && message?.type === 'PLATFORM_DETECTED') {
        result.contentReady = true;
        const answer = { success: true };
        callback?.(answer);
        return answer;
      }
      result.unexpectedMessages.push(String(message?.event ?? 'unknown'));
      const answer = {
        success: false,
        error: 'Synthetic host has no background state.',
      };
      callback?.(answer);
      return answer;
    };
    runtime.connect = () => ({
      ...events(['onMessage', 'onDisconnect']),
      postMessage: mutation('runtime.postMessage'),
      disconnect() {},
    });
    w.chrome = {
      runtime,
      storage: {
        local: storage(),
        sync: storage(),
        session: storage(),
        onChanged: event(),
      },
      tabs: {
        ...events(['onActivated', 'onUpdated', 'onRemoved']),
        query: reply([]),
        create: mutation('tabs.create'),
      },
      cookies: { get: reply(null), getAll: reply([]) },
      alarms: {
        onAlarm: event(),
        create: mutation('alarms.create'),
        clear: async () => true,
      },
      windows: { WINDOW_ID_CURRENT: -2, getCurrent: reply({ id: 1 }) },
      sidePanel: { open: mutation('sidePanel.open') },
      action: {},
      identity: {},
    };
    // The UI SDK checks for paint entries before installing styles. JSDOM has no paint timeline.
    w.performance.getEntriesByType ??= () => [];
    w.matchMedia = (query) => ({
      ...event(),
      media: query,
      matches: false,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => true,
    });
    w.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    const blocked = (kind) => {
      result.unexpectedNetwork.push({ kind });
      throw new Error(`Synthetic host blocked ${kind}.`);
    };
    w.fetch = async (input, init) => {
      let target;
      if (typeof input === 'string') target = input;
      else if (input instanceof URL || input instanceof w.URL)
        target = input.href;
      else if (input instanceof Request) target = input.url;
      else throw new Error('Unsupported synthetic fetch input.');
      const url = new URL(target, w.location.href);
      const method = String(
        init?.method ?? (input instanceof Request ? input.method : 'GET'),
      ).toUpperCase();
      const request = { method, path: url.pathname };
      result.network.push(request);
      if (method === 'GET' && url.pathname.endsWith('/auth/token'))
        return new Response(JSON.stringify({ error: 'Signed out' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      if (method === 'GET' && url.pathname.endsWith('/auth/get-session'))
        return new Response('null', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      result.unexpectedNetwork.push(request);
      throw new Error('Unexpected synthetic auth path.');
    };
    w.XMLHttpRequest = class {
      constructor() {
        blocked('XHR');
      }
    };
    w.WebSocket = class {
      constructor() {
        blocked('WebSocket');
      }
    };
    w.navigator.sendBeacon = () => blocked('sendBeacon');
    w.addEventListener('error', (error) =>
      result.errors.push({
        kind: 'window',
        message: safe(error.error ?? error.message),
      }),
    );
    w.addEventListener('unhandledrejection', (error) =>
      result.rejections.push(safe(error.reason)),
    );
    for (const bytes of entries) {
      try {
        w.eval(bytes.toString('utf8'));
      } catch (error) {
        result.errors.push({ kind: 'eval', message: safe(error) });
      }
    }
    const settled = () => {
      if (contentScript) return result.contentReady === true;
      const root = w.document.getElementById('__plasmo');
      const buttons = [...(root?.querySelectorAll('button') ?? [])];
      if (entry === 'sidepanel.html')
        return buttons.some(
          (button) =>
            button.textContent.trim() === 'Sign in with Genfeed' &&
            !button.disabled &&
            button.getAttribute('aria-disabled') !== 'true',
        );
      return (
        !!root?.textContent.trim() &&
        !!root.querySelector('[role="alert"]')?.textContent.trim() &&
        ['Retry', 'Open Genfeed'].every((label) =>
          buttons.some(
            (button) =>
              button.textContent.trim() === label &&
              !button.disabled &&
              button.getAttribute('aria-disabled') !== 'true',
          ),
        )
      );
    };
    const deadline = Date.now() + 5000;
    while (!settled() && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 25));
    result.processType = typeof w.process;
    result.dom = {
      pass: settled(),
      rootText: w.document.getElementById('__plasmo')?.textContent ?? '',
      rootHtml: w.document.getElementById('__plasmo')?.outerHTML ?? '',
    };
    if (entry === 'sidepanel.html') {
      for (const name of Object.keys(w).filter((key) =>
        key.startsWith('parcelRequire'),
      )) {
        const cache = w[name]?.cache;
        for (const module of Object.values(cache ?? {})) {
          const exports = module?.exports;
          if (
            !exports ||
            !['string', 'object', 'number', 'enum'].every(
              (key) => typeof exports[key] === 'function',
            )
          )
            continue;
          const schema = exports.string();
          result.constructors = {
            parcelGlobal: name,
            string: typeof exports.string,
            object: typeof exports.object,
            number: typeof exports.number,
            enum: typeof exports.enum,
            validString: schema.safeParse('startup').success,
            invalidNumber: schema.safeParse(123).success === false,
          };
          break;
        }
        if (result.constructors) break;
      }
    }
    result.pass =
      result.dom.pass &&
      result.processType === 'undefined' &&
      (entry !== 'sidepanel.html' ||
        (!!result.constructors?.validString &&
          !!result.constructors?.invalidNumber)) &&
      !result.errors.length &&
      !result.rejections.length &&
      !result.consoleErrors.length &&
      !result.unexpectedNetwork.length &&
      !result.unexpectedMessages.length;
  } catch (error) {
    result.errors.push({ kind: 'harness', message: safe(error) });
  } finally {
    dom?.window.close();
    process.removeListener('unhandledRejection', rejected);
  }
}

async function probeBackground() {
  const manifest = JSON.parse(
    await readFile(await localFile('manifest.json'), 'utf8'),
  );
  const entry = manifest.background?.service_worker;
  const result = {
    entry: entry ?? 'background',
    kind: 'service-worker',
    errors: [],
    rejections: [],
    consoleErrors: [],
    unexpectedNetwork: [],
    registrations: [],
    chromeCalls: [],
    constructors: null,
    pass: false,
  };
  evidence.entries.push(result);
  const timers = new Set();
  const rejected = (reason) => result.rejections.push(safe(reason));
  process.on('unhandledRejection', rejected);
  try {
    if (typeof entry !== 'string') throw new Error('Missing service worker.');
    const file = await localFile(entry);
    const bytes = await readFile(file);
    result.sha256 = hash(bytes);
    const event = (name) => ({
      addListener() {
        result.registrations.push(name);
      },
      removeListener() {},
      hasListener: () => false,
    });
    const mutation = (name) => async () => {
      result.chromeCalls.push(name);
      return {};
    };
    const storage = () => ({
      async get(keys, callback) {
        const value =
          keys && typeof keys === 'object' && !Array.isArray(keys)
            ? { ...keys }
            : {};
        callback?.(value);
        return value;
      },
      async set(_value, callback) {
        callback?.();
      },
      async remove(_keys, callback) {
        callback?.();
      },
    });
    const chrome = {
      runtime: {
        id: 'compiled-probe',
        getURL: (name) => `chrome-extension://compiled-probe/${name}`,
        getManifest: () => ({ version: manifest.version }),
        onInstalled: event('runtime.onInstalled'),
        onMessage: event('runtime.onMessage'),
        sendMessage: mutation('runtime.sendMessage'),
      },
      storage: {
        local: storage(),
        session: storage(),
        sync: storage(),
        onChanged: event('storage.onChanged'),
      },
      tabs: {
        onUpdated: event('tabs.onUpdated'),
        onRemoved: event('tabs.onRemoved'),
        query: async () => [],
        create: mutation('tabs.create'),
        sendMessage: mutation('tabs.sendMessage'),
      },
      cookies: { getAll: async () => [] },
      sidePanel: {
        setPanelBehavior: mutation('sidePanel.setPanelBehavior'),
        open: mutation('sidePanel.open'),
      },
      contextMenus: {
        onClicked: event('contextMenus.onClicked'),
        removeAll: mutation('contextMenus.removeAll'),
        create: mutation('contextMenus.create'),
      },
    };
    const blocked = (kind) => {
      result.unexpectedNetwork.push({ kind });
      throw new Error(`Synthetic worker blocked ${kind}.`);
    };
    const worker = {
      chrome,
      console: Object.fromEntries(
        ['debug', 'info', 'warn', 'log', 'error'].map((level) => [
          level,
          (...values) => {
            if (level === 'error')
              result.consoleErrors.push(values.map(safe).join(' '));
          },
        ]),
      ),
      URL,
      URLSearchParams,
      Request,
      Response,
      Headers,
      AbortController,
      AbortSignal,
      TextEncoder,
      TextDecoder,
      Blob,
      File,
      FormData,
      ReadableStream,
      WritableStream,
      TransformStream,
      crypto: webcrypto,
      performance,
      atob,
      btoa,
      navigator: {
        userAgent: 'Synthetic Chromium service worker',
        language: 'en-US',
      },
      location: new URL(`chrome-extension://compiled-probe/${entry}`),
      WorkerGlobalScope: class WorkerGlobalScope {},
      ServiceWorkerGlobalScope: class ServiceWorkerGlobalScope {},
      setTimeout(callback, delay, ...args) {
        const id = setTimeout(callback, delay, ...args);
        id.unref();
        timers.add(id);
        return id;
      },
      clearTimeout,
      setInterval(callback, delay, ...args) {
        const id = setInterval(callback, delay, ...args);
        id.unref();
        timers.add(id);
        return id;
      },
      clearInterval,
      queueMicrotask,
      fetch: async () => blocked('fetch'),
      importScripts: () => blocked('importScripts'),
      WebSocket: class {
        constructor() {
          blocked('WebSocket');
        }
      },
    };
    worker.self = worker;
    const context = vm.createContext(worker);
    vm.runInContext(bytes.toString('utf8'), context, {
      filename: entry,
      timeout: 5000,
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    result.domGlobalsAbsent = vm.runInContext(
      "typeof window === 'undefined' && typeof document === 'undefined' && typeof process === 'undefined'",
      context,
    );
    for (const name of Object.keys(worker).filter((key) =>
      key.startsWith('parcelRequire'),
    )) {
      for (const module of Object.values(worker[name]?.cache ?? {})) {
        const exported = module?.exports;
        const constructors = exported?.z ?? exported;
        if (
          !['string', 'object', 'number', 'enum'].every(
            (key) => typeof constructors?.[key] === 'function',
          )
        )
          continue;
        result.constructors = {
          validString: constructors.string().safeParse('startup').success,
          invalidNumber: !constructors.string().safeParse(123).success,
        };
        break;
      }
      if (result.constructors) break;
    }
    result.pass = Boolean(
      result.domGlobalsAbsent &&
        result.constructors?.validString &&
        result.constructors?.invalidNumber &&
        [
          'runtime.onInstalled',
          'runtime.onMessage',
          'contextMenus.onClicked',
          'tabs.onUpdated',
        ].every((name) => result.registrations.includes(name)) &&
        result.chromeCalls.includes('sidePanel.setPanelBehavior') &&
        !result.rejections.length &&
        !result.consoleErrors.length &&
        !result.unexpectedNetwork.length,
    );
  } catch (error) {
    result.errors.push({ kind: 'worker-startup', message: safe(error) });
  } finally {
    for (const timer of timers) {
      clearTimeout(timer);
      clearInterval(timer);
    }
    process.removeListener('unhandledRejection', rejected);
  }
}

await probeBackground();
for (const entry of ['popup.html', 'sidepanel.html']) await probe(entry);
const manifest = JSON.parse(
  await readFile(await localFile('manifest.json'), 'utf8'),
);
const contentEntries = new Set(
  (manifest.content_scripts ?? []).flatMap((script) => script.js ?? []),
);
if (!contentEntries.size) throw new Error('Missing content script.');
for (const entry of contentEntries) await probe(entry, true);
evidence.pass = evidence.entries.every((entry) => entry.pass);
await writeFile(options['--output'], `${JSON.stringify(evidence, null, 2)}\n`);
console.log(
  JSON.stringify(
    {
      pass: evidence.pass,
      entries: evidence.entries.map(
        ({ entry, pass, errors, dom, constructors, unexpectedNetwork }) => ({
          entry,
          pass,
          errors,
          rendered: dom?.pass,
          constructors,
          unexpectedNetwork,
        }),
      ),
    },
    null,
    2,
  ),
);
process.exitCode = evidence.pass ? 0 : 1;
