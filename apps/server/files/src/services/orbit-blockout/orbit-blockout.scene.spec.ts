import {
  type OrbitBlockoutScene,
  orbitCamera,
  orbitCast,
  renderOrbitFrame,
} from '@files/services/orbit-blockout/orbit-blockout.scene';
import { ORBIT_BLOCKOUT_MOVES } from '@genfeedai/contracts/constants';

const FPS = 24;
const scene = (
  overrides: Partial<OrbitBlockoutScene> = {},
): OrbitBlockoutScene => ({
  characters: 1,
  durationSeconds: 8,
  height: 1280,
  move: 'snap',
  width: 720,
  ...overrides,
});
const times = ({ durationSeconds }: OrbitBlockoutScene): number[] =>
  Array.from({ length: durationSeconds * FPS + 1 }, (_, frame) => frame / FPS);

const FIGURE_COLORS = {
  blue: ([r, g, b]: number[]) => b > r * 2 && b > g * 1.2,
  red: ([r, g, b]: number[]) => r > g * 3 && r > b * 3,
  yellow: ([r, g, b]: number[]) => r > 100 && g > 80 && b < 20,
} as const;

/** The x and y extent of every polygon drawn in one figure's color. */
function figureExtent(svg: string, color: keyof typeof FIGURE_COLORS) {
  const points = [
    ...svg.matchAll(/<polygon points="([^"]+)" fill="rgb\(([^)]+)\)"/g),
  ]
    .filter(([, , fill]) =>
      FIGURE_COLORS[color]((fill as string).split(',').map(Number)),
    )
    .flatMap(([, list]) =>
      (list as string)
        .split(' ')
        .map((point) => point.split(',').map(Number) as [number, number]),
    );
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return {
    bottom: Math.max(...ys),
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.min(...ys),
  };
}

