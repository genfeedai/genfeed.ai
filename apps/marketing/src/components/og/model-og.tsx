import { MARKETING_OG_SIZE } from '@data/marketing-og.data';
import type { PublicModelDetail } from '@genfeedai/contracts/interfaces';
import { loadMarketingSatoriFonts } from '@genfeedai/fonts/og';
import { BrandMark } from '@web-components/og/brand-mark';
import { ImageResponse } from 'next/og';

const TRAILING_ZERO_PATTERN = /0$/;
const WORD_SEPARATOR_PATTERN = /[-_]/;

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
  return titleCase(provider);
}

function summarizeModelPricing(model: PublicModelDetail): {
  headline: string;
  subline: string;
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

    if (Math.abs(maxSell - minSell) < 1e-6) {
      return {
        headline: `${minCredits} cr/${unitLabel}`,
        subline: `${formatUsd(minSell)}/${unitLabel} (${formatUsd(minProvider)} provider)`,
        unitLabel,
      };
    }
    return {
      headline: `${minCredits}–${maxCredits} cr/${unitLabel}`,
      subline: `${formatUsd(minSell)}–${formatUsd(maxSell)}/${unitLabel} across tiers`,
      unitLabel,
    };
  }

  return {
    headline: `${model.cost} credits`,
    subline: model.costPerUnit
      ? `${model.costPerUnit} cr/${unitLabel} base`
      : 'Live registry pricing',
    unitLabel,
  };
}

function buildCapabilityPills(model: PublicModelDetail): string[] {
  const pills: string[] = [];
  if (model.durations.length >= 2) {
    const min = Math.min(...model.durations);
    const max = Math.max(...model.durations);
    pills.push(`${min}–${max}s`);
  } else if (model.defaultDuration) {
    pills.push(`${model.defaultDuration}s`);
  }
  if (model.hasAudioToggle) pills.push('Native Audio');
  if (model.hasEndFrame) pills.push('First + Last Frame');
  if (model.maxReferences && model.maxReferences > 1) {
    pills.push(`Up to ${model.maxReferences} Refs`);
  }
  if (model.qualityTier) pills.push(`${titleCase(model.qualityTier)} Quality`);
  return pills.slice(0, 4);
}

/**
 * Dynamic 1200x630 Open Graph / X `summary_large_image` card for any public
 * Genfeed model (`/og/models/[slug]`), showcasing live pricing, multi-provider
 * routing, active promotions, and capabilities.
 */
