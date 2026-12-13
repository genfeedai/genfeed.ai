import { cn } from '@genfeedai/helpers';

/** Bulb colours of the string of lights: red, gold, green, blue, repeated. */
const BULBS = [
  '#e5383b',
  '#f4b942',
  '#3ba55d',
  '#4c9be8',
] as const; /* design-system-allow-content-color -- Christmas decoration */

const BULB_POSITIONS = Array.from({ length: 16 }, (_, position) => position);

/** Red and evergreen stripes, like the ribbon on a wrapped present. */
const RIBBON =
  'repeating-linear-gradient(90deg,#b3122b 0 22px,#1f5a3a 22px 44px)' /* design-system-allow-content-color -- Christmas ribbon */;

const GLOW =
  'radial-gradient(ellipse at 12% 0%,rgba(179,18,43,.10),transparent 55%),radial-gradient(ellipse at 92% 35%,rgba(31,90,58,.10),transparent 55%)' /* design-system-allow-content-color -- Christmas glow on ivory */;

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
              'block h-3.5 w-2.5 rounded-b-full',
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

/** A ribbon along the top and a faint red and evergreen glow behind a section. */
export function ChristmasBackdrop({
  className,
}: ChristmasFestiveProps): React.ReactElement {
  return (
    <div
      aria-hidden="true"
      className={cn('pointer-events-none absolute inset-0 -z-10', className)}
      data-christmas-backdrop
    >
      <div className="absolute inset-0" style={{ background: GLOW }} />
      <div
        className="absolute inset-x-0 top-0 h-2"
        style={{ background: RIBBON }}
      />
    </div>
  );
}
