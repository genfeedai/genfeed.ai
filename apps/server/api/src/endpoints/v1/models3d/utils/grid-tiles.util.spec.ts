import { cropAngleSheet } from '@api/endpoints/v1/models3d/utils/grid-tiles.util';
import type { ImageProcessOutputRequest } from '@genfeedai/contracts/api-types/contracts';

const OUTER = [0, 1, 2, 3, 5, 6, 7, 8];

function files(
  metadata: { height?: number; width?: number } = { height: 300, width: 300 },
  count = OUTER.length,
) {
  const processImage = vi.fn(async () => ({
    decoder: 'test',
    metadata,
    outputs: Array.from({ length: count }, (_unused, position) => ({
      channels: 3,
      data: Buffer.from(`tile-${position}`),
      format: 'png',
      height: 100,
      width: 100,
    })),
  }));
  return { files: { processImage }, processImage };
}

describe('cropAngleSheet', () => {
  it('returns the eight outer views and drops the centre cell', async () => {
    const { files: client } = files();

    const tiles = await cropAngleSheet(Buffer.from('sheet'), client);

    expect(tiles.map((tile) => tile.index)).toEqual(OUTER);
  });

  it('asks the files service for one grid cell per view, in row order', async () => {
    const { files: client, processImage } = files();
    const sheet = Buffer.from('sheet');

    await cropAngleSheet(sheet, client);

    const [input, request] = processImage.mock.calls[0] as unknown as [
      Buffer,
      { outputs: ImageProcessOutputRequest[] },
    ];
    expect(input).toBe(sheet);
    expect(
      request.outputs.map((output) => {
        const [step] = output.steps;
        return step.op === 'extractCell'
          ? [step.row, step.column, step.rows, step.columns]
          : null;
      }),
    ).toEqual(OUTER.map((index) => [Math.floor(index / 3), index % 3, 3, 3]));
    expect(request.outputs.every((o) => o.encode.format === 'png')).toBe(true);
  });

  it('keeps each cell its own bytes', async () => {
    const { files: client } = files();

    const tiles = await cropAngleSheet(Buffer.from('sheet'), client);

    expect(tiles.map((tile) => tile.data.toString())).toEqual(
      OUTER.map((_index, position) => `tile-${position}`),
    );
  });

  it('rejects a sheet with no readable size', async () => {
    const { files: client } = files({});

    await expect(cropAngleSheet(Buffer.from('x'), client)).rejects.toThrow(
      'no readable dimensions',
    );
  });

  it('rejects an answer that is missing views', async () => {
    const { files: client } = files({ height: 300, width: 300 }, 3);

    await expect(cropAngleSheet(Buffer.from('x'), client)).rejects.toThrow(
      'could not be cropped',
    );
  });
});
