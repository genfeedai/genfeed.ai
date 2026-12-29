import { runMediaProcess } from '@files/services/ffmpeg/helpers/media-process.helper';

describe('runMediaProcess with a real child', () => {
  it('drains a long log and keeps only its end', async () => {
    const result = await runMediaProcess({
      args: [
        '-e',
        "process.stderr.write('x'.repeat(4_000_000) + 'the end', () => process.exit(3))",
      ],
      command: process.execPath,
      stderrLimit: 1024,
    });

    expect(result.code).toBe(3);
    expect(result.stderr).toHaveLength(1024);
    expect(result.stderr.endsWith('the end')).toBe(true);
  });

  it('kills and reaps a child that ignores SIGTERM', async () => {
    let pid = 0;

    await expect(
      runMediaProcess({
        args: [
          '-e',
          "process.on('SIGTERM', () => {}); process.stdout.write(String(process.pid)); setInterval(() => {}, 1000)",
        ],
        command: process.execPath,
        maxDurationMs: 2000,
        onStdout: (data) => {
          pid = Number(data.toString());
        },
      }),
    ).rejects.toThrow('timed out');

    expect(pid).toBeGreaterThan(0);
    expect(() => process.kill(pid, 0)).toThrow('ESRCH');
  }, 20_000);
});
