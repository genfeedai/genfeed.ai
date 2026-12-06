import { afterEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildWorkspaceAgentEnvironment,
  buildWorkspaceAgentPromptRule,
  buildWorkspaceAgentSettings,
  isWorkspaceAgentPlatformSupported,
  resolveWorkspaceAgentFolder,
  resolveWorkspaceAgentPath,
  WorkspaceAgentError,
} from './workspace-agent.util';

const temporaryDirectories: string[] = [];

function makeHome(): string {
  const home = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'genfeed-ws-home-')),
  );
  temporaryDirectories.push(home);
  return home;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { force: true, recursive: true });
  }
});

describe('resolveWorkspaceAgentFolder', () => {
  it('returns the real path of a project folder in the home directory', () => {
    const home = makeHome();
    const project = path.join(home, 'projects', 'launch');
    fs.mkdirSync(project, { recursive: true });
    const link = path.join(home, 'link');
    fs.symlinkSync(project, link);

    expect(resolveWorkspaceAgentFolder(link, { homeDir: home })).toBe(project);
  });

  it.each([
    ['empty', ''],
    ['relative', 'projects/launch'],
    ['a number', 5],
    ['a path with a null byte', '/tmp/a\0b'],
  ])('refuses %s', (_label, value) => {
    expect(() =>
      resolveWorkspaceAgentFolder(value, { homeDir: makeHome() }),
    ).toThrow(WorkspaceAgentError);
  });

  it('refuses a missing folder and a file', () => {
    const home = makeHome();
    const file = path.join(home, 'notes.txt');
    fs.writeFileSync(file, 'x');

    expect(() =>
      resolveWorkspaceAgentFolder(path.join(home, 'missing'), {
        homeDir: home,
      }),
    ).toThrow('does not exist');
    expect(() => resolveWorkspaceAgentFolder(file, { homeDir: home })).toThrow(
      'not a folder',
    );
  });

  it('refuses the home directory, a parent of it, and the file system root', () => {
    const outer = makeHome();
    const home = path.join(outer, 'me');
    fs.mkdirSync(home);

    for (const folder of [home, outer, path.parse(outer).root]) {
      expect(() =>
        resolveWorkspaceAgentFolder(folder, { homeDir: home }),
      ).toThrow('inside your home folder');
    }
  });

  it('refuses credential and app-state folders inside the home directory', () => {
    const home = makeHome();
    for (const name of ['.ssh', '.aws', '.claude', 'Library']) {
      fs.mkdirSync(path.join(home, name, 'nested'), { recursive: true });
      expect(() =>
        resolveWorkspaceAgentFolder(path.join(home, name, 'nested'), {
          homeDir: home,
        }),
      ).toThrow('settings or credentials');
    }
  });

  it('refuses a folder that is, or contains, a protected directory', () => {
    const home = makeHome();
    const userData = path.join(home, 'projects', 'app-data');
    fs.mkdirSync(userData, { recursive: true });

    for (const folder of [userData, path.join(home, 'projects')]) {
      expect(() =>
        resolveWorkspaceAgentFolder(folder, {
          homeDir: home,
          protectedDirs: [userData],
        }),
      ).toThrow('used by Genfeed Desktop');
    }
  });

  it('refuses a folder outside the home directory, which the sandbox does not hide', () => {
    const outer = makeHome();
    const home = path.join(outer, 'me');
    const elsewhere = path.join(outer, 'volume', 'project');
    fs.mkdirSync(home);
    fs.mkdirSync(elsewhere, { recursive: true });

    expect(() =>
      resolveWorkspaceAgentFolder(elsewhere, { homeDir: home }),
    ).toThrow('inside your home folder');
  });

  it.each(['launch*', 'launch?', 'launch[1]'])(
    'refuses %s, because the sandbox would read it as a pattern',
    (name) => {
      const home = makeHome();
      const project = path.join(home, name);
      fs.mkdirSync(project);

      expect(() =>
        resolveWorkspaceAgentFolder(project, { homeDir: home }),
      ).toThrow('contains *, ?, [ or ]');
    },
  );

  it('refuses a pattern character in a parent folder too', () => {
    const home = makeHome();
    const project = path.join(home, 'clients*', 'launch');
    fs.mkdirSync(project, { recursive: true });

    expect(() =>
      resolveWorkspaceAgentFolder(project, { homeDir: home }),
    ).toThrow('contains *, ?, [ or ]');
  });

  it('refuses a hidden folder whose name starts with two dots', () => {
    const home = makeHome();
    const hidden = path.join(home, '..credentials');
    fs.mkdirSync(hidden);

    expect(() =>
      resolveWorkspaceAgentFolder(hidden, { homeDir: home }),
    ).toThrow('settings or credentials');
  });

  it('accepts a project inside Desktop projects, but not its root or the CLI folder', () => {
    const home = makeHome();
    const projects = path.join(home, '.genfeedai', 'projects');
    const project = path.join(projects, 'demo');
    const cli = path.join(home, '.genfeedai', 'cli');
    fs.mkdirSync(project, { recursive: true });
    fs.mkdirSync(cli, { recursive: true });

    expect(resolveWorkspaceAgentFolder(project, { homeDir: home })).toBe(
      project,
    );
    for (const folder of [projects, cli]) {
      expect(() =>
        resolveWorkspaceAgentFolder(folder, { homeDir: home }),
      ).toThrow('settings or credentials');
    }
  });

  it('refuses a link that leads to the home directory', () => {
    const outer = makeHome();
    const home = path.join(outer, 'me');
    fs.mkdirSync(home);
    const link = path.join(outer, 'innocent');
    fs.symlinkSync(home, link);

    expect(() => resolveWorkspaceAgentFolder(link, { homeDir: home })).toThrow(
      'inside your home folder',
    );
  });
});

