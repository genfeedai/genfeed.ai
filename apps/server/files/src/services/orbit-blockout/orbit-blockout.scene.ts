import type { OrbitBlockoutMove } from '@genfeedai/contracts/constants';

/** World space in metres: x right, y up, characters face +z, floor at y = 0. */
type Vector = readonly [x: number, y: number, z: number];
type Point = readonly [x: number, y: number];

type Box = {
  center: Vector;
  color: Vector;
  /** Turn around the vertical axis, in radians. */
  yaw: number;
  size: Vector;
};

export type OrbitBlockoutScene = {
  characters: number;
  durationSeconds: number;
  height: number;
  move: OrbitBlockoutMove;
  width: number;
};

export type OrbitCamera = {
  /** Degrees travelled around the characters; 0 is in front of them. */
  angle: number;
  position: Vector;
  target: Vector;
};

const FIGURE_HEIGHT = 1.8;
const CAMERA_HEIGHT = 1.6;
const TARGET: Vector = [0, FIGURE_HEIGHT / 2, 0];
const VERTICAL_FOV = (40 * Math.PI) / 180;
/** Part of the frame the characters may fill at the closest point. */
const FRAME_FILL = 0.9;
/** The turn starts this much farther out and pushes in steadily. */
const OPENING_DISTANCE = 1.35;
/** Every turn has eight angles, front, side, back and the corners between. */
const ANGLES = 8;
const ANGLE_STEP = 360 / ANGLES;
/** Part of a beat spent holding an angle before the whip to the next. */
const SNAP_HOLD = 0.6;
/** Part of an angle step covered while holding, so a hold never freezes. */
const SNAP_DRIFT = 0.1;
/** Part of an angle step covered inside one cut; the cut jumps the rest. */
const CUT_TRAVEL = 1 / 3;
/** Angles that pass while the characters walk in, and again while they leave. */
const WALK_ANGLES = 1.5;
/** Metres covered by a full left and right step. */
const STRIDE = 1.4;
const WALK_SWING = 0.22;
/** Small steps on the spot while turning after the camera. */
const TURN_SWING = 0.07;
const NEAR_PLANE = 0.1;

const SHOULDER_RADIUS = 0.35;
/** Red, blue and yellow, left to right as seen by the opening camera. */
const FIGURE_COLORS: readonly Vector[] = [
  [224, 32, 32],
  [31, 111, 224],
  [242, 208, 0],
];
const SKIN_COLOR: Vector = [240, 200, 170];
const DARK_COLOR: Vector = [24, 24, 24];
const SCENERY_COLOR: Vector = [128, 130, 134];
const WINDOW_COLOR: Vector = [74, 82, 96];
const SKY = 'rgb(214,216,220)';
const FLOOR = 'rgb(168,170,174)';
const GRID = 'rgb(140,142,146)';
/** Fixed in the world, so shading shows the camera moving and not the cast. */
const LIGHT: Vector = [0.42, 0.8, 0.43];

/** Uneven on purpose: each angle needs its own recognisable backdrop. */
const SCENERY = [
  { angle: 12, height: 0.5, width: 0.35 },
  { angle: 48, height: 0.85, width: 0.2 },
  { angle: 95, height: 0.3, width: 0.55 },
  { angle: 131, height: 0.65, width: 0.3 },
  { angle: 170, height: 1, width: 0.25 },
  { angle: 214, height: 0.4, width: 0.45 },
  { angle: 250, height: 0.75, width: 0.2 },
  { angle: 292, height: 0.55, width: 0.4 },
  { angle: 330, height: 0.9, width: 0.3 },
] as const;

type FigurePart = {
  center: Vector;
  /** Its own color; without one it takes the color of the figure. */
  color?: Vector;
  size: Vector;
  /** Which way this limb swings while the other one goes the opposite way. */
  swing?: 1 | -1;
};

