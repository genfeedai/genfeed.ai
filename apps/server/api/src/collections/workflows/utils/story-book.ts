import {
  embeddedImage,
  pageSvg,
  STORY_SERIF,
  storyImage,
} from '@api/events/event-film-story';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { escapeSystemEmailHtml } from '@helpers/email/system-email.helper';
import { traced } from '@libs/tracing/traced';

interface PageScene {
  narration: string;
  read: () => Promise<Buffer>;
}

// Each page is one flattened JPEG. All fonts, illustration and buyer text are
// rasterized together by the files service, including non-Latin names.
function picturePdf(pages: Buffer[]) {
  const chunks = [Buffer.from('%PDF-1.4\n%\xff\xff\xff\xff\n', 'binary')];
  const offsets: number[] = [];
  let offset = chunks[0].length;
  const write = (...parts: (string | Buffer)[]) => {
    offsets.push(offset);
    const bytes = Buffer.concat(
      [`${offsets.length} 0 obj\n`, ...parts, '\nendobj\n'].map((x) =>
        typeof x === 'string' ? Buffer.from(x) : x,
      ),
    );
    chunks.push(bytes);
    offset += bytes.length;
  };
  write('<< /Type /Catalog /Pages 2 0 R >>');
  write(
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + 3 * i} 0 R`).join(' ')}] >>`,
  );
  for (const [i, page] of pages.entries()) {
    const id = 3 + 3 * i;
    write(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 540 720] /Resources << /XObject << /Art ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`,
    );
    write(
      `<< /Type /XObject /Subtype /Image /Width 1200 /Height 1600 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.length} >>\nstream\n`,
      page,
      '\nendstream',
    );
    const content = 'q 540 0 0 720 0 0 cm /Art Do Q\n';
    write(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
  }
  const count = offsets.length + 1;
  chunks.push(
    Buffer.from(
      `xref\n0 ${count}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`,
    ),
  );
  return Buffer.concat(chunks);
}
const SPACE = /\s+/u;
function lines(text: string) {
  const rows: string[] = [];
  for (const word of text.replace(/\p{Cc}/gu, ' ').split(SPACE)) {
    for (const piece of word.match(/.{1,46}/gu) ?? []) {
      const prev = rows.at(-1);
      if (prev && prev.length + piece.length < 46)
        rows[rows.length - 1] = `${prev} ${piece}`;
      else rows.push(piece);
    }
  }
  return rows;
}
export const pictureBook = traced(
  'pictureBook',
  async (
    files: FilesClientService,
    title: string,
    scenes: PageScene[],
    count: number,
    isWide = false,
  ) => {
    if (!scenes.length || scenes.length > 24 || count !== 12)
      throw new Error('Unsupported picture book size');
    const pages: Buffer[] = [];
    const length = Math.min(scenes.length, count);
    for (let i = 0; i < length; i++) {
      const section = scenes.slice(
        Math.floor((i * scenes.length) / length),
        Math.floor(((i + 1) * scenes.length) / length),
      );
      // Upright scenes stand side by side; wide ones lie one above the other.
      const isAlone = section.length === 1;
      const width = isWide ? (isAlone ? 1100 : 832) : 540;
      const height = isWide ? (width * 9) / 16 : 960;
      const art = [];
      for (const [j, scene] of section.entries()) {
        const image = await storyImage(
          files,
          await scene.read(),
          width,
          height,
        );
        art.push(
          embeddedImage(
            image,
            isWide || isAlone ? (1200 - width) / 2 : 50 + 560 * j,
            isWide ? (isAlone ? 310 : 140 + 490 * j) : 140,
            width,
            height,
          ),
        );
      }
      const paragraph = lines(section.map((s) => s.narration).join(' '));
      const size = Math.min(36, Math.floor(310 / paragraph.length));
      const svg = pageSvg(
        1200,
        1600,
        `<g font-family="${STORY_SERIF}" text-anchor="middle" fill="#362032"><text x="600" y="88" font-size="${Math.min(46, Math.floor(1500 / title.length))}">${escapeSystemEmailHtml(title)}</text>${art.join('')}${paragraph.map((line, index) => `<text x="600" y="${1170 + index * size * 1.16}" font-size="${size}">${escapeSystemEmailHtml(line)}</text>`).join('')}<text x="600" y="1550" font-size="24">✦  ${i + 1}  ✦</text></g>`,
      );
      pages.push(await storyImage(files, svg, 1200, 1600));
    }
    return picturePdf(pages);
  },
);
