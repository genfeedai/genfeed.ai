import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { FirstDraftsDesktopPreviewProps } from '@/features/onboarding/props/first-drafts.props';

/**
 * A drawing of Genfeed Desktop itself: the Agent screen the app opens on (rail
 * with Agent first, Threads, a running thread with version cards, steps on this
 * computer, the composer), filled with the member's brand and campaign images
 * so they recognise what they are about to open.
 */
const FONT = '"DM Sans", ui-sans-serif, system-ui, sans-serif';

function Label({
  anchor,
  children,
  isMuted = false,
  size = 11,
  weight = 400,
  x,
  y,
}: {
  anchor?: 'start' | 'middle' | 'end';
  children: ReactNode;
  isMuted?: boolean;
  size?: number;
  weight?: number;
  x: number;
  y: number;
}) {
  return (
    <text
      className={isMuted ? 'fill-muted-foreground' : 'fill-foreground'}
      fontFamily={FONT}
      fontSize={size}
      fontWeight={weight}
      textAnchor={anchor}
      x={x}
      y={y}
    >
      {children}
    </text>
  );
}

// Whole class names, so Tailwind finds them in the source.
const BADGE_COLORS = {
  muted: {
    fill: 'fill-muted',
    ink: 'fill-muted-foreground',
    stroke: 'stroke-muted-foreground',
  },
  primary: {
    fill: 'fill-primary/10',
    ink: 'fill-primary',
    stroke: 'stroke-primary',
  },
  success: {
    fill: 'fill-success/10',
    ink: 'fill-success',
    stroke: 'stroke-success',
  },
} as const;

function Badge({
  label,
  tone,
  x,
  y,
}: {
  label: string;
  tone: keyof typeof BADGE_COLORS;
  x: number;
  y: number;
}) {
  const width = label.length * 6.4 + 22;
  const colors = BADGE_COLORS[tone];
  return (
    <g transform={`translate(${x - width} ${y})`}>
      <rect className={colors.fill} height="16" rx="3" width={width} />
      <circle
        className={colors.stroke}
        cx="9"
        cy="8"
        fill="none"
        r="3.5"
        strokeWidth="1.2"
      />
      <text
        className={colors.ink}
        fontFamily={FONT}
        fontSize="8.5"
        fontWeight="500"
        letterSpacing="1.2"
        x="17"
        y="11.3"
      >
        {label}
      </text>
    </g>
  );
}

// Agent first and selected: it is the screen the app opens on.
const RAIL = [
  'M-5-2h10v7h-10zM-2-5h4v3M-2 1v1M2 1v1',
  'M-5-5h4v4h-4zM1-5h4v4H1zM-5 1h4v4h-4zM1 1h4v4H1z',
  'M0-5a5 5 0 1 0 .01 0M0-2a2 2 0 1 0 .01 0',
  'M-4-5v10M-1-5v10M2-5l3 10',
  'M-5-4h10v9h-10zM-5-1h10M-2-6v3M2-6v3',
  'M0-5a5 5 0 1 0 5 5H0z',
  'M0-5l1.5 3.5L5 0l-3.5 1.5L0 5l-1.5-3.5L-5 0l3.5-1.5z',
];

