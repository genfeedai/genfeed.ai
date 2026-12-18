import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MARKETING_OG_CARDS, MARKETING_OG_SIZE } from '@data/marketing-og.data';
import { loadMarketingSatoriFonts } from '@genfeedai/fonts/og';
import { BrandMark } from '@web-components/og/brand-mark';
import { ImageResponse } from 'next/og';

export async function renderMarketingOg(
  kind: keyof typeof MARKETING_OG_CARDS,
): Promise<ImageResponse> {
  const { artwork, headline } = MARKETING_OG_CARDS[kind];
  const [image, fonts] = await Promise.all([
    readFile(join(process.cwd(), 'public', 'giants', `${artwork}.jpg`)).catch(
      () => null,
    ),
    loadMarketingSatoriFonts(),
  ]);
  const longest = Math.max(...headline.map((line) => line.length));
  const fontSize = Math.min(108, Math.floor(845 / longest));
  return new ImageResponse(
    <div
      style={{
        backgroundColor: '#064090',
        color: 'white',
        display: 'flex',
        height: '100%',
        position: 'relative',
        width: '100%',
      }}
    >
      {image && (
        // biome-ignore lint/performance/noImgElement: Satori needs a plain image.
        <img
          alt=""
          height={630}
          src={`data:image/jpeg;base64,${image.toString('base64')}`}
          style={{ position: 'absolute', right: 0 }}
        />
      )}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          fontFamily: 'Fraunces',
          fontSize,
          fontWeight: 400,
          left: 66,
          letterSpacing: '-0.025em',
          lineHeight: 1.04,
          position: 'absolute',
          top: 44,
          whiteSpace: 'nowrap',
        }}
      >
        {headline.map((line) => (
          <div key={line} style={{ display: 'flex' }}>
            {line}
          </div>
        ))}
      </div>
      <div
        style={{
          alignItems: 'center',
          bottom: 42,
          display: 'flex',
          fontFamily: 'DM Sans',
          fontSize: 30,
          fontWeight: 700,
          gap: 12,
          left: 66,
          position: 'absolute',
          textShadow: '0 1px 5px #0009',
        }}
      >
        <BrandMark fill="white" size={42} />
        <div style={{ display: 'flex' }}>genfeed.ai</div>
      </div>
    </div>,
    {
      ...MARKETING_OG_SIZE,
      fonts,
      headers: {
        'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400',
      },
    },
  );
}
