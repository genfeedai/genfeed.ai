import { NATIVE_SECONDARY_APPS as apps } from '@genfeedai/contracts/constants';

export const tools = [
  ['Create', 'wand.and.stars', '/generate'],
  ['Review', 'checkmark.circle', '/review'],
  ['Analytics', 'chart.bar', '/analytics'],
  ['Workspace', 'square.stack', '/tools/workspace'],
  ['Discovery', 'safari', '/tools/discovery'],
  ['Ads', 'megaphone', '/tools/ads'],
  ['Messages', 'bubble.left.and.bubble.right', '/tools/messages'],
  [apps.playground.label, 'paintpalette', '/playground'],
  [apps.newsletter.label, 'envelope', '/tools/newsletter'],
  [apps.storyboard.label, 'rectangle.split.3x1', '/tools/storyboard'],
  [apps.turbo.label, 'bolt', '/tools/turbo'],
  [apps.motion.label, 'move.3d', '/tools/motion'],
  [apps.clipper.label, 'scissors', '/tools/clipper'],
  [apps.editor.label, 'film', '/tools/editor'],
  [
    apps.automation.label,
    'point.3.connected.trianglepath.dotted',
    '/tools/workflows',
  ],
  ['Publishing', 'paperplane', '/tools/publishing'],
  ['All apps', 'square.grid.3x3', '/tools/all-apps'],
] as const;
