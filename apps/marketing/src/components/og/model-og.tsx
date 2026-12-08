import { MARKETING_OG_SIZE } from '@data/marketing-og.data';
import type { PublicModelDetail } from '@genfeedai/contracts/interfaces';
import { loadSatoshiBlackSatoriFonts } from '@genfeedai/fonts/og';
import { BrandMark } from '@web-components/og/brand-mark';
import { ImageResponse } from 'next/og';

const TRAILING_ZERO_PATTERN = /0$/;
const WORD_SEPARATOR_PATTERN = /[-_]/;

const INK = '#0A0A0A';
const PAPER = '#FCFCFD';
const DEFAULT_PANEL_HEX = '#D1FE17';

const PANEL_WIDTH = 524;
const PANEL_HEIGHT = 530;
const PANEL_LEFT = 626;
const PANEL_TOP = 50;
const PANEL_RADIUS = 42;

const PROVIDER_PANEL_HEX: Record<string, string> = {
  anthropic: '#FF6740',
  argil: '#62FAFF',
  elevenlabs: '#FF4704',
  fal: '#ADFF00',
  fliq: '#FF6740',
  google: '#00C3FF',
  hedra: '#FF6740',
  heygen: '#00C3FF',
  higgsfield: '#D1FE17',
  kie: '#6E60EE',
  kling: '#0B8A1B',
  leonardo: '#6E60EE',
  openai: '#10A37F',
  replicate: '#EA2804',
  runway: '#D1FE17',
  voyager: '#5560DC',
};

const UNIT_SHORT: Record<string, string> = {
  character: 'char',
  frame: 'frame',
  megapixel: 'MP',
  output: 'output',
  request: 'run',
  second: 's',
};

function formatUsd(value: number): string {
  if (value < 0.01) return `$${value.toFixed(4)}`;
  if (value < 0.1)
    return `$${value.toFixed(3).replace(TRAILING_ZERO_PATTERN, '')}`;
  return `$${value.toFixed(2)}`;
}

function titleCase(value: string): string {
  return value
    .split(WORD_SEPARATOR_PATTERN)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(' ');
}

function providerLabel(provider: string): string {
  if (provider === 'fal') return 'fal.ai';
  if (provider === 'kie') return 'Kie.ai';
  if (provider === 'fliq') return 'Fliq';
  if (provider === 'replicate') return 'Replicate';
  if (provider === 'elevenlabs') return 'ElevenLabs';
  if (provider === 'heygen') return 'HeyGen';
  if (provider === 'kling') return 'Kling AI';
  if (provider === 'leonardo') return 'Leonardo.ai';
  if (provider === 'higgsfield') return 'Higgsfield';
  return titleCase(provider);
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
}

