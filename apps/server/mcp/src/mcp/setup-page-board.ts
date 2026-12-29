import { cdnAsset } from '@genfeedai/helpers/media/cdn/cdn.helper';
import { staticSurfaceClassNames } from '@genfeedai/ui/static/surface';

const homeMedia = (file: string): string =>
  cdnAsset(`/assets/site/home/formats/${file}`);

const CROSSHAIRS = ['tl', 'tr', 'bl', 'br']
  .map(
    (corner) =>
      `<svg class="crosshair crosshair-${corner}" viewBox="0 0 9 9" aria-hidden="true"><path d="M4.5 0v9M0 4.5h9" /></svg>`,
  )
  .join('');

/** The website's grid frame: a hairline border with a mark on each corner. */
export function renderFrame(content: string): string {
  return `<div class="frame">${CROSSHAIRS}${content}</div>`;
}

function renderCaption(label: string, destination: string): string {
  return `<div><span class="tile-label">${label}</span><span class="board-hint">${destination}</span></div>`;
}

function renderVideoTile(params: {
  alt: string;
  className: string;
  clip: string;
  destination: string;
  label: string;
}): string {
  const { alt, className, clip, destination, label } = params;
  return `<li class="tile tile-tall ${className}">
          <video class="tile-media" poster="${homeMedia(`${clip}-poster.webp`)}" preload="none" loop muted playsinline aria-label="${alt}">
            <source src="${homeMedia(`${clip}.webm`)}" type="video/webm" />
            <source src="${homeMedia(`${clip}.mp4`)}" type="video/mp4" />
          </video>
          <div class="tile-over">${renderCaption(label, destination)}</div>
          <button class="play" type="button" data-play aria-pressed="false" aria-label="Play ${label.toLowerCase()}">
            <svg class="play-shape" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
            <svg class="pause-shape" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z" /></svg>
          </button>
        </li>`;
}

/**
 * One request and the drafts it returns: the marketing homepage's campaign
 * board, with the same example brand, words and media.
 */
export function renderCampaignBoard(): string {
  return renderFrame(`
      <div class="board-request">
        <div><span class="board-hint">You asked</span>&ldquo;Launch the hydration serum this week.&rdquo;</div>
        <span class="${staticSurfaceClassNames.badge}">Ready for review</span>
      </div>
      <ul class="board">
        ${renderVideoTile({
          alt: 'Generated short-form video staged for a reels campaign',
          className: 'tile-reel',
          clip: 'reels',
          destination: 'Reels, TikTok, Shorts',
          label: 'Short-form video',
        })}
        <li class="tile tile-text">
          <div>
            <div class="post"><span class="post-author">Maison Dune</span> <span class="post-channel">on X</span><p>Your skin drinks first. Eight hours of hydration in one step. Out Friday.</p></div>
            <div class="post"><span class="post-author">Maison Dune</span> <span class="post-channel">on LinkedIn</span><p>The Dune Hydra Serum is out Friday. Eight hours of hydration, one step.</p></div>
          </div>
          ${renderCaption('Posts', 'X, LinkedIn, Threads')}
        </li>
        <li class="tile">
          <img class="tile-media" src="${homeMedia('images-poster.webp')}" alt="Generated product photography for a launch campaign" loading="lazy" />
          <div class="tile-over">${renderCaption('Images', 'Instagram, Pinterest, your store')}</div>
        </li>
        ${renderVideoTile({
          alt: 'Generated presenter clip for a spoken campaign asset',
          className: 'tile-presenter',
          clip: 'avatars',
          destination: 'One face, one voice',
          label: 'Presenter video',
        })}
        <li class="tile tile-wide tile-text">
          <div>
            <span class="board-hint">Subject</span>
            <p class="mail-subject">The serum lands Friday</p>
            <p class="mail-body">Hi Anna, the Dune Hydra Serum ships Friday. Here is what is inside.</p>
          </div>
          ${renderCaption('Newsletters', 'Your list')}
        </li>
      </ul>`);
}