export async function renderModelOg(
  model: PublicModelDetail,
): Promise<ImageResponse> {
  const fonts = await loadMarketingSatoriFonts();
  const pricing = summarizeModelPricing(model);
  const pills = buildCapabilityPills(model);
  const activeProviders = model.providers.filter((offer) => offer.isActive);
  const uniqueProviders = [
    ...new Map(
      (activeProviders.length ? activeProviders : model.providers).map(
        (offer) => [offer.provider, offer],
      ),
    ).values(),
  ].slice(0, 4);
  const promoOffer = model.providers.find((offer) => offer.isPromotionActive);
  const headlineSize =
    model.label.length > 22 ? 64 : model.label.length > 14 ? 76 : 88;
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

  return new ImageResponse(
    <div
      style={{
        backgroundColor: '#0b0c0d',
        backgroundImage:
          'radial-gradient(circle at 88% 18%, rgba(250, 246, 237, 0.09) 0%, rgba(11, 12, 13, 0) 48%)',
        color: '#faf6ed',
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        justifyContent: 'space-between',
        padding: '46px 56px',
        width: '100%',
      }}
    >
      {/* Top row: Brand mark + Category + Promo badge */}
      <div
        style={{
          alignItems: 'center',
          display: 'flex',
          justifyContent: 'space-between',
          width: '100%',
        }}
      >
        <div
          style={{
            alignItems: 'center',
            display: 'flex',
            fontFamily: 'Satoshi',
            fontSize: 28,
            gap: 14,
          }}
        >
          <BrandMark fill="#faf6ed" size={40} />
          <div style={{ display: 'flex', fontWeight: 700 }}>genfeed.ai</div>
        </div>
        <div style={{ alignItems: 'center', display: 'flex', gap: 12 }}>
          {promoOffer ? (
            <div
              style={{
                backgroundColor: 'rgba(245, 158, 11, 0.16)',
                border: '1px solid rgba(245, 158, 11, 0.48)',
                borderRadius: 999,
                color: '#fbbf24',
                display: 'flex',
                fontFamily: 'Satoshi',
                fontSize: 18,
                fontWeight: 700,
                padding: '7px 16px',
              }}
            >
              {promoOffer.promoDiscountPct
                ? `${providerLabel(promoOffer.provider)} -${Math.round(promoOffer.promoDiscountPct)}% PROMO`
                : `${providerLabel(promoOffer.provider)} PROMO LIVE`}
            </div>
          ) : null}
          <div
            style={{
              backgroundColor: 'rgba(250, 246, 237, 0.08)',
              border: '1px solid rgba(250, 246, 237, 0.18)',
              borderRadius: 999,
              color: '#faf6ed',
              display: 'flex',
              fontFamily: 'Satoshi',
              fontSize: 18,
              fontWeight: 700,
              letterSpacing: '0.06em',
              padding: '7px 16px',
              textTransform: 'uppercase',
            }}
          >
            {titleCase(model.category)} Model
          </div>
        </div>
      </div>

      {/* Main split: Model title & specs on left, Pricing & Provider bars on right */}
      <div
        style={{
          alignItems: 'center',
          display: 'flex',
          gap: 44,
          justifyContent: 'space-between',
          width: '100%',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            maxWidth: 620,
          }}
        >
          <div
            style={{
              display: 'flex',
              fontFamily: 'Zodiak',
              fontSize: headlineSize,
              fontWeight: 400,
              letterSpacing: '-0.035em',
              lineHeight: 1.02,
            }}
          >
            {model.label}
          </div>
          <div
            style={{
              color: 'rgba(250, 246, 237, 0.62)',
              display: 'flex',
              fontFamily: 'Satoshi',
              fontSize: 22,
              marginTop: 14,
            }}
          >
            {model.key}
          </div>
          {pills.length > 0 ? (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 10,
                marginTop: 26,
              }}
            >
              {pills.map((pill) => (
                <div
                  key={pill}
                  style={{
                    backgroundColor: 'rgba(250, 246, 237, 0.06)',
                    border: '1px solid rgba(250, 246, 237, 0.15)',
                    borderRadius: 10,
                    color: '#faf6ed',
                    display: 'flex',
                    fontFamily: 'Satoshi',
                    fontSize: 18,
                    padding: '8px 14px',
                  }}
                >
                  {pill}
                </div>
              ))}
            </div>
          ) : null}
        </div>

        {/* Right pricing + provider comparison card */}
        <div
          style={{
            backgroundColor: '#141619',
            border: '1px solid rgba(250, 246, 237, 0.14)',
            borderRadius: 20,
            display: 'flex',
            flexDirection: 'column',
            gap: 18,
            padding: '28px 30px',
            width: 430,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div
              style={{
                color: 'rgba(250, 246, 237, 0.56)',
                display: 'flex',
                fontFamily: 'Satoshi',
                fontSize: 15,
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
              }}
            >
              Genfeed Router Price
            </div>
            <div
              style={{
                color: '#faf6ed',
                display: 'flex',
                fontFamily: 'Satoshi',
                fontSize: 44,
                fontWeight: 700,
                letterSpacing: '-0.02em',
                marginTop: 4,
              }}
            >
              {pricing.headline}
            </div>
            <div
              style={{
                color: 'rgba(250, 246, 237, 0.68)',
                display: 'flex',
                fontFamily: 'Satoshi',
                fontSize: 18,
                marginTop: 4,
              }}
            >
              {pricing.subline}
            </div>
          </div>

          <div
            style={{
              backgroundColor: 'rgba(250, 246, 237, 0.1)',
              display: 'flex',
              height: 1,
              width: '100%',
            }}
          />

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div
              style={{
                color: 'rgba(250, 246, 237, 0.56)',
                display: 'flex',
                fontFamily: 'Satoshi',
                fontSize: 14,
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
              }}
            >
              Live Providers ({uniqueProviders.length})
            </div>
            {providerDisplay.map(({ effective, offer }) => {
              const widthPct =
                effective !== null
                  ? Math.max(22, Math.round((effective / maxBarPrice) * 100))
                  : 40;
              return (
                <div
                  key={offer.provider}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      fontFamily: 'Satoshi',
                      fontSize: 17,
                      justifyContent: 'space-between',
                    }}
                  >
                    <div style={{ display: 'flex', fontWeight: 700 }}>
                      {providerLabel(offer.provider)}
                      {offer.isCheapest ? ' · Best route' : ''}
                    </div>
                    <div
                      style={{
                        color: 'rgba(250, 246, 237, 0.78)',
                        display: 'flex',
                      }}
                    >
                      {effective !== null
                        ? `From ${formatUsd(effective)}/${pricing.unitLabel}`
                        : 'Tracked'}
                    </div>
                  </div>
                  <div
                    style={{
                      backgroundColor: 'rgba(250, 246, 237, 0.08)',
                      borderRadius: 999,
                      display: 'flex',
                      height: 8,
                      width: '100%',
                    }}
                  >
                    <div
                      style={{
                        backgroundColor: offer.isPromotionActive
                          ? '#fbbf24'
                          : offer.isCheapest
                            ? '#34d399'
                            : '#60a5fa',
                        borderRadius: 999,
                        display: 'flex',
                        height: 8,
                        width: `${widthPct}%`,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Footer */}
      <div
        style={{
          alignItems: 'center',
          borderTop: '1px solid rgba(250, 246, 237, 0.12)',
          color: 'rgba(250, 246, 237, 0.6)',
          display: 'flex',
          fontFamily: 'Satoshi',
          fontSize: 19,
          justifyContent: 'space-between',
          paddingTop: 20,
          width: '100%',
        }}
      >
        <div style={{ display: 'flex' }}>genfeed.ai/models/{model.slug}</div>
        <div style={{ display: 'flex' }}>
          Multi-provider router · Live price &amp; promo tracking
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