function mixHex(baseHex: string, targetHex: string, ratio: number): string {
  const [r1, g1, b1] = parseHex(baseHex);
  const [r2, g2, b2] = parseHex(targetHex);
  const r = Math.round(r1 + (r2 - r1) * ratio);
  const g = Math.round(g1 + (g2 - g1) * ratio);
  const b = Math.round(b1 + (b2 - b1) * ratio);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Pick ink or paper — whichever has higher WCAG contrast against the panel hex. */
function resolvePanelInk(panelHex: string): string {
  return contrastRatio(panelHex, INK) >= contrastRatio(panelHex, PAPER)
    ? INK
    : PAPER;
}

function rgbaFromHex(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Layered paper-cut organic curves matching the G3 integration-card panel
 * geometry, synthesized purely in inline SVG from the active provider hex.
 */
function PaperCutArtwork({
  panelHex,
  panelInk,
}: {
  panelHex: string;
  panelInk: string;
}) {
  const isLightInk = panelInk === PAPER;
  const lightOuter = mixHex(panelHex, '#FFFFFF', isLightInk ? 0.24 : 0.42);
  const lightMid = mixHex(panelHex, '#FFFFFF', isLightInk ? 0.13 : 0.22);
  const lightCorner = mixHex(panelHex, '#FFFFFF', isLightInk ? 0.34 : 0.56);
  const shadeMid = mixHex(panelHex, '#0A0A0A', 0.14);
  const shadeDeep = mixHex(panelHex, '#0A0A0A', 0.28);

  return (
    <svg
      aria-hidden="true"
      height={PANEL_HEIGHT}
      style={{
        height: PANEL_HEIGHT,
        left: 0,
        position: 'absolute',
        top: 0,
        width: PANEL_WIDTH,
      }}
      viewBox={`0 0 ${PANEL_WIDTH} ${PANEL_HEIGHT}`}
      width={PANEL_WIDTH}
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect fill={panelHex} height={PANEL_HEIGHT} width={PANEL_WIDTH} />
      {/* Top-left bright layered paper folds */}
      <path
        d="M -20 -20 L 250 -20 C 178 46, 108 92, 42 178 C 14 214, -2 248, -20 284 Z"
        fill={lightMid}
      />
      <path
        d="M -20 -20 L 184 -20 C 128 32, 72 72, 22 142 C 2 170, -10 198, -20 226 Z"
        fill={lightOuter}
      />
      <path
        d="M -20 -20 L 112 -20 C 76 18, 36 48, 2 98 C -8 114, -14 132, -20 154 Z"
        fill={lightCorner}
      />
      {/* Top-right subtle curve */}
      <path
        d="M 356 -20 L 544 -20 L 544 148 C 482 104, 424 54, 356 -20 Z"
        fill={shadeMid}
        opacity="0.45"
      />
      {/* Bottom-left subtle depth wave */}
      <path
        d="M -20 388 C 36 418, 96 462, 168 550 L -20 550 Z"
        fill={shadeMid}
        opacity="0.55"
      />
      {/* Bottom-right layered shadow paper folds */}
      <path
        d="M 544 264 L 544 550 L 210 550 C 292 496, 372 442, 434 366 C 472 320, 508 288, 544 264 Z"
        fill={shadeMid}
      />
      <path
        d="M 544 334 L 544 550 L 292 550 C 358 504, 424 456, 474 394 C 498 364, 520 346, 544 334 Z"
        fill={shadeDeep}
      />
      {/* Crisp highlight rim on the inner paper cut */}
      <path
        d="M 250 -20 C 178 46, 108 92, 42 178 C 14 214, -2 248, -20 284"
        fill="none"
        stroke="rgba(10, 10, 10, 0.08)"
        strokeWidth="3"
      />
      <path
        d="M 210 550 C 292 496, 372 442, 434 366 C 472 320, 508 288, 544 264"
        fill="none"
        stroke="rgba(255, 255, 255, 0.16)"
        strokeWidth="3"
      />
    </svg>
  );
}

function ProviderGlyph({
  color,
  provider,
  size,
}: {
  color: string;
  provider: string;
  size: number;
}) {
  if (provider === 'fal') {
    return (
      <svg
        aria-hidden="true"
        fill={color}
        height={size}
        viewBox="0 0 48 48"
        width={size}
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          clipRule="evenodd"
          d="M30.1574 0.740479C30.9676 0.740479 31.6169 1.39923 31.6944 2.20567C32.3853 9.39891 38.1102 15.1234 45.3039 15.8142C46.1104 15.8917 46.7692 16.541 46.7692 17.3511V30.8959C46.7692 31.706 46.1104 32.3553 45.3039 32.4328C38.1102 33.1236 32.3853 38.8481 31.6944 46.0414C31.6169 46.8478 30.9676 47.5065 30.1574 47.5065H16.6118C15.8016 47.5065 15.1523 46.8478 15.0748 46.0414C14.384 38.8481 8.65901 33.1236 1.46528 32.4328C0.658799 32.3553 0 31.706 0 30.8959V17.3511C0 16.541 0.658803 15.8917 1.46529 15.8142C8.65902 15.1234 14.384 9.39891 15.0748 2.20567C15.1523 1.39923 15.8016 0.740479 16.6118 0.740479H30.1574ZM9.39037 24.0839C9.39037 31.865 15.6915 38.1728 23.4644 38.1728C31.2373 38.1728 37.5385 31.865 37.5385 24.0839C37.5385 16.3028 31.2373 9.99498 23.4644 9.99498C15.6915 9.99498 9.39037 16.3028 9.39037 24.0839Z"
          fillRule="evenodd"
        />
      </svg>
    );
  }
  if (provider === 'replicate') {
    return (
      <svg
        aria-hidden="true"
        fill={color}
        height={size}
        viewBox="0 0 1000 1000"
        width={size}
        xmlns="http://www.w3.org/2000/svg"
      >
        <polygon points="1000,427.6 1000,540.6 603.4,540.6 603.4,1000 477,1000 477,427.6" />
        <polygon points="1000,213.8 1000,327 364.8,327 364.8,1000 238.4,1000 238.4,213.8" />
        <polygon points="1000,0 1000,113.2 126.4,113.2 126.4,1000 0,1000 0,0" />
      </svg>
    );
  }
  if (provider === 'elevenlabs') {
    return (
      <svg
        aria-hidden="true"
        fill={color}
        height={size}
        viewBox="0 0 24 24"
        width={size}
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d="M5 0h5v24H5V0zM14 0h5v24h-5V0z" />
      </svg>
    );
  }
  if (provider === 'higgsfield') {
    return (
      <svg
        aria-hidden="true"
        fill={color}
        height={size}
        viewBox="0 0 20 20"
        width={size}
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d="M18.3498 9.83713L18.3339 9.65759C18.1831 7.93447 17.0963 4.69261 14.0816 4.69261C11.8445 4.69261 10.1545 6.97097 8.66311 8.97967C7.47302 10.5883 6.4419 11.9683 5.3073 11.9683C5.00574 11.9357 4.61708 11.7805 4.3792 11.4294C4.16497 11.1108 4.10948 10.7026 4.22046 10.2126C4.39489 9.43684 5.39463 8.7182 6.44963 7.95063C7.02864 7.54238 7.6238 7.10955 8.03634 6.69311C9.22643 5.5091 9.82932 4.65164 9.82932 3.2717C9.82932 1.89176 9.09157 1.20565 8.47276 0.911636C7.23514 0.323844 5.41851 0.666781 4.26026 1.69583C4.08583 1.85922 3.91117 2.01418 3.75243 2.16119C2.58622 3.23097 1.80094 3.95781 0 3.40232V5.63972C2.38791 6.72588 4.39512 4.65164 5.15675 3.69633C5.74372 3.06758 6.36253 2.70006 6.82283 2.70006H6.84671C7.05298 2.70825 7.22741 2.78995 7.35454 2.93696C7.56081 3.18204 7.64018 3.46786 7.60038 3.78622C7.51305 4.45594 6.83875 5.23967 5.60113 6.09713C4.14928 7.10159 1.7218 8.78374 1.53122 10.8987C1.3884 12.4177 2.15003 13.9365 3.34012 14.5243C6.11669 15.8798 7.80665 13.5444 9.5994 11.0783C10.9719 9.1756 12.273 7.37103 14.0818 7.37103C15.7081 7.37103 16.311 8.75916 16.311 9.63301V9.80459L16.1523 9.83713C12.2095 10.5558 10.0595 14.3611 10.0595 16.1167C10.0595 17.8724 11.5034 19.375 13.2804 19.375C15.359 19.375 17.9293 17.5458 18.3419 12.4013L18.3578 12.2136H20V9.83737H18.3498V9.83713ZM16.1998 12.4746C15.8826 15.5531 14.3513 16.9904 13.4232 16.9904C13.0027 16.9904 12.4158 16.631 12.4158 15.9615C12.4158 15.2104 13.5026 12.932 15.946 12.2543L16.2316 12.1808L16.1998 12.4748V12.4746Z" />
      </svg>
    );
  }
  return null;
}

function summarizeModelPricing(model: PublicModelDetail): {
  heroValue: string;
  secondaryLine: string;
  unitLabel: string;
} {
  const margin = model.marginMultiplier || 1.5;
  const activeWithRates = model.providers.filter(
    (offer) => offer.isActive && offer.minUnitPriceUsd !== null,
  );
  const unit =
    activeWithRates[0]?.billingUnit ??
    (model.pricingType === 'per-second' ? 'second' : 'output');
  const unitLabel = UNIT_SHORT[unit] ?? unit;

  if (activeWithRates.length > 0) {
    const effectivePrices = activeWithRates.map((offer) => {
      const base = offer.minUnitPriceUsd ?? Infinity;
      return offer.isPromotionActive && offer.promoDiscountPct
        ? base * (1 - offer.promoDiscountPct / 100)
        : base;
    });
    const minEffective = Math.min(...effectivePrices);
    const minProvider = Math.min(
      ...activeWithRates.map((offer) => offer.minUnitPriceUsd ?? Infinity),
    );
    const maxProvider = Math.max(
      ...activeWithRates.map(
        (offer) => offer.maxUnitPriceUsd ?? offer.minUnitPriceUsd ?? 0,
      ),
    );
    const minSell = minProvider * margin;
    const maxSell = maxProvider * margin;
    const minCredits = Math.ceil(Number((minSell / 0.01).toFixed(6)));
    const maxCredits = Math.ceil(Number((maxSell / 0.01).toFixed(6)));
    const creditRange =
      minCredits === maxCredits
        ? `${minCredits} cr/${unitLabel}`
        : `${minCredits}-${maxCredits} cr/${unitLabel}`;

    return {
      heroValue: `${formatUsd(minEffective)}/${unitLabel}`,
      secondaryLine: `${creditRange} · Auto-routed`,
      unitLabel,
    };
  }

  return {
    heroValue: `${model.cost} cr`,
    secondaryLine: model.costPerUnit
      ? `${model.costPerUnit} cr/${unitLabel} base · Genfeed`
      : 'Live registry pricing',
    unitLabel,
  };
}

function buildCapabilitySummary(model: PublicModelDetail): string {
  const parts: string[] = [];
  if (model.durations.length >= 2) {
    const min = Math.min(...model.durations);
    const max = Math.max(...model.durations);
    parts.push(`${min}-${max}s`);
  } else if (model.defaultDuration) {
    parts.push(`${model.defaultDuration}s`);
  }
  if (model.hasAudioToggle) parts.push('Native Audio');
  if (model.hasEndFrame) parts.push('First + Last Frame');
  if (model.maxReferences && model.maxReferences > 1) {
    parts.push(`${model.maxReferences} Refs`);
  }
  if (parts.length === 0 && model.qualityTier) {
    parts.push(`${titleCase(model.qualityTier)} Quality`);
  }
  return parts.slice(0, 3).join(' · ');
}

function fitHeadlineSize(label: string): number {
  const length = label.trim().length;
  if (length <= 10) return 68;
  if (length <= 15) return 56;
  if (length <= 21) return 46;
  return 38;
}

/**
 * Dynamic 1200x630 Open Graph / X `summary_large_image` card for any public
 * Genfeed model (`/og/models/[slug]`), aligned with the G3 integration-card
 * visual system: `#0A0A0A` ink canvas, Satoshi Black uppercase typography,
 * vibrant layered paper-cut provider panel, and the circular `×` seam badge.
 */
export async function renderModelOg(
  model: PublicModelDetail,
): Promise<ImageResponse> {
  const fonts = await loadSatoshiBlackSatoriFonts();
  const pricing = summarizeModelPricing(model);
  const specsLine = buildCapabilitySummary(model);

  const activeProviders = model.providers.filter((offer) => offer.isActive);
  const candidateProviders = activeProviders.length
    ? activeProviders
    : model.providers;
  const uniqueProviders = [
    ...new Map(
      candidateProviders.map((offer) => [offer.provider, offer]),
    ).values(),
  ].slice(0, 3);

  const promoOffer = candidateProviders.find(
    (offer) => offer.isPromotionActive,
  );
  const cheapestOffer =
    promoOffer ??
    candidateProviders.find((offer) => offer.isCheapest) ??
    uniqueProviders[0];
  const leadProvider = (
    cheapestOffer?.provider ?? model.provider
  ).toLowerCase();

  const panelHex = PROVIDER_PANEL_HEX[leadProvider] ?? DEFAULT_PANEL_HEX;
  const panelInk = resolvePanelInk(panelHex);
  const panelInkMuted = rgbaFromHex(panelInk, 0.72);
  const panelRule = rgbaFromHex(panelInk, 0.22);
  const panelTrack = rgbaFromHex(panelInk, 0.16);
  const panelChipBg = rgbaFromHex(panelInk, 0.12);

  const displayName = model.label.toUpperCase();
  const headlineSize = fitHeadlineSize(displayName);
  const subHeadlineSize = Math.min(48, Math.max(36, headlineSize - 8));

  const providerDisplay = uniqueProviders.map((offer) => {
    const base = offer.minUnitPriceUsd;
    const effective =
      base !== null && offer.isPromotionActive && offer.promoDiscountPct
        ? base * (1 - offer.promoDiscountPct / 100)
        : base;
    return { effective, offer };
  });
  const maxBarPrice = Math.max(
    ...providerDisplay.map((item) => item.effective ?? 0.01),
    0.01,
  );

  const badgeSize = 98;
  const badgeLeft = PANEL_LEFT - Math.round(badgeSize / 2);
  const badgeTop = PANEL_TOP + Math.round((PANEL_HEIGHT - badgeSize) / 2);

  return new ImageResponse(
    <div
      style={{
        backgroundColor: INK,
        color: PAPER,
        display: 'flex',
        fontFamily: 'Satoshi',
        height: '100%',
        position: 'relative',
        width: '100%',
      }}
    >
      {/* Left column: Genfeed G mark, bold uppercase Satoshi Black headline, CTA */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
          justifyContent: 'space-between',
          left: 52,
          paddingBottom: 50,
          paddingTop: 50,
          position: 'absolute',
          top: 0,
          width: 526,
        }}
      >
        {/* Top-left Genfeed G mark */}
        <div
          style={{
            alignItems: 'center',
            display: 'flex',
            justifyContent: 'space-between',
            width: '100%',
          }}
        >
          <BrandMark fill={PAPER} size={108} />
        </div>

        {/* Lower-left uppercase G3 headline block */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            marginTop: 'auto',
          }}
        >
          <div
            style={{
              color: panelHex,
              display: 'flex',
              fontSize: 19,
              fontWeight: 900,
              letterSpacing: '0.09em',
              marginBottom: 14,
              textTransform: 'uppercase',
            }}
          >
            {promoOffer?.promoDiscountPct
              ? `${providerLabel(promoOffer.provider)} -${Math.round(promoOffer.promoDiscountPct)}% PROMO`
              : `${titleCase(model.category)} · ${uniqueProviders.length || 1} ${uniqueProviders.length === 1 ? 'Provider' : 'Providers'}`}
          </div>
          <div
            style={{
              color: PAPER,
              display: 'flex',
              flexDirection: 'column',
              fontWeight: 900,
              letterSpacing: '-0.025em',
              lineHeight: 0.96,
              textTransform: 'uppercase',
            }}
          >
            <div style={{ display: 'flex', fontSize: headlineSize }}>
              {displayName}
            </div>
            <div
              style={{
                display: 'flex',
                fontSize: subHeadlineSize,
                marginTop: 6,
              }}
            >
              NOW IN GENFEED
            </div>
          </div>

          <div
            style={{
              alignItems: 'center',
              display: 'flex',
              gap: 14,
              marginTop: 34,
            }}
          >
            <div
              style={{
                color: PAPER,
                display: 'flex',
                fontSize: 27,
                fontWeight: 900,
                letterSpacing: '0.03em',
                lineHeight: 1,
              }}
            >
              genfeed.ai
            </div>
            <div
              style={{
                color: 'rgba(252, 252, 253, 0.45)',
                display: 'flex',
                fontSize: 20,
                fontWeight: 500,
                lineHeight: 1,
              }}
            >
              /models/{model.slug}
            </div>
          </div>
        </div>
      </div>

      {/* Right vibrant rounded panel with layered SVG paper-cut curves */}
      <div
        style={{
          backgroundColor: panelHex,
          borderRadius: PANEL_RADIUS,
          color: panelInk,
          display: 'flex',
          flexDirection: 'column',
          height: PANEL_HEIGHT,
          justifyContent: 'space-between',
          left: PANEL_LEFT,
          overflow: 'hidden',
          padding: '40px 42px 38px 66px',
          position: 'absolute',
          top: PANEL_TOP,
          width: PANEL_WIDTH,
        }}
      >
        <PaperCutArtwork panelHex={panelHex} panelInk={panelInk} />

        {/* Panel top bar: lead provider mark + promo/status pill */}
        <div
          style={{
            alignItems: 'center',
            display: 'flex',
            justifyContent: 'space-between',
            position: 'relative',
            width: '100%',
          }}
        >
          <div
            style={{
              alignItems: 'center',
              display: 'flex',
              gap: 12,
            }}
          >
            <ProviderGlyph color={panelInk} provider={leadProvider} size={32} />
            <div
              style={{
                display: 'flex',
                fontSize: 19,
                fontWeight: 900,
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
              }}
            >
              {providerLabel(leadProvider)}
            </div>
          </div>

          <div
            style={{
              backgroundColor: promoOffer ? panelInk : panelChipBg,
              borderRadius: 999,
              color: promoOffer ? panelHex : panelInk,
              display: 'flex',
              fontSize: 15,
              fontWeight: 900,
              letterSpacing: '0.07em',
              padding: '7px 14px',
              textTransform: 'uppercase',
            }}
          >
            {promoOffer?.promoDiscountPct
              ? `-${Math.round(promoOffer.promoDiscountPct)}% PROMO`
              : `${titleCase(model.category)} MODEL`}
          </div>
        </div>

        {/* Center hero rate readout */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            position: 'relative',
          }}
        >
          <div
            style={{
              color: panelInkMuted,
              display: 'flex',
              fontSize: 15,
              fontWeight: 700,
              letterSpacing: '0.1em',
              textTransform: 'uppercase',
            }}
          >
            Best Live Route · From
          </div>
          <div
            style={{
              color: panelInk,
              display: 'flex',
              fontSize: pricing.heroValue.length > 9 ? 60 : 74,
              fontWeight: 900,
              letterSpacing: '-0.03em',
              lineHeight: 0.98,
              marginTop: 6,
            }}
          >
            {pricing.heroValue}
          </div>
          <div
            style={{
              color: panelInkMuted,
              display: 'flex',
              fontSize: 20,
              fontWeight: 700,
              marginTop: 8,
            }}
          >
            {pricing.secondaryLine}
          </div>
        </div>

        {/* Bottom live provider comparison bars + specs */}
        <div
          style={{
            borderTop: `2px solid ${panelRule}`,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            paddingTop: 20,
            position: 'relative',
            width: '100%',
          }}
        >
          {providerDisplay.map(({ effective, offer }) => {
            const widthPct =
              effective !== null
                ? Math.max(24, Math.round((effective / maxBarPrice) * 100))
                : 45;
            const isLead =
              offer.isPromotionActive ||
              offer.isCheapest ||
              offer.provider.toLowerCase() === leadProvider;
            return (
              <div
                key={offer.provider}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div
                  style={{
                    alignItems: 'center',
                    display: 'flex',
                    fontSize: 17,
                    fontWeight: 900,
                    justifyContent: 'space-between',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      letterSpacing: '0.02em',
                      textTransform: 'uppercase',
                    }}
                  >
                    {providerLabel(offer.provider)}
                    {offer.isPromotionActive
                      ? ' · PROMO'
                      : offer.isCheapest
                        ? ' · BEST'
                        : ''}
                  </div>
                  <div style={{ display: 'flex' }}>
                    {effective !== null
                      ? `${formatUsd(effective)}/${pricing.unitLabel}`
                      : 'Tracked'}
                  </div>
                </div>
                <div
                  style={{
                    backgroundColor: panelTrack,
                    borderRadius: 999,
                    display: 'flex',
                    height: 9,
                    width: '100%',
                  }}
                >
                  <div
                    style={{
                      backgroundColor: isLead ? panelInk : panelInkMuted,
                      borderRadius: 999,
                      display: 'flex',
                      height: 9,
                      width: `${widthPct}%`,
                    }}
                  />
                </div>
              </div>
            );
          })}

          {specsLine ? (
            <div
              style={{
                color: panelInkMuted,
                display: 'flex',
                fontSize: 15,
                fontWeight: 700,
                letterSpacing: '0.04em',
                marginTop: 6,
                textTransform: 'uppercase',
              }}
            >
              {specsLine}
            </div>
          ) : null}
        </div>
      </div>

      {/* Circular × cutout connector badge straddling the left edge of the panel */}
      <div
        style={{
          alignItems: 'center',
          backgroundColor: INK,
          borderRadius: 999,
          display: 'flex',
          height: badgeSize,
          justifyContent: 'center',
          left: badgeLeft,
          position: 'absolute',
          top: badgeTop,
          width: badgeSize,
        }}
      >
        <div
          style={{
            alignItems: 'center',
            backgroundColor: panelHex,
            borderRadius: 999,
            display: 'flex',
            height: badgeSize - 20,
            justifyContent: 'center',
            width: badgeSize - 20,
          }}
        >
          <svg
            aria-hidden="true"
            fill="none"
            height={36}
            stroke={panelInk}
            strokeLinecap="round"
            strokeWidth={11}
            viewBox="0 0 40 40"
            width={36}
            xmlns="http://www.w3.org/2000/svg"
          >
            <path d="M6 6L34 34M34 6L6 34" />
          </svg>
        </div>
      </div>
    </div>,
    {
      ...MARKETING_OG_SIZE,
      fonts,
      headers: {
        'Cache-Control': 'public, max-age=300, stale-while-revalidate=3600',
      },
    },
  );
}
