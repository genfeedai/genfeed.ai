import { Terminal } from '@xterm/xterm';

/** A real terminal whose screen a test can read. */
export interface ReadableTerminal {
  isFocused: () => boolean;
  readScreen: () => Promise<string[]>;
  terminal: Terminal;
}

/** Creates a terminal that is not attached to a page, which jsdom cannot lay out. */
export function createReadableTerminal(): ReadableTerminal {
  const terminal = new Terminal({ cols: 120, rows: 32 });
  let isFocused = false;
  terminal.focus = () => {
    isFocused = true;
  };

  return {
    isFocused: () => isFocused,
    // xterm parses in batches; an empty write resolves after everything before it.
    readScreen: () =>
      new Promise((resolve) => {
        terminal.write('', () => {
          const buffer = terminal.buffer.active;
          const lines = Array.from(
            { length: buffer.length },
            (_, row) => buffer.getLine(row)?.translateToString(true) ?? '',
          );
          resolve(lines.filter((line) => line !== ''));
        });
      }),
    terminal,
  };
}
