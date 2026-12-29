/**
 * Page layout of the MCP setup page. It mirrors the marketing homepage (grid
 * frame, corner marks, campaign board) on the shared static-surface tokens,
 * because this server renders HTML without the website's Tailwind build.
 */

/** How long each agent holds the headline, matching the marketing homepage. */
export const HEADLINE_TURN_SECONDS = 2.4;

export const setupPageCss = `
* { box-sizing: border-box; }
html { background: var(--gf-bg-primary); }
body {
  min-height: 100vh;
  margin: 0;
  background: var(--gf-bg-primary);
  color: var(--gf-text-primary);
  font-family: var(--gf-font-sans);
  font-size: 14px;
  line-height: 20px;
  letter-spacing: -0.011em;
  -webkit-font-smoothing: antialiased;
}
h1, h2, h3, p, pre, ol, ul { margin: 0; padding: 0; }
ol, ul { list-style: none; }
button { font: inherit; cursor: pointer; }
a { color: inherit; text-decoration: none; }
:focus-visible { outline: 2px solid var(--gf-accent); outline-offset: 2px; }
.page { width: min(1232px, calc(100vw - 48px)); margin: 0 auto; }
.icon {
  width: 16px;
  height: 16px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.site-nav {
  display: flex;
  min-height: 80px;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
}
.brand { display: inline-flex; align-items: center; gap: 12px; font-size: 15px; font-weight: 600; }
.brand img { display: block; }
.brand-product { color: var(--gf-text-muted); font-weight: 500; }
.nav-links { display: flex; align-items: center; gap: 24px; }
.nav-link, .site-footer a { color: var(--gf-text-muted); transition: color 150ms ease-out; }
.nav-link:hover, .site-footer a:hover { color: var(--gf-text-primary); }
.hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 28px;
  padding: 72px 0 64px;
  text-align: center;
}
.hero h1 { font-size: 72px; font-weight: 600; line-height: 1.02; letter-spacing: -0.02em; }
.lede { max-width: 600px; color: var(--gf-text-muted); font-size: 18px; line-height: 28px; text-wrap: pretty; }
.headline-agents { display: inline-grid; vertical-align: bottom; }
.headline-agent {
  display: inline-flex;
  grid-area: 1 / 1;
  align-items: center;
  justify-content: center;
  gap: 0.22em;
  opacity: 0;
  animation: headline-turn linear infinite both;
}
.headline-agent .client-logo { width: 0.78em; height: 0.78em; }
@keyframes headline-turn {
  0% { opacity: 0; transform: translateY(0.25em); }
  2%, 10.5% { opacity: 1; transform: translateY(0); }
  12.5%, 100% { opacity: 0; transform: translateY(0.25em); }
}
.client-logo { display: block; flex: none; object-fit: contain; }
/* The OpenAI mark follows the visitor's system theme; this page is always dark. */
.client-logo-codex { filter: brightness(0) invert(1); }
.endpoint {
  display: flex;
  width: min(480px, 100%);
  align-items: center;
  gap: 8px;
  border: 1px solid var(--gf-border-strong);
  border-radius: 10px;
  background: var(--gf-bg-secondary);
  padding: 6px 6px 6px 18px;
}
.endpoint-url {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  font-size: 14px;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}
code, pre { font-family: "SF Mono", SFMono-Regular, Consolas, Menlo, monospace; letter-spacing: 0; }
.frame { position: relative; border: 1px solid var(--gf-border); }
.crosshair {
  position: absolute;
  z-index: 1;
  width: 9px;
  height: 9px;
  fill: none;
  stroke: var(--gf-text-faint);
  pointer-events: none;
}
.crosshair-tl { top: -5px; left: -5px; }
.crosshair-tr { top: -5px; right: -5px; }
.crosshair-bl { bottom: -5px; left: -5px; }
.crosshair-br { right: -5px; bottom: -5px; }
.tablist { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); border-bottom: 1px solid var(--gf-border); }
.tab {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 14px;
  border-right: 1px solid var(--gf-border);
  padding: 20px 18px;
  transition: background-color 150ms ease-out;
}
.tab:last-child { border-right: 0; }
.tab:hover { background: var(--gf-bg-secondary); }
.tab:focus-visible { outline-offset: -2px; }
.tab[aria-selected="true"] { background: var(--gf-bg-hover); }
.tab .icon { width: 24px; height: 24px; color: var(--gf-text-muted); }
.tab-text { min-width: 0; }
.tab-label { display: block; font-weight: 600; }
.tab-hint { display: block; color: var(--gf-text-muted); font-size: 12px; line-height: 18px; }
.tabpanel { display: none; }
.tabpanel.is-active { display: block; }
.steps { display: grid; min-height: 330px; grid-template-columns: minmax(0, 1.45fr) minmax(0, 1fr); }
.step { display: flex; min-width: 0; flex-direction: column; gap: 14px; padding: 32px; }
.step + .step { border-left: 1px solid var(--gf-border); }
.step-heading { display: flex; align-items: center; gap: 12px; }
.step-number {
  display: inline-grid;
  width: 22px;
  height: 22px;
  flex: none;
  place-items: center;
  border-radius: 50%;
  background: var(--gf-accent);
  color: var(--gf-accent-foreground);
  font-size: 12px;
  font-weight: 600;
}
.step-title { font-size: 20px; font-weight: 600; line-height: 28px; letter-spacing: -0.02em; }
.step-copy, .setup-note { color: var(--gf-text-muted); line-height: 22px; }
.setup-note { margin-top: 20px; }
.setup-note a { color: var(--gf-text-primary); text-decoration: underline; text-underline-offset: 3px; }
.command { min-width: 0; overflow: hidden; border: 1px solid var(--gf-border); border-radius: 8px; background: var(--gf-bg-secondary); }
.command-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 1px solid var(--gf-border);
  padding: 6px 6px 6px 16px;
  font-size: 12px;
  font-weight: 600;
}
.command .gf-code-block {
  max-height: 264px;
  overflow: auto;
  border-radius: 0;
  background: var(--gf-fill-subtle);
  box-shadow: none;
  padding: 16px;
  font-size: 13px;
  line-height: 22px;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.command .gf-code-block:focus-visible { outline-offset: -2px; }
.work { padding: 128px 0 112px; }
.work h2 { font-size: 48px; font-weight: 600; line-height: 1.08; letter-spacing: -0.02em; }
.work .lede { margin: 18px 0 44px; }
.board-request {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  border-bottom: 1px solid var(--gf-border);
  background: var(--gf-bg-secondary);
  padding: 16px 20px;
}
.board-request .gf-badge { flex: none; color: var(--gf-success); }
.board-hint { display: block; color: var(--gf-text-muted); font-size: 12px; line-height: 18px; }
.board {
  display: grid;
  grid-auto-flow: dense;
  grid-auto-rows: 264px;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1px;
  background: var(--gf-border);
}
.tile { position: relative; overflow: hidden; background: var(--gf-bg-primary); }
.tile-tall { grid-row: span 2; }
.tile-wide { grid-column: span 2; }
.tile-media { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.tile-text { display: flex; flex-direction: column; justify-content: space-between; gap: 16px; padding: 16px; }
.tile-over { position: absolute; right: 0; bottom: 0; left: 0; background: linear-gradient(transparent, rgba(0, 0, 0, 0.8)); padding: 72px 16px 14px; pointer-events: none; }
.tile-over .board-hint { color: rgba(255, 255, 255, 0.75); }
.tile-label { display: block; font-size: 16px; font-weight: 600; line-height: 24px; }
.play {
  position: absolute;
  inset: 0;
  display: grid;
  width: 44px;
  height: 44px;
  place-items: center;
  border: 0;
  border-radius: 50%;
  margin: auto;
  background: rgba(0, 0, 0, 0.65);
  color: #fff;
  transition: opacity 150ms ease-out;
}
.play svg { width: 16px; height: 16px; fill: currentColor; }
.play .pause-shape, .play[aria-pressed="true"] .play-shape { display: none; }
.play[aria-pressed="true"] .pause-shape { display: block; }
.play[aria-pressed="true"] { opacity: 0; }
.tile:hover .play, .play:focus-visible { opacity: 1; }
.post + .post { margin-top: 14px; }
.post-author { font-size: 13px; font-weight: 600; }
.post-channel { color: var(--gf-text-muted); font-size: 12px; }
.mail-subject { font-size: 18px; font-weight: 600; line-height: 24px; letter-spacing: -0.02em; }
.mail-body { margin-top: 8px; color: var(--gf-text-muted); line-height: 22px; }
.site-footer { border-top: 1px solid var(--gf-border); color: var(--gf-text-muted); font-size: 13px; }
.site-footer .page { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 16px 32px; padding: 28px 0; }
.footer-links { display: flex; flex-wrap: wrap; gap: 8px 24px; }
@media (max-width: 1100px) {
  .tablist { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .tab:nth-child(3n) { border-right: 0; }
  .tab:nth-child(-n + 3) { border-bottom: 1px solid var(--gf-border); }
}
@media (max-width: 900px) {
  .page { width: calc(100vw - 32px); }
  .nav-link { display: none; }
  .hero { padding: 40px 0 48px; }
  .hero h1 { font-size: 44px; }
  .lede { font-size: 16px; line-height: 25px; }
  .steps { min-height: 0; grid-template-columns: minmax(0, 1fr); }
  .step { padding: 24px 16px; }
  .step + .step { border-top: 1px solid var(--gf-border); border-left: 0; }
  .work { padding: 80px 0 72px; }
  .work h2 { font-size: 34px; }
  .post + .post { display: none; }
}
@media (max-width: 640px) {
  .board { grid-auto-rows: 210px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .tile-presenter { grid-column: span 2; grid-row: auto; }
  .tile-presenter .tile-media { object-position: 50% 25%; }
  .tablist { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .tab { border-bottom: 1px solid var(--gf-border); padding: 14px 12px; }
  .tab:nth-child(3n) { border-right: 1px solid var(--gf-border); }
  .tab:nth-child(2n) { border-right: 0; }
  .tab:nth-last-child(-n + 2) { border-bottom: 0; }
  .endpoint { padding-left: 12px; }
  .endpoint-url { font-size: 12px; }
}
@media (prefers-reduced-motion: reduce) {
  .headline-agent { animation: none; }
  .headline-agent:first-child { opacity: 1; }
}
`;