/** Face and feet make front and back unmistakable to the video model. */
const FIGURE_PARTS: readonly FigurePart[] = [
  { center: [-0.11, 0.47, 0], size: [0.17, 0.74, 0.2], swing: 1 },
  { center: [0.11, 0.47, 0], size: [0.17, 0.74, 0.2], swing: -1 },
  {
    center: [-0.11, 0.05, 0.07],
    color: DARK_COLOR,
    size: [0.17, 0.1, 0.34],
    swing: 1,
  },
  {
    center: [0.11, 0.05, 0.07],
    color: DARK_COLOR,
    size: [0.17, 0.1, 0.34],
    swing: -1,
  },
  { center: [0, 1.13, 0], size: [0.42, 0.58, 0.24] },
  { center: [-0.28, 1.1, 0], size: [0.12, 0.62, 0.16], swing: -1 },
  { center: [0.28, 1.1, 0], size: [0.12, 0.62, 0.16], swing: 1 },
  { center: [0, 1.6, 0], size: [0.25, 0.36, 0.26] },
  { center: [0, 1.57, 0.14], color: SKIN_COLOR, size: [0.21, 0.26, 0.02] },
  { center: [-0.05, 1.62, 0.16], color: DARK_COLOR, size: [0.04, 0.05, 0.01] },
  { center: [0.05, 1.62, 0.16], color: DARK_COLOR, size: [0.04, 0.05, 0.01] },
  { center: [0, 1.56, 0.17], color: SKIN_COLOR, size: [0.04, 0.07, 0.05] },
];

const BOX_FACES: readonly { corners: readonly number[]; normal: Vector }[] = [
  { corners: [1, 5, 7, 3], normal: [1, 0, 0] },
  { corners: [0, 2, 6, 4], normal: [-1, 0, 0] },
  { corners: [2, 3, 7, 6], normal: [0, 1, 0] },
  { corners: [0, 4, 5, 1], normal: [0, -1, 0] },
  { corners: [4, 6, 7, 5], normal: [0, 0, 1] },
  { corners: [0, 1, 3, 2], normal: [0, 0, -1] },
];

const subtract = (a: Vector, b: Vector): Vector => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
const dot = (a: Vector, b: Vector): number =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vector, b: Vector): Vector => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize = (a: Vector): Vector => {
  const length = Math.hypot(...a);
  return [a[0] / length, a[1] / length, a[2] / length];
};
const turn = ([x, y, z]: Vector, yaw: number): Vector => [
  x * Math.cos(yaw) + z * Math.sin(yaw),
  y,
  z * Math.cos(yaw) - x * Math.sin(yaw),
];
const onCircle = (degrees: number, radius: number, y: number): Vector => {
  const radians = (degrees * Math.PI) / 180;
  return [Math.sin(radians) * radius, y, Math.cos(radians) * radius];
};

/**
 * Where each character stands around the pivot, left to right from the opening
 * camera, before the group wheels round.
 */
const PLACEMENTS: Readonly<Record<number, readonly Vector[]>> = {
  1: [[0, 0, 0]],
  2: [
    [-0.48, 0, 0.2],
    [0.48, 0, -0.2],
  ],
  3: [
    [-0.58, 0, 0.39],
    [-0.22, 0, -0.58],
    [0.7, 0, -0.18],
  ],
};

function figurePositions(characters: number): readonly Vector[] {
  const positions = PLACEMENTS[characters];
  if (!positions)
    throw new Error('A blockout has one, two or three characters');
  return positions;
}

/** Reach of the whole group around the pivot, shoulders included. */
const reachOfGroup = (characters: number): number =>
  Math.max(...figurePositions(characters).map(([x, , z]) => Math.hypot(x, z))) +
  SHOULDER_RADIUS;

