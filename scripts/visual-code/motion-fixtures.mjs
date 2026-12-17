// Compositions with known motion, shared by the local browser tests and the
// container acceptance. Each one is a real authored module, so the analysis is
// judged on rendered pixels and not on invented arrays.
const HEADER = `import React from 'react';
import {AbsoluteFill, Easing, interpolate, random, spring, useCurrentFrame, useVideoConfig} from 'remotion';
const clamp = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;
const Card = ({at, children, color = '#f5f1e8', top = '38%'}: {at: number; children: React.ReactNode; color?: string; top?: string}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const enter = spring({frame: frame - at, fps, config: {damping: 16, stiffness: 140}, durationInFrames: 24});
  return <div style={{position: 'absolute', left: '10%', top, color, fontFamily: 'DejaVu Sans, Arial, sans-serif', fontSize: '6vw', fontWeight: 700, opacity: enter, transform: \`translateY(\${(1 - enter) * 120}px)\`}}>{children}</div>;
};
`;

const component = (body) => `${HEADER}
export const VisualComposition = () => {
  const frame = useCurrentFrame();
  const {durationInFrames, fps, width} = useVideoConfig();
  ${body}
};`;

const GRAIN = `const grain = <svg width="100%" height="100%" style={{position: 'absolute', inset: 0, opacity: 0.22}}><filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed={frame}/></filter><rect width="100%" height="100%" filter="url(#grain)"/></svg>;`;

