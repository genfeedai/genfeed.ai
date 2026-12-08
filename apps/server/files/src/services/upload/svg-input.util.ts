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
    if (prepared.body.length > SVG_MAX_BYTES) {
      throw new Error('SVG upload is too large to render');
    }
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

const SNIFF_BYTES = 1024;
const SVG_ROOT_PATTERN = /<svg[\s>]/i;
const BYTE_ORDER_MARK = /^\uFEFF/;

/**
 * An image file read from disk: an SVG is returned as a buffer (see
 * `readSvgBytes`), anything else as its path so the decoder streams it.
 */
export async function readImageSource(
  filePath: string,
): Promise<Buffer | string> {
  const handle = await fs.promises.open(filePath, 'r');
  let header: string;
  try {
    const buffer = Buffer.alloc(SNIFF_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, SNIFF_BYTES, 0);
    header = buffer.subarray(0, bytesRead).toString('utf8').trimStart();
  } finally {
    await handle.close();
  }

  const isSvg =
    header.startsWith('<') &&
    SVG_ROOT_PATTERN.test(header.replace(BYTE_ORDER_MARK, ''));
  return isSvg ? ((await readSvgBytes({ filePath })) ?? filePath) : filePath;
}