/** Closest camera distance at which every character fits from every side. */
function closestDistance({
  characters,
  height,
  width,
}: OrbitBlockoutScene): number {
  const groupRadius = reachOfGroup(characters);
  const halfHeight = Math.tan(VERTICAL_FOV / 2) * FRAME_FILL;
  const halfWidth = (halfHeight * width) / height;
  return (
    groupRadius +
    Math.max(groupRadius / halfWidth, FIGURE_HEIGHT / 2 / halfHeight)
  );
}

const easeInOut = (value: number): number => value * value * (3 - 2 * value);

/** Degrees travelled at a time. Never goes backwards: the turn has one direction. */
function orbitAngle(
  { durationSeconds, move }: OrbitBlockoutScene,
  seconds: number,
): number {
  const progress = Math.min(Math.max(seconds / durationSeconds, 0), 1);
  if (move === 'smooth') return progress * 360;
  const beat = Math.min(Math.floor(progress * ANGLES + 1e-9), ANGLES - 1);
  const inBeat = Math.max(progress * ANGLES - beat, 0);
  // Spaced so the last shot, which travels too, ends where the first began.
  if (move === 'cuts')
    return ((beat + inBeat * CUT_TRAVEL) * 360) / (ANGLES - 1 + CUT_TRAVEL);
  const travelled =
    inBeat <= SNAP_HOLD
      ? (inBeat / SNAP_HOLD) * SNAP_DRIFT
      : SNAP_DRIFT +
        (1 - SNAP_DRIFT) * easeInOut((inBeat - SNAP_HOLD) / (1 - SNAP_HOLD));
  return (beat + travelled) * ANGLE_STEP;
}

/**
 * The camera at a time. Every shot shares one pivot, the middle of the
 * characters, and always looks at it, so a new angle reads as the same place
 * seen from farther round.
 */
export function orbitCamera(
  scene: OrbitBlockoutScene,
  seconds: number,
): OrbitCamera {
  const angle = orbitAngle(scene, seconds);
  const pushIn = Math.min(Math.max(seconds / scene.durationSeconds, 0), 1);
  const distance =
    closestDistance(scene) *
    (OPENING_DISTANCE + (1 - OPENING_DISTANCE) * pushIn);
  return {
    angle,
    position: onCircle(angle, distance, CAMERA_HEIGHT),
    target: TARGET,
  };
}

/** Camera angle averaged over the last eighth of the clip: a body turning after it. */
function followingAngle(scene: OrbitBlockoutScene, seconds: number): number {
  const samples = 24;
  const lag = scene.durationSeconds / ANGLES;
  let total = 0;
  for (let sample = 0; sample < samples; sample += 1)
    total += orbitAngle(scene, seconds - (lag * (sample + 0.5)) / samples);
  return total / samples;
}

/** How far sideways the group must be for the camera to miss all of it. */
function outOfFrame(scene: OrbitBlockoutScene, seconds: number): number {
  const { position } = orbitCamera(scene, seconds);
  const radius = reachOfGroup(scene.characters);
  const depth = Math.hypot(position[0], position[2]) + radius;
  const halfWidth =
    (depth * Math.tan(VERTICAL_FOV / 2) * scene.width) / scene.height;
  return halfWidth + radius + WALK_SWING;
}

export type OrbitCast = {
  /** Degrees the bodies face; the camera is met when it equals its angle. */
  facing: number;
  /** Where each character stands, in the order of the picture. */
  positions: readonly Vector[];
  /** Forward reach of the limbs in metres; its sign swaps with every step. */
  swing: number;
};

/**
 * The characters at a time. They walk in from the right, wheel round after the
 * camera as one group and walk out on the left. The camera keeps meeting their
 * faces in the order of the picture; video models lose track of who is who when
 * a group shows its faces with left and right swapped.
 */