export const MOTION_FIXTURES = {
  // Type lands in the first second and nothing changes again.
  frozen: component(
    `return <AbsoluteFill style={{background: '#14213d'}}><Card at={0}>Launch week</Card></AbsoluteFill>;`,
  ),
  // Moves, stops dead for five seconds in the middle, then moves again.
  frozenMiddle: component(
    `const exit = interpolate(frame, [fps * 7, fps * 8.5], [0, 900], {...clamp, easing: Easing.inOut(Easing.cubic)});
  return <AbsoluteFill style={{background: '#14213d'}}><div style={{transform: \`translateX(\${exit}px)\`}}><Card at={0}>Launch week</Card><Card at={fps} top="55%" color="#fca311">Starts Monday</Card></div>
    <div style={{position: 'absolute', left: 0, bottom: 0, height: '8%', background: '#fca311', width: interpolate(frame, [fps * 7, durationInFrames], [0, width], clamp)}}/></AbsoluteFill>;`,
  ),
  // Beats keep arriving, then the last card settles and holds to the end.
  endHold: component(
    `const shot = interpolate(frame, [0, durationInFrames - fps * 2.8], [0, 1], {...clamp, easing: Easing.inOut(Easing.cubic)});
  return <AbsoluteFill style={{background: '#14213d'}}><div style={{position: 'absolute', width: '30%', height: '30%', left: \`\${shot * 60}%\`, top: \`\${10 + shot * 50}%\`, background: '#fca311', borderRadius: \`\${shot * 50}%\`}}/>
    <Card at={fps}>Launch week</Card></AbsoluteFill>;`,
  ),
  // Two moving shots joined by one hard cut at half time.
  hardCut: component(
    `const isSecond = frame >= Math.floor(durationInFrames / 2);
  const drift = interpolate(frame, [0, durationInFrames], [0, 60], clamp);
  return <AbsoluteFill style={{background: isSecond ? '#f5f1e8' : '#14213d'}}><div style={{position: 'absolute', left: \`\${drift}%\`, top: isSecond ? '60%' : '20%', width: '28%', height: '28%', background: isSecond ? '#14213d' : '#fca311'}}/></AbsoluteFill>;`,
  ),
  // A one percent per second push-in: subtle, but it is movement.
  slowPush: component(
    `const scale = 1 + 0.01 * (frame / fps);
  return <AbsoluteFill style={{background: '#14213d'}}><AbsoluteFill style={{transform: \`scale(\${scale})\`}}><div style={{position: 'absolute', left: '12%', top: '30%', color: '#f5f1e8', fontFamily: 'DejaVu Sans, Arial, sans-serif', fontSize: '8vw', fontWeight: 700}}>Launch week</div><div style={{position: 'absolute', left: '12%', top: '60%', width: '50%', height: '10%', background: '#fca311'}}/></AbsoluteFill></AbsoluteFill>;`,
  ),
  // Film grain changes every pixel of every frame over a frozen card.
  grainOverFrozen: component(
    `${GRAIN}
  return <AbsoluteFill style={{background: '#14213d'}}><Card at={0}>Launch week</Card>{grain}</AbsoluteFill>;`,
  ),
  grainOverPush: component(
    `${GRAIN}
  const scale = 1 + 0.02 * (frame / fps);
  return <AbsoluteFill style={{background: '#14213d'}}><AbsoluteFill style={{transform: \`scale(\${scale})\`}}><div style={{position: 'absolute', left: '12%', top: '30%', color: '#f5f1e8', fontFamily: 'DejaVu Sans, Arial, sans-serif', fontSize: '8vw', fontWeight: 700}}>Launch week</div></AbsoluteFill>{grain}</AbsoluteFill>;`,
  ),
  // A soft looping glow drifts behind a card that never moves again.
  loopBehindFrozen: component(
    `const turn = (frame / (fps * 4)) * Math.PI * 2;
  return <AbsoluteFill style={{background: \`radial-gradient(circle at \${50 + Math.cos(turn) * 20}% \${50 + Math.sin(turn) * 20}%, #2a3f6f, #14213d 70%)\`}}><Card at={0}>Launch week</Card></AbsoluteFill>;`,
  ),
  // Detailed shapes loop behind the same frozen card.
  particlesBehindFrozen: component(
    `return <AbsoluteFill style={{background: '#14213d'}}>{Array.from({length: 24}, (_, index) => <div key={index} style={{position: 'absolute', left: \`\${random('x' + index) * 100}%\`, top: \`\${(random('y' + index) * 100 + frame * 0.4) % 100}%\`, width: 14, height: 14, borderRadius: 7, background: '#3d5a99'}}/>)}<Card at={0}>Launch week</Card></AbsoluteFill>;`,
  ),
  // Letters appear one at a time: little changes per sample, much over a second.
  typing: component(
    `const text = 'Every launch starts with one clear idea, said once and said well.';
  return <AbsoluteFill style={{background: '#14213d'}}><div style={{position: 'absolute', left: '10%', top: '40%', width: '80%', color: '#f5f1e8', fontFamily: 'DejaVu Sans, Arial, sans-serif', fontSize: '4vw'}}>{text.slice(0, Math.floor((frame / durationInFrames) * text.length) + 1)}</div></AbsoluteFill>;`,
  ),
  // Static slides joined by hard cuts every two seconds.
  slideshow: component(
    `const index = Math.floor(frame / (fps * 2));
  return <AbsoluteFill style={{background: ['#14213d', '#fca311', '#f5f1e8', '#2a9d8f', '#e63946'][index % 5]}}><div style={{position: 'absolute', left: '10%', top: \`\${20 + (index % 3) * 20}%\`, color: '#000000', fontFamily: 'DejaVu Sans, Arial, sans-serif', fontSize: '8vw', fontWeight: 700}}>Slide {index + 1}</div></AbsoluteFill>;`,
  ),
  // The whole frame pulses with a period close to the sampling step.
  fastLoop: component(
    `const size = 20 + 8 * Math.sin((frame / 8) * Math.PI * 2);
  return <AbsoluteFill style={{background: '#14213d'}}><div style={{position: 'absolute', left: '35%', top: '35%', width: \`\${size}%\`, height: \`\${size}%\`, background: '#fca311'}}/></AbsoluteFill>;`,
  ),
};

export function motionInput(
  name,
  {
    mode = 'preview',
    settings = { width: 1920, height: 1080, fps: 30, durationFrames: 300 },
  } = {},
) {
  return {
    id: `motion-${name}`,
    sourceCode: MOTION_FIXTURES[name],
    settings,
    props: {},
    assets: [],
    outputs: [{ format: 'mp4' }],
    mode,
  };
}
