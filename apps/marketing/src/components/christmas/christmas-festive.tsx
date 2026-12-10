import { cn } from '@genfeedai/helpers';

/** Bulb colours of the string of lights: red, gold, green, blue, repeated. */
const BULBS = [
  '#e5383b',
  '#f4b942',
  '#3ba55d',
  '#4c9be8',
] as const; /* design-system-allow-content-color -- Christmas decoration */

const BULB_POSITIONS = Array.from({ length: 16 }, (_, position) => position);

const SNOW =
  'radial-gradient(rgba(255,255,255,.55) 1.2px,transparent 1.8px),radial-gradient(rgba(255,255,255,.35) 1px,transparent 1.6px)' /* design-system-allow-content-color -- snow decoration */;

export interface ChristmasFestiveProps {
  className?: string;
}

/** A string of coloured lights that hangs from the top of a section. */
export function ChristmasLights({
  className,
}: ChristmasFestiveProps): React.ReactElement {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'pointer-events-none flex justify-between px-3 sm:px-6',
        className,
      )}
      data-christmas-lights
    >
      {BULB_POSITIONS.map((index) => {
        const color = BULBS[index % BULBS.length];
        return (
          <span
            className={cn(
              'block h-3.5 w-2.5 rounded-b-full motion-safe:animate-pulse',
              index % 2 === 0 ? 'mt-0' : 'mt-1.5',
            )}
            key={`bulb-${index}`}
            style={{
              animationDelay: `${(index % 4) * 350}ms`,
              backgroundColor: color,
              boxShadow: `0 0 14px 3px ${color}66`,
            }}
          />
        );
      })}
    </div>
  );
}

/** Soft falling-snow dots and a red glow behind a section. */
export function ChristmasBackdrop({
  className,
}: ChristmasFestiveProps): React.ReactElement {
  return (
    <div
      aria-hidden="true"
      className={cn('pointer-events-none absolute inset-0 -z-10', className)}
      data-christmas-backdrop
    >
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse at 15% 0%,rgba(200,16,46,.35),transparent 55%),radial-gradient(ellipse at 90% 30%,rgba(31,107,58,.30),transparent 55%)' /* design-system-allow-content-color -- Christmas glow */,
        }}
      />
      <div
        className="absolute inset-0 opacity-60"
        style={{
          backgroundImage: SNOW,
          backgroundPosition: '0 0,13px 21px',
          backgroundSize: '46px 46px,31px 31px',
        }}
      />
    </div>
  );
}