export function orbitCast(
  scene: OrbitBlockoutScene,
  seconds: number,
): OrbitCast {
  const { durationSeconds } = scene;
  const walkSeconds = (durationSeconds * WALK_ANGLES) / ANGLES;
  const entered = Math.min(Math.max(seconds / walkSeconds, 0), 1);
  const left = Math.min(
    Math.max((seconds - durationSeconds + walkSeconds) / walkSeconds, 0),
    1,
  );
  const following = followingAngle(scene, seconds);
  // Both walks go towards the left edge of the picture at that moment.
  const enterHeading = -90;
  const exitHeading = orbitAngle(scene, durationSeconds) - 90;
  const enterTurn = easeInOut(Math.max(entered * 2 - 1, 0));
  const exitTurn = easeInOut(Math.min(left * 2, 1));
  const facing =
    left > 0
      ? following + (Math.max(exitHeading, following) - following) * exitTurn
      : enterHeading + (following - enterHeading) * enterTurn;

  // Slowing into place, then speeding up on the way out.
  const toGo = (1 - entered) ** 1.4 * outOfFrame(scene, 0);
  const gone = left ** 1.4 * outOfFrame(scene, durationSeconds);
  const [enterX, , enterZ] = onCircle(enterHeading, toGo, 0);
  const [exitX, , exitZ] = onCircle(exitHeading, gone, 0);
  const walking = Math.max(1 - enterTurn, exitTurn);
  const steps = (toGo + gone) / STRIDE + facing / 90;
  return {
    facing,
    positions: figurePositions(scene.characters).map((place): Vector => {
      const [x, , z] = turn(place, (following * Math.PI) / 180);
      return [x + exitX - enterX, 0, z + exitZ - enterZ];
    }),
    swing:
      Math.sin(steps * 2 * Math.PI) *
      (TURN_SWING + (WALK_SWING - TURN_SWING) * walking),
  };
}

/** Rows of windows on the side facing the characters, so a block reads as a building. */
function windows([width, height]: Vector): { center: Vector; size: Vector }[] {
  const spacing = 0.9;
  const columns = Math.max(Math.floor(width / spacing), 1);
  const rows = Math.max(Math.floor(height / spacing), 1);
  const [across, up] = [width / columns, height / rows];
  return Array.from({ length: columns * rows }, (_, index) => ({
    center: [
      ((index % columns) + 0.5) * across - width / 2,
      (Math.floor(index / columns) + 0.5) * up - height / 2,
      -width / 2 - 0.02,
    ],
    size: [across * 0.55, up * 0.6, 0.02],
  }));
}

function sceneBoxes(scene: OrbitBlockoutScene, seconds: number): Box[] {
  const { facing, positions, swing } = orbitCast(scene, seconds);
  const yaw = (facing * Math.PI) / 180;
  const figures = positions.flatMap(([x, , z], index) =>
    FIGURE_PARTS.map(({ center, color, size, swing: side = 0 }): Box => {
      const part = turn([center[0], center[1], center[2] + side * swing], yaw);
      return {
        center: [part[0] + x, part[1], part[2] + z],
        color: color ?? (FIGURE_COLORS[index] as Vector),
        size,
        yaw,
      };
    }),
  );
  // Outside the widest orbit, so scenery is only ever behind the characters.
  const reach = closestDistance(scene) * OPENING_DISTANCE;
  const scenery = SCENERY.flatMap(({ angle, height, width }): Box[] => {
    const size: Vector = [width * reach, height * reach * 0.6, width * reach];
    const center = onCircle(angle, reach * 1.7, size[1] / 2);
    const yaw = (angle * Math.PI) / 180;
    return [
      { center, color: SCENERY_COLOR, size, yaw },
      ...windows(size).map((pane): Box => {
        const [x, y, z] = turn(pane.center, yaw);
        return {
          center: [center[0] + x, center[1] + y, center[2] + z],
          color: WINDOW_COLOR,
          size: pane.size,
          yaw,
        };
      }),
    ];
  });
  return [...scenery, ...figures];
}

const toFixed = (points: readonly Point[]): string =>
  points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

