import { GIFT_PALETTES, type GiftSlug } from '@data/gift-palette';

const gold = '#ffda87';
const cream = '#fff2dc';
const berry = '#ff6861';
const mint = '#87dbc0';

function repeat(count: number, draw: (index: number) => string) {
  return Array.from({ length: count }, (_, i) => draw(i)).join('');
}

function star(x: number, y: number, size: number) {
  return `<path fill="${gold}" transform="translate(${x} ${y}) scale(${size / 10})" d="M0 -12Q1 -1 9 0Q1 1 0 12Q-1 1 -9 0Q-1 -1 0 -12"/>`;
}
const heart = `<path fill="${berry}" d="M0 113C-230 -37 -66 -173 0 -70C66 -173 230 -37 0 113"/>`;
const petals = repeat(
  8,
  (i) => `<ellipse rx="34" ry="64" cy="-66" transform="rotate(${45 * i})"/>`,
);
const flower = `<g fill="${berry}">${petals}</g><circle r="49" fill="${gold}"/><circle r="32" fill="#f58939"/>`;
const crescent = `<path fill="${gold}" d="M0 -140A140 140 0 1 0 140 0A112 112 0 0 1 0 -140"/>`;
const flame = `<path fill="${gold}" d="M0 0Q-32 -6 0 -49Q32 -6 0 0"/>`;
const rings = `<g fill="none" stroke-width="20"><circle cx="-49" r="87" stroke="${gold}"/><circle cx="49" r="87" stroke="${cream}"/><path stroke="${gold}" d="M38 0A87 87 0 0 0 -49 -87"/></g>`;
const leaf = `<path fill="currentColor" d="M0 113L-7 58L-99 72L-82 48L-143 -8L-110 -13L-121 -62L-73 -45L-62 -72L-34 -26L-47 -115L-22 -100L0 -145L22 -100L47 -115L34 -26L62 -72L73 -45L121 -62L110 -13L143 -8L82 48L99 72L7 58L0 113"/>`;
const gift = `<path fill="${berry}" d="M-111 -42H111V119H-111Z"/><path fill="#eb404a" d="M-124 -62H124V-13H-124Z"/><path stroke="${gold}" stroke-width="23" fill="none" d="M0 119V-62C-192 -69 -52 -198 0 -62C52 -198 192 -69 0 -62"/>`;

// The central illustration, drawn around the origin of the medallion.
const motifs: Record<GiftSlug, string> = {
  gifts: gift,
  'valentines-day': `${heart}<path fill="#ed364e" d="M0 -70C66 -173 230 -37 0 113Z"/><path fill="#ffb196" d="M0 -70L-84 -95L-113 -25L-58 -10Z"/><path fill="#ff8d80" d="M0 -70L-58 -10L0 113Z"/><path fill="#bf2149" d="M0 113L54 -10L112 -24Q110 36 0 113Z"/>${star(-58, -36, 23)}${star(60, 12, 10)}`,
  anniversary: `${rings}<g transform="translate(0 -99) scale(.38)">${heart}</g>`,
  wedding: rings + star(48, -94, 32) + star(84, -121, 12),
  birthday:
    repeat(
      3,
      (i) =>
        `<g transform="translate(${(i - 1) * 65} -62)">${flame}<rect width="15" height="62" x="-7" fill="${mint}"/></g>`,
    ) +
    `<rect x="-120" y="-10" width="240" height="123" rx="18" fill="${berry}"/><path fill="${cream}" d="M-120 40V4Q-120 -20 -98 -20H98Q120 -20 120 4V40${'q-30 47 -60 0'.repeat(4)}"/><path stroke="${gold}" stroke-width="11" d="M-144 115H144"/>`,
  'new-baby': crescent + star(62, -53, 30) + star(92, -86, 14),
  'pet-memorial': `${repeat(
    4,
    (i) =>
      `<ellipse transform="rotate(${(i - 1.5) * 35})" cy="-100" rx="24" ry="36" fill="${cream}"/>`,
  )}<g transform="translate(0 53) rotate(180) scale(.64)">${heart}</g>`,
  retirement:
    `<circle cy="-23" r="97" fill="${gold}"/><path fill="#286269" d="M-150 0H150V120H-150Z"/>` +
    repeat(
      4,
      (i) =>
        `<path stroke="${mint}" stroke-linecap="round" stroke-width="11" d="M${-136 + i * 22} ${i * 26 + 6}h${272 - i * 44}"/>`,
    ),
  'mothers-day': flower,
  'fathers-day': `<path fill="${mint}" d="M0 -144L32 -24L130 0L32 24L0 144L-32 24L-130 0L-32 -24Z"/><path fill="${gold}" d="M-90 90L-25 -25L90 -90L25 25Z"/><circle r="18" fill="${cream}"/>`,
  easter:
    `<path fill="${cream}" d="M0 -141C-102 -141 -177 133 0 133C177 133 102 -141 0 -141"/><path fill="none" stroke="${berry}" stroke-width="19" d="M-91 14l30 -24 30 24 31 -24 31 24 30 -24 30 24"/>` +
    repeat(
      3,
      (i) =>
        `<circle cx="${(i - 1) * 49}" cy="65" r="13" fill="#e69a3c"/><circle cx="${(i - 1) * 38}" cy="-62" r="10" fill="#53b098"/>`,
    ),
  hanukkah:
    `<path fill="none" stroke="${gold}" stroke-width="12" d="M0 -96V113M-66 113H66${repeat(4, (i) => `M${-32 * (i + 1)} -57v19a${32 * (i + 1)} ${32 * (i + 1)} 0 0 0 ${64 * (i + 1)} 0v-19`)}"/>` +
    repeat(
      9,
      (i) =>
        `<g transform="translate(${(i - 4) * 32} ${i === 4 ? -102 : -63}) scale(.7)">${flame}</g>`,
    ),
  diwali:
    `<g transform="translate(0 18) scale(3)">${flame}</g><ellipse cy="23" rx="137" ry="22" fill="${cream}"/><path fill="#fe744a" d="M-137 23Q0 62 137 23Q108 126 0 126Q-108 126 -137 23"/>` +
    repeat(
      7,
      (i) =>
        `<circle cx="${(i - 3) * 31}" cy="${83 - 2.8 * (3 - i) ** 2}" r="8" fill="${gold}"/>`,
    ),
  'eid-al-fitr':
    crescent + star(60, -53, 26) + star(89, -90, 12) + star(101, -23, 9),
  'eid-al-adha': `<path stroke="${gold}" stroke-width="6" d="M0 -165V-108"/><path fill="${gold}" d="M0 -119L72 -56V80L0 126L-72 80V-56Z"/><path fill="#8f493b" d="M-53 -43H53V71H-53Z"/>${star(0, 14, 39)}`,
  'thanksgiving-ca': `<g color="#ff9c4c">${leaf}</g>`,
  thanksgiving:
    `<path fill="${mint}" d="M-16 -57Q-25 -115 30 -132L44 -113Q10 -92 13 -57Z"/>` +
    repeat(
      5,
      (i) =>
        `<ellipse cx="${[-86, 86, -49, 49, 0][i]}" cy="17" rx="54" ry="${82 + i * 6}" fill="${['#dd593b', '#dd593b', '#f68237', '#f68237', '#ffad45'][i]}"/>`,
    ),
};

