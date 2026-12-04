import { afterEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DesktopLogService, redactDesktopLogLine } from './log.service';

const cleanup: string[] = [];

afterEach(() => {
  for (const target of cleanup.splice(0)) {
    fs.rmSync(target, { force: true, recursive: true });
  }
});

describe('DesktopLogService', () => {
  it('persists startup diagnostics asynchronously with 0600 permissions', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'genfeed-log-'));
    cleanup.push(directory);
    const service = new DesktopLogService(path.join(directory, 'main.log'));

    service.info('cloud shell starting');
    service.error('local runtime failed');
    await service.flush();

    const content = fs.readFileSync(service.getPath(), 'utf8');
    expect(content).toContain('INFO cloud shell starting');
    expect(content).toContain('ERROR local runtime failed');
    expect(fs.statSync(service.getPath()).mode & 0o777).toBe(0o600);
  });

  it('rotates the log file once tracked bytes exceed the configured cap', async () => {
    const directory = fs.mkdtempSync(
      path.join(os.tmpdir(), 'genfeed-log-rot-'),
    );
    cleanup.push(directory);
    const logPath = path.join(directory, 'main.log');
    const service = new DesktopLogService(logPath, 64);

    service.info('first line that exceeds the tiny rotation threshold easily');
    await service.flush();
    service.info('second line after rotation');
    await service.flush();

    expect(fs.existsSync(`${logPath}.1`)).toBe(true);
    expect(fs.readFileSync(`${logPath}.1`, 'utf8')).toContain(
      'first line that exceeds',
    );
    expect(fs.readFileSync(logPath, 'utf8')).toContain(
      'second line after rotation',
    );
  });

  it('redacts desktop credentials before writing', () => {
    expect(redactDesktopLogLine('Bearer secret.token')).toBe(
      'Bearer [REDACTED]',
    );
    expect(redactDesktopLogLine('token="gf_private_value"')).toBe(
      'token="[REDACTED]"',
    );
    expect(redactDesktopLogLine('credential=gf_private-.')).toBe(
      'credential=[REDACTED]',
    );
  });
});