describe('buildWorkspaceAgentSettings', () => {
  it('turns the sandbox on, fails closed, and limits writes to the folder', () => {
    const home = makeHome();
    const folder = path.join(home, 'launch');
    fs.mkdirSync(folder);

    const { sandbox } = buildWorkspaceAgentSettings({
      folder,
      homeDir: home,
    }) as {
      sandbox: {
        allowUnsandboxedCommands: boolean;
        enabled: boolean;
        failIfUnavailable: boolean;
        filesystem: {
          allowRead: string[];
          allowWrite: string[];
          denyRead: string[];
        };
      };
    };

    expect(sandbox.enabled).toBe(true);
    expect(sandbox.failIfUnavailable).toBe(true);
    expect(sandbox.allowUnsandboxedCommands).toBe(false);
    expect(sandbox.filesystem.allowWrite).toEqual([folder]);
    expect(sandbox.filesystem.denyRead).toEqual([home]);
    expect(sandbox.filesystem.allowRead).toEqual([
      folder,
      path.join(home, '.genfeedai', 'cli'),
    ]);
  });
});

describe('buildWorkspaceAgentEnvironment', () => {
  it('keeps only what a command needs and drops every credential', () => {
    const environment = buildWorkspaceAgentEnvironment(
      {
        ANTHROPIC_API_KEY: 'sk-ant-secret',
        AWS_SECRET_ACCESS_KEY: 'aws-secret',
        CLAUDE_CODE_OAUTH_TOKEN: 'oauth-secret',
        GENFEED_API_KEY: 'gf_secret',
        GH_TOKEN: 'ghp_secret',
        HOME: '/Users/me',
        HTTPS_PROXY: 'http://proxy.corp:8080',
        LANG: 'en_US.UTF-8',
        LC_ALL: 'en_US.UTF-8',
        NPM_TOKEN: 'npm-secret',
        PATH: '/should/be/replaced',
        SSH_AUTH_SOCK: '/tmp/agent.sock',
        USER: 'me',
      },
      '/opt/homebrew/bin:/usr/bin',
    );

    expect(environment).toEqual({
      HOME: '/Users/me',
      HTTPS_PROXY: 'http://proxy.corp:8080',
      LANG: 'en_US.UTF-8',
      LC_ALL: 'en_US.UTF-8',
      PATH: '/opt/homebrew/bin:/usr/bin',
      USER: 'me',
    });
  });

  it('drops a proxy address with a password and no scheme', () => {
    const proxyWithPassword = ['user', 'pass@proxy.corp:8080'].join(':');
    const environment = buildWorkspaceAgentEnvironment(
      { HTTPS_PROXY: proxyWithPassword, https_proxy: 'proxy.corp:8080' },
      '/usr/bin',
    );

    expect(environment.HTTPS_PROXY).toBeUndefined();
    expect(environment.https_proxy).toBe('proxy.corp:8080');
  });

  it('drops a proxy address that carries a password', () => {
    const proxyWithPassword = ['http://user', 'pass@proxy.corp:8080'].join(':');
    const environment = buildWorkspaceAgentEnvironment(
      { HTTP_PROXY: proxyWithPassword, NO_PROXY: 'localhost' },
      '/usr/bin',
    );

    expect(environment.HTTP_PROXY).toBeUndefined();
    expect(environment.NO_PROXY).toBe('localhost');
  });
});

describe('workspace agent platform and prompt', () => {
  it('supports only platforms where Claude Code has a command sandbox', () => {
    expect(isWorkspaceAgentPlatformSupported('darwin')).toBe(true);
    expect(isWorkspaceAgentPlatformSupported('linux')).toBe(true);
    expect(isWorkspaceAgentPlatformSupported('win32')).toBe(false);
  });

  it('names the folder and the limit', () => {
    const rule = buildWorkspaceAgentPromptRule({ folder: '/Users/me/launch' });

    expect(rule).toContain('/Users/me/launch');
    expect(rule).toContain('Writes outside it fail');
    expect(rule).toContain('reads of the home folder outside it fail');
    expect(rule).toContain('full path');
    expect(rule).toContain('short description');
  });
});

describe('resolveWorkspaceAgentPath', () => {
  it('accepts a file inside an approved folder and refuses everything else', () => {
    const home = makeHome();
    const project = path.join(home, 'launch');
    fs.mkdirSync(project);
    const file = path.join(project, 'final.mp4');
    fs.writeFileSync(file, 'x');
    const secret = path.join(home, 'secret.txt');
    fs.writeFileSync(secret, 'x');
    const link = path.join(project, 'sneaky');
    fs.symlinkSync(secret, link);

    expect(resolveWorkspaceAgentPath(file, [project])).toBe(file);
    expect(() => resolveWorkspaceAgentPath(secret, [project])).toThrow(
      'approved project folder',
    );
    expect(() => resolveWorkspaceAgentPath(link, [project])).toThrow(
      'approved project folder',
    );
    expect(() => resolveWorkspaceAgentPath('final.mp4', [project])).toThrow(
      'not a path',
    );
    expect(() => resolveWorkspaceAgentPath(file, [])).toThrow(
      'approved project folder',
    );
  });
});
