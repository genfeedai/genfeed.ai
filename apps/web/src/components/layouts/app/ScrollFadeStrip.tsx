/**
 * Fades the page out under its header while it scrolls. It goes inside the
 * element that scrolls: the fade follows its nearest scroll area. It sits below
 * a pinned table header (`z-10` and up), which stays crisp.
 */
export default function ScrollFadeStrip() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none sticky top-[var(--pinned-topbar-height,0px)] z-[5] h-0 shrink-0"
      data-testid="scroll-fade-strip"
    >
      <div className="scroll-fade-strip" />
    </div>
  );
}