describe('orbit blockout', () => {
  it.each(ORBIT_BLOCKOUT_MOVES)(
    '%s travels one way around one fixed pivot',
    (move) => {
      const shot = scene({ move });
      const cameras = times(shot).map((seconds) => orbitCamera(shot, seconds));
      const [first] = cameras;

      expect(first?.angle).toBe(0);
      for (const [index, camera] of cameras.entries()) {
        const previous = cameras[index - 1];
        expect(camera.target).toEqual(first?.target);
        if (!previous) continue;
        expect(camera.angle).toBeGreaterThan(previous.angle);
        // The push-in is steady, so the distance never jumps between angles.
        const change =
          Math.hypot(previous.position[0], previous.position[2]) -
          Math.hypot(camera.position[0], camera.position[2]);
        expect(change).toBeGreaterThan(0);
        expect(change).toBeLessThan(0.05);
      }
    },
  );

  it('stands on the side the angle names', () => {
    const shot = scene({ move: 'smooth' });
    const [x, , z] = orbitCamera(shot, 2).position;
    expect(orbitCamera(shot, 2).angle).toBe(90);
    expect(x).toBeGreaterThan(1);
    expect(z).toBeCloseTo(0);
  });

  it.each(['snap', 'smooth'] as const)('%s ends where it began', (move) => {
    expect(orbitCamera(scene({ move }), 8).angle).toBeCloseTo(360);
  });

  it('holds each snapped angle, then whips an eighth of the way round', () => {
    const angles = [1, 1.6, 2].map((t) => orbitCamera(scene(), t).angle);
    expect(angles[0]).toBeCloseTo(45);
    expect(angles[1]).toBeCloseTo(49.5);
    expect(angles[2]).toBeCloseTo(90);
  });

  it.each([4, 10, 15])('makes the same eight stops in %i seconds', (length) => {
    const shot = scene({ durationSeconds: length });
    for (let stop = 0; stop < 8; stop += 1)
      expect(orbitCamera(shot, (length * stop) / 8).angle).toBeCloseTo(
        stop * 45,
      );
  });

  it.each(ORBIT_BLOCKOUT_MOVES)('%s goes all the way round', (move) => {
    const shot = scene({ move });
    expect(orbitCamera(shot, 0).angle).toBeCloseTo(0);
    expect(orbitCamera(shot, shot.durationSeconds).angle).toBeCloseTo(360);
  });

  it('jumps far enough on a cut to read as a new angle', () => {
    const shot = scene({ move: 'cuts' });
    const jump =
      orbitCamera(shot, 3).angle - orbitCamera(shot, 3 - 1 / FPS).angle;
    expect(jump).toBeGreaterThanOrEqual(30);
  });

  it.each([
    [1, 720, 1280],
    [2, 720, 1280],
    [3, 720, 1280],
    [3, 1280, 720],
  ])(
    'keeps %i characters whole and centered at %ix%i from every side',
    (characters, width, height) => {
      const shot = scene({ characters, height, move: 'smooth', width });
      const colors = (['red', 'blue', 'yellow'] as const).slice(0, characters);
      // Between the walk in and the walk out.
      for (const seconds of times(shot).filter(
        (time, index) => index % 6 === 0 && time >= 1.5 && time <= 6.5,
      )) {
        const svg = renderOrbitFrame(shot, seconds);
        const extents = colors.map((color) => figureExtent(svg, color));
        const left = Math.min(...extents.map((extent) => extent.left));
        const right = Math.max(...extents.map((extent) => extent.right));
        expect(left).toBeGreaterThan(0);
        expect(right).toBeLessThan(width);
        expect(Math.min(...extents.map(({ top }) => top))).toBeGreaterThan(0);
        expect(Math.max(...extents.map(({ bottom }) => bottom))).toBeLessThan(
          height,
        );
        expect(Math.abs((left + right) / 2 - width / 2)).toBeLessThan(
          width * 0.12,
        );
      }
    },
  );

  it.each(
    ORBIT_BLOCKOUT_MOVES.flatMap((move) =>
      [2, 3].map((characters) => [move, characters] as const),
    ),
  )('%s keeps %i characters apart and in order', (move, characters) => {
    const shot = scene({ characters, move });
    for (const time of times(shot).filter((t) => t >= 1.5 && t <= 6.5)) {
      const angle = (orbitCamera(shot, time).angle * Math.PI) / 180;
      const sideways = orbitCast(shot, time).positions.map(
        ([x, , z]) => x * Math.cos(angle) - z * Math.sin(angle),
      );
      for (const [index, value] of sideways.entries()) {
        if (index > 0)
          expect(value - (sideways[index - 1] as number)).toBeGreaterThan(0.35);
      }
    }
  });

  it.each(
    ORBIT_BLOCKOUT_MOVES.flatMap((move) =>
      [1, 2, 3].map((characters) => [move, characters] as const),
    ),
  )('%s has all %i characters walk in and out', (move, characters) => {
    const shot = scene({ characters, move });
    const colors = (['red', 'blue', 'yellow'] as const).slice(0, characters);
    const first = renderOrbitFrame(shot, 0);
    const last = renderOrbitFrame(shot, shot.durationSeconds - 1 / FPS);
    for (const color of colors) {
      expect(figureExtent(first, color).left).toBeGreaterThanOrEqual(720);
      expect(figureExtent(last, color).right).toBeLessThanOrEqual(0);
    }
  });

  it.each(ORBIT_BLOCKOUT_MOVES)(
    'turns the characters after the %s camera and never against it',
    (move) => {
      const shot = scene({ move });
      const facings = times(shot).map((time) => orbitCast(shot, time).facing);
      for (const [index, facing] of facings.entries()) {
        if (index === 0) continue;
        const change = facing - (facings[index - 1] as number);
        expect(change).toBeGreaterThanOrEqual(0);
        // A cut moves the camera, never the bodies.
        expect(change).toBeLessThan(15);
      }
      for (const time of [2, 3, 4, 5, 6]) {
        const behind =
          orbitCamera(shot, time).angle - orbitCast(shot, time).facing;
        expect(behind).toBeGreaterThan(0);
        expect(behind).toBeLessThan(45);
      }
    },
  );

  it('stands red, blue and yellow from left to right once they are in', () => {
    const svg = renderOrbitFrame(scene({ characters: 3, move: 'cuts' }), 0.95);
    const [red, blue, yellow] = (['red', 'blue', 'yellow'] as const).map(
      (color) => figureExtent(svg, color).left,
    );
    expect(red).toBeLessThan(blue as number);
    expect(blue).toBeLessThan(yellow as number);
  });
});