/** One frame of the blockout as an SVG document. */
export function renderOrbitFrame(
  scene: OrbitBlockoutScene,
  seconds: number,
): string {
  const { height, width } = scene;
  const { position, target } = orbitCamera(scene, seconds);
  const forward = normalize(subtract(target, position));
  const right = normalize(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  const focal = height / 2 / Math.tan(VERTICAL_FOV / 2);
  const toCamera = (point: Vector): Vector => {
    const offset = subtract(point, position);
    return [dot(offset, right), dot(offset, up), dot(offset, forward)];
  };
  const project = ([x, y, depth]: Vector): Point => [
    width / 2 + (x * focal) / depth,
    height / 2 - (y * focal) / depth,
  ];

  // The camera never rolls, so the horizon is a level line.
  const horizon =
    height / 2 + (forward[1] * focal) / Math.hypot(forward[0], forward[2]);
  const reach = Math.ceil(closestDistance(scene) * OPENING_DISTANCE * 1.7);
  const gridLines: string[] = [];
  const addLine = (from: Vector, to: Vector): void => {
    let [a, b] = [toCamera(from), toCamera(to)];
    if (a[2] < b[2]) [a, b] = [b, a];
    if (a[2] <= NEAR_PLANE) return;
    if (b[2] < NEAR_PLANE) {
      const ratio = (a[2] - NEAR_PLANE) / (a[2] - b[2]);
      b = [
        a[0] + (b[0] - a[0]) * ratio,
        a[1] + (b[1] - a[1]) * ratio,
        NEAR_PLANE,
      ];
    }
    gridLines.push(`M${toFixed([project(a)])}L${toFixed([project(b)])}`);
  };
  for (let offset = -reach; offset <= reach; offset += 1) {
    addLine([offset, 0, -reach], [offset, 0, reach]);
    addLine([-reach, 0, offset], [reach, 0, offset]);
  }

  // Boxes never cross, so drawing the farthest first hides what is behind.
  const polygons = sceneBoxes(scene, seconds)
    .map((box) => ({
      box,
      distance: Math.hypot(...subtract(box.center, position)),
    }))
    .sort((a, b) => b.distance - a.distance)
    .flatMap(({ box }) => {
      const corners = Array.from({ length: 8 }, (_, corner): Vector => {
        const [x, y, z] = turn(
          [
            (corner & 1 ? 0.5 : -0.5) * box.size[0],
            (corner & 2 ? 0.5 : -0.5) * box.size[1],
            (corner & 4 ? 0.5 : -0.5) * box.size[2],
          ],
          box.yaw,
        );
        return [x + box.center[0], y + box.center[1], z + box.center[2]];
      });
      return BOX_FACES.flatMap((face) => {
        const points = face.corners.map((corner) => corners[corner] as Vector);
        const normal = turn(face.normal, box.yaw);
        const isFacingAway =
          dot(normal, subtract(position, points[0] as Vector)) <= 0;
        const inCamera = points.map(toCamera);
        if (isFacingAway || inCamera.some(([, , z]) => z < NEAR_PLANE))
          return [];
        const shade = 0.62 + 0.38 * Math.max(dot(normal, LIGHT), 0);
        const fill = `rgb(${box.color.map((channel) => Math.round(channel * shade)).join(',')})`;
        // The matching hairline closes the seam between neighbouring faces.
        return [
          `<polygon points="${toFixed(inCamera.map(project))}" fill="${fill}" stroke="${fill}"/>`,
        ];
      });
    });

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">`,
    `<rect width="${width}" height="${height}" fill="${SKY}"/>`,
    `<rect y="${horizon.toFixed(1)}" width="${width}" height="${height}" fill="${FLOOR}"/>`,
    `<path d="${gridLines.join('')}" stroke="${GRID}" stroke-width="1.5" fill="none"/>`,
    ...polygons,
    '</svg>',
  ].join('');
}
