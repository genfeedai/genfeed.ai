import { hasEmptyBand } from '@api/events/event-film-band.util';
import { fakeFilesClient } from '@api/services/files-microservice/client/image-process.fixture';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

const WIDTH = 360;
const HEIGHT = 640;

/** A scene with texture everywhere, as a drawn picture has. */
const scene = (height = HEIGHT) =>
  sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}">
 <rect width="100%" height="100%" fill="#6b3a3f"/>${Array.from({ length: 260 }, (_, i) => `<circle cx="${(i * 137) % WIDTH}" cy="${(i * 89) % height}" r="${9 + (i % 14)}" fill="hsl(${(i * 47) % 60} 60% ${20 + ((i * 31) % 45)}%)"/>`).join('')}</svg>`,
    ),
  )
    .png()
    .toBuffer();

/** The scene stops short of the frame, and a pale vignette fills the rest. */
async function withBand(band: number, at: 'bottom' | 'top', colours: string[]) {
  const shade = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${band}"><defs><radialGradient id="g"><stop stop-color="${colours[0]}"/><stop offset="1" stop-color="${colours[1]}"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`,
  );
  const isTop = at === 'top';
  return sharp({
    create: {
      width: WIDTH,
      height: HEIGHT,
      channels: 3,
      background: '#000',
    },
  })
    .composite([
      { input: await scene(HEIGHT - band), left: 0, top: isTop ? band : 0 },
      { input: shade, left: 0, top: isTop ? 0 : HEIGHT - band },
    ])
    .jpeg()
    .toBuffer();
}

describe('an empty band in a drawn picture', () => {
  it.each([
    ['bottom', 139, ['#f7f3e8', '#e4d3cc']],
    ['bottom', 60, ['#ffffff', '#ffffff']],
    ['top', 139, ['#f7f3e8', '#e4d3cc']],
  ] as const)('is found at the %s', async (at, band, colours) => {
    expect(
      await hasEmptyBand(
        fakeFilesClient,
        await withBand(band, at, [...colours]),
      ),
    ).toBe(true);
  });

  it('is not seen in a scene that fills its frame', async () => {
    expect(await hasEmptyBand(fakeFilesClient, await scene())).toBe(false);
  });

  it('is not seen in the soft shade at the foot of a scene', async () => {
    const shade = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}"><defs><linearGradient id="g" x2="0" y2="1"><stop offset=".55" stop-color="#120b08" stop-opacity="0"/><stop offset=".85" stop-color="#120b08"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`,
    );
    const picture = await sharp(await scene())
      .composite([{ input: shade }])
      .jpeg()
      .toBuffer();
    expect(await hasEmptyBand(fakeFilesClient, picture)).toBe(false);
  });
});