export default function DesktopPreview({
  brandName,
  imageUrls,
}: FirstDraftsDesktopPreviewProps) {
  const t = useTranslations('pages.onboarding.firstDrafts.desktop.preview');
  const versions = [1, 2, 3].map((number, index) => ({
    imageUrl: imageUrls.length > 0 ? imageUrls[index % imageUrls.length] : '',
    isChosen: number === 2,
    label: t('version', { number }),
  }));
  return (
    <svg
      aria-label={t('label', { brand: brandName })}
      className="h-auto w-full"
      role="img"
      viewBox="0 0 720 440"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect
        className="fill-background stroke-border"
        height="438"
        rx="12"
        strokeWidth="1.2"
        width="718"
        x="1"
        y="1"
      />

      <circle cx="18" cy="19" fill="#ff5f57" r="5" />
      <circle cx="34" cy="19" fill="#febc2e" r="5" />
      <circle cx="50" cy="19" fill="#28c840" r="5" />
      <path
        className="stroke-muted-foreground"
        d="M74 15l-4 4 4 4M88 15l4 4-4 4"
        fill="none"
        strokeLinecap="round"
        strokeWidth="1.3"
      />
      <Label size={11} x={110} y={23}>
        {t('app')}
      </Label>
      <Label size={11} x={164} y={23}>
        {brandName}
      </Label>
      <Label anchor="middle" isMuted size={12} x={380} y={23}>
        {t('agent')}
      </Label>

      {RAIL.map((path, index) => (
        <g key={path} transform={`translate(20 ${58 + index * 28})`}>
          {index === 0 && (
            <rect
              className="fill-muted"
              height="22"
              rx="6"
              width="22"
              x="-11"
              y="-11"
            />
          )}
          <path
            className={
              index === 0 ? 'stroke-foreground' : 'stroke-muted-foreground'
            }
            d={path}
            fill="none"
            strokeLinejoin="round"
            strokeWidth="1.1"
          />
        </g>
      ))}

      <rect
        className="fill-background stroke-border"
        height="392"
        rx="8"
        strokeWidth="1"
        width="674"
        x="40"
        y="40"
      />
      <path className="stroke-border" d="M40 72h674M206 40v392" />

      <Label size={11.5} weight={500} x={54} y={61}>
        {t('threads')}
      </Label>
      <Label isMuted size={9.5} x={54} y={92}>
        {t('working')}
      </Label>
      <circle
        className="stroke-primary"
        cx="60"
        cy="109"
        fill="none"
        r="5"
        strokeDasharray="20 12"
        strokeWidth="1.6"
      />
      <Label size={10.5} x={71} y={113}>
        {t('runningThread')}
      </Label>
      <Label isMuted size={9.5} x={54} y={140}>
        {t('earlier')}
      </Label>
      <circle
        className="stroke-success"
        cx="60"
        cy="157"
        fill="none"
        r="5"
        strokeWidth="1.3"
      />
      <path
        className="stroke-success"
        d="M57.8 157l1.6 1.6 3-3"
        fill="none"
        strokeLinecap="round"
        strokeWidth="1.3"
      />
      <Label size={10.5} x={71} y={161}>
        {t('doneThread')}
      </Label>

      <Label size={11.5} weight={500} x={222} y={61}>
        {t('runningThread')}
      </Label>
      <Label anchor="end" isMuted size={10} x={668} y={61}>
        {t('tools')}
      </Label>
      <circle cx="678" cy="57.5" fill="#f5a524" r="3" />

      <rect
        className="fill-muted"
        height="24"
        rx="7"
        width="214"
        x="482"
        y="84"
      />
      <Label size={10} x={494} y={100}>
        {t('request')}
      </Label>

      <rect
        className="fill-card stroke-border"
        height="146"
        rx="7"
        width="458"
        x="238"
        y="118"
      />
      {versions.map((version, index) => {
        const x = 238 + index * 152.7;
        return (
          <g key={version.label}>
            {index > 0 && (
              <path className="stroke-border" d={`M${x} 118v112`} />
            )}
            {version.imageUrl ? (
              <image
                height="62"
                href={version.imageUrl}
                preserveAspectRatio="xMidYMid slice"
                width="128"
                x={x + 12}
                y="128"
              />
            ) : (
              <rect
                className="fill-muted"
                height="62"
                width="128"
                x={x + 12}
                y="128"
              />
            )}
            <Label size={10.5} x={x + 12} y={206}>
              {version.label}
            </Label>
            <Badge
              label={t(version.isChosen ? 'chosen' : 'completed')}
              tone={version.isChosen ? 'primary' : 'success'}
              x={x + 141}
              y={195}
            />
            {!version.isChosen && (
              <>
                <rect
                  className="fill-muted/60"
                  height="16"
                  rx="4"
                  width="129"
                  x={x + 12}
                  y="211"
                />
                <Label anchor="middle" isMuted size={8.5} x={x + 76} y={222}>
                  {t('use', { version: version.label })}
                </Label>
              </>
            )}
          </g>
        );
      })}
      <path className="stroke-border" d="M238 230h458" />
      <rect
        className="fill-muted/60"
        height="18"
        rx="4"
        width="84"
        x="250"
        y="238"
      />
      <Label isMuted size={9} x={258} y={250}>
        {t('generateMore')}
      </Label>
      <Label size={9} x={344} y={250}>
        {t('storyboard')}
      </Label>

      <Label isMuted size={9.5} x={238} y={284}>
        {t('onComputer')}
      </Label>
      <rect
        className="fill-card stroke-border"
        height="68"
        rx="7"
        width="458"
        x="238"
        y="292"
      />
      <path className="stroke-border" d="M238 326h458" />
      <Label size={10} x={250} y={307}>
        {t('captionsStep')}
      </Label>
      <Label isMuted size={8.5} x={250} y={319}>
        {t('captionsTool')}
      </Label>
      <Badge label={t('processing')} tone="primary" x={686} y={301} />
      <Label size={10} x={250} y={341}>
        {t('exportStep')}
      </Label>
      <Label isMuted size={8.5} x={250} y={353}>
        {t('captionsTool')}
      </Label>
      <Badge label={t('waiting')} tone="muted" x={686} y={335} />

      <rect
        className="fill-card"
        height="48"
        rx="8"
        width="458"
        x="238"
        y="374"
      />
      <Label isMuted size={10} x={250} y={392}>
        {t('composer')}
      </Label>
      <path
        className="stroke-foreground"
        d="M254 405v8M250 409h8"
        strokeLinecap="round"
        strokeWidth="1.2"
      />
      <rect
        className="fill-muted"
        height="18"
        rx="4"
        width="18"
        x="668"
        y="400"
      />
      <path
        className="stroke-foreground"
        d="M677 413v-8M673.5 408.5l3.5-3.5 3.5 3.5"
        fill="none"
        strokeLinecap="round"
        strokeWidth="1.2"
      />
    </svg>
  );
}
