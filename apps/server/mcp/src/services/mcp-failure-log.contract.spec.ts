import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE_ROOT = fileURLToPath(new URL('..', import.meta.url));
const sources = readdirSync(SOURCE_ROOT, { recursive: true })
  .map(String)
  .filter(
    (file) => file.endsWith('.ts') && !/\.(?:spec|testing)\.ts$/.test(file),
  )
  .map((file) => ({
    file,
    text: readFileSync(join(SOURCE_ROOT, file), 'utf8'),
  }));

/** The text between the brackets of every call that `opening` matches. */
function callsIn(text: string, opening: RegExp): string[] {
  return [...text.matchAll(opening)].map((match) => {
    const start = match.index + match[0].length;
    let end = start;
    for (let depth = 1; end < text.length && depth > 0; end += 1) {
      if (text[end] === '(') depth += 1;
      if (text[end] === ')') depth -= 1;
    }
    return text.slice(start, end - 1);
  });
}

function offenders(opening: RegExp, isUnsafe: (call: string) => boolean) {
  return sources.flatMap(({ file, text }) =>
    callsIn(text, opening)
      .filter(isUnsafe)
      .map((call) => `${file}: ${call.replace(/\s+/g, ' ').trim()}`),
  );
}

const LOGGER_CALL = /logger\??\.(?:warn|error)\(/g;
const UPSTREAM_CALL = /base\.request\(/g;
/** A caught error, except for the fields that never hold request text. */
const RAW_ERROR =
  /(?<![\w.])(?:err|error|errorObj)\b(?!\s*:)(?!\.(?:report|status)\b)/;
/** The messages of this class are fixed reason codes. */
const IMAGE_REASON = 'error instanceof ImagePreviewError ? error.message';
const ID_IN_TEMPLATE = /`[^`]*\$\{(?:[\w.]*\b(?:id|uri)|\w+Id)\}[^`]*`/;

/**
 * The failure paths of the connector are many and most need a broken upstream
 * to run, so this reads the source: a new one cannot log an error directly.
 * What `logMcpFailure` writes is tested in mcp-failure-log.util.spec.ts.
 */
describe('MCP failure logs (#14864)', () => {
  it('finds the calls it checks', () => {
    expect(
      sources.flatMap(({ text }) => callsIn(text, UPSTREAM_CALL)).length,
    ).toBeGreaterThan(20);
    expect(RAW_ERROR.test("'Failed', error")).toBe(true);
    expect(RAW_ERROR.test("'Failed', { status: error.status }")).toBe(false);
  });

  it('never passes a caught error to the logger directly', () => {
    expect(
      offenders(LOGGER_CALL, (call) =>
        RAW_ERROR.test(
          call.replace(IMAGE_REASON, '').replace(/'[^']*'/g, "''"),
        ),
      ),
    ).toEqual([]);
  });

  it('never puts the id of a record in a log line', () => {
    expect(
      offenders(LOGGER_CALL, (call) => ID_IN_TEMPLATE.test(call)),
    ).toEqual([]);
  });

  it('never puts the id of a record in an operation name', () => {
    expect(
      offenders(UPSTREAM_CALL, (call) =>
        ID_IN_TEMPLATE.test(call.split(',')[0]),
      ),
    ).toEqual([]);
  });
});
