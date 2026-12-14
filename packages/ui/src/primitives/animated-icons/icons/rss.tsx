'use client';

import { motion } from 'motion/react';
import { createAnimatedIcon } from '../create-animated-icon';

const WAVES = ['M4 11a9 9 0 0 1 9 9', 'M4 4a16 16 0 0 1 16 16'];

// Lucide Rss; the waves leave the dot one after the other.
export const RssIcon = createAnimatedIcon('RssIcon', (controls) => (
  <>
    <circle cx="5" cy="19" r="1" />
    {WAVES.map((d, index) => (
      <motion.path
        animate={controls}
        d={d}
        key={d}
        transition={{ delay: index * 0.15, duration: 0.6 }}
        variants={{ animate: { opacity: [0, 1] }, normal: { opacity: 1 } }}
      />
    ))}
  </>
));
