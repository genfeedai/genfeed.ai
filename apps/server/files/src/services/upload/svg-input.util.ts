import * as fs from 'node:fs';

const SVG_MAX_BYTES = 10 * 1024 * 1024;

/**
 * An SVG is always rendered from a buffer: a file path would let the renderer
 * resolve linked files against the folder the upload sits in.
 */
export async function readSvgBytes(prepared: {
  body?: Buffer;
  filePath?: string;
}): Promise<Buffer | undefined> {
  if (prepared.body) {
    return prepared.body;
  }
  if (!prepared.filePath) {
    return undefined;
  }
  const { size } = await fs.promises.stat(prepared.filePath);
  if (size > SVG_MAX_BYTES) {
    throw new Error('SVG upload is too large to render');
  }
  return fs.promises.readFile(prepared.filePath);
}
