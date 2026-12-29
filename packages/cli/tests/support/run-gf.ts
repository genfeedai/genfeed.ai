import { vi } from 'vitest';
import { configSchema } from '@/config/schema';
import { clearConfigCache, saveConfig } from '@/config/store';
import { createProgram } from '@/program';
import { formatError } from '@/utils/errors';

export interface GfRun {
  exitCode: number;
  stderr: string;
  stdout: string;
}

class ExitSignal extends Error {
  constructor(readonly exitCode: number) {
    super(`exit ${exitCode}`);
  }
}

/** Saves the profile the next command reads; the home folder is a temporary one. */
export async function saveProfile(profile: { activeBrand?: string }): Promise<void> {
  clearConfigCache();
  await saveConfig(configSchema.parse({ profiles: { default: profile } }));
}

/** Runs `gf <args>` as typed in a terminal: what it prints and how it exits. */
export async function runGf(...args: string[]): Promise<GfRun> {
  const run: GfRun = { exitCode: 0, stderr: '', stdout: '' };
  const spies = [
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      run.stdout += String(chunk);
      return true;
    }),
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      run.stderr += String(chunk);
      return true;
    }),
    vi.spyOn(console, 'error').mockImplementation((message) => {
      run.stderr += `${String(message)}\n`;
    }),
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new ExitSignal(Number(code ?? 0));
    }),
  ];

  try {
    await createProgram().parseAsync(args, { from: 'user' });
  } catch (error) {
    run.exitCode = error instanceof ExitSignal ? error.exitCode : 1;
    // Option parsers throw straight to the entry point, which prints and exits 1.
    if (!(error instanceof ExitSignal)) run.stderr += `${formatError(error)}\n`;
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
  return run;
}