function valentineIllustration(subject: string | undefined, jewel: string) {
  if (subject === 'friends') {
    return `<g transform="translate(-65 -26) rotate(-17) scale(.65)">${jewel}</g><g transform="translate(57 33) rotate(15) scale(.68)">${jewel}</g>${star(56, -93, 19)}${star(-67, 89, 13)}`;
  }
  if (subject === 'abroad') {
    return `<g transform="rotate(-10)"><rect x="-124" y="-75" width="248" height="160" fill="${cream}" rx="10"/><path fill="#f3c492" d="M-122 80L0 -16L122 80Z"/><path fill="${gold}" d="M-123 -71L0 28L123 -71Z"/><g transform="scale(.45)">${jewel}</g></g>${star(67, -112, 17)}${star(-93, 118, 9)}`;
  }
  return jewel;
}

function illustrate(slug: GiftSlug, subject: string | undefined) {
  return slug === 'valentines-day'
    ? valentineIllustration(subject, motifs[slug])
    : motifs[slug];
}

const isGiftSlug = (slug: string): slug is GiftSlug =>
  Object.hasOwn(GIFT_PALETTES, slug);

/**
 * The event's illustration alone, without lettering or a ground: what a page
 * shows where it has no picture of its own.
 */
export function giftMedallion(slug: GiftSlug, subject?: string): string {
  const { halo } = GIFT_PALETTES[slug];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-260 -260 520 520"><circle r="182" fill="${halo}"/><g fill="none" stroke="${gold}"><circle r="239" stroke-opacity=".65"/><circle r="214" stroke-opacity=".5" stroke-width="20" stroke-dasharray="2 20.41"/></g>${repeat(4, (i) => `<g transform="rotate(${90 * i})">${star(0, -240, 18)}</g>`)}${illustrate(slug, subject)}</svg>`;
}

export function giftArtwork(
  requested: string,
  subject: string | undefined,
  rtl: boolean,
) {
  const slug = isGiftSlug(requested) ? requested : 'gifts';
  const { ink, halo } = GIFT_PALETTES[slug];
  const illustration = illustrate(slug, subject);
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
 <defs><radialGradient id="light"><stop stop-color="${halo}"/><stop offset="1" stop-color="${ink}"/></radialGradient></defs>
 <rect width="1200" height="630" fill="${ink}"/>
 <rect x="26" y="26" width="1148" height="578" rx="35" stroke="${gold}" stroke-opacity=".5" stroke-width="2" fill="none"/>
 <g transform="translate(${rtl ? 300 : 900} 315)">
 <circle r="270" fill="url(#light)"/>
 ${repeat(60, (i) => `<path transform="rotate(${6 * i})" stroke="${gold}" stroke-opacity=".55" stroke-width="2" d="M0 -226v${i % 5 === 0 ? 37 : 12}"/>`)}
 <circle r="239" stroke="${gold}" stroke-opacity=".65" fill="none"/>
 <circle r="182" fill="${halo}"/>
 ${repeat(12, (i) => `<g transform="rotate(${30 * i})">${star(0, -240, i % 3 === 0 ? 20 : 8)}</g>`)}
 ${subject === 'photos' ? `<g transform="rotate(-8)"><rect x="-116" y="-130" width="232" height="270" rx="8" fill="${cream}"/><rect x="-104" y="-118" width="208" height="208" fill="${ink}"/><g transform="translate(0 -14) scale(.64)">${illustration}</g>${star(87, 112, 12)}</g>` : illustration}
 </g>
 <g transform="translate(${rtl ? 865 : 335} 0)">${star(0, 135, 17)}${star(-41, 135, 7)}${star(41, 135, 7)}
 <path stroke="${gold}" d="M-113 489H113"/>${star(0, 489, 10)}</g></svg>`);
}
