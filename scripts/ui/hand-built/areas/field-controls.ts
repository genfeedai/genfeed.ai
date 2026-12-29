import type { HandBuiltArea } from '../core';
import { scanRestyle } from '../restyle';

/**
 * `SelectTrigger`, `Input`, `InputGroupInput` and `Textarea`, and the `Form*`
 * wrappers that bind them to a form, own their colour, border, radius, shadow,
 * focus treatment and control height through `variant` and `size`. Callers do
 * not restyle them with `className`. Padding, font family and weight stay with
 * the caller (icon insets, monospace fields), and so does a textarea's height,
 * which follows its content.
 */
const BARREL_PATHS = [
  '@ui/primitives',
  '@genfeedai/ui/primitives',
  '@genfeedai/ui',
] as const;

const CALLER_UTILITIES: readonly RegExp[] = [
  /^(p|px|py|pt|pb|pl|pr|ps|pe)-/,
  /^(font|tracking|leading)-/,
  /^(uppercase|lowercase|capitalize|normal-case)$/,
  /^h-full$/,
];

const CONTROLS = [
  {
    component: 'SelectTrigger',
    isSizeOwned: true,
    module: 'select',
    rule: 'select-trigger-restyle',
  },
  {
    component: 'Input',
    isSizeOwned: true,
    module: 'input',
    rule: 'input-restyle',
  },
  {
    component: 'FormInput',
    isSizeOwned: true,
    module: 'input.form',
    rule: 'input-restyle',
  },
  {
    component: 'InputGroupInput',
    isSizeOwned: true,
    module: 'input-group',
    rule: 'input-restyle',
  },
  {
    component: 'FormInputGroupInput',
    isSizeOwned: true,
    module: 'input-group.form',
    rule: 'input-restyle',
  },
  {
    component: 'Textarea',
    isSizeOwned: false,
    module: 'textarea',
    rule: 'textarea-restyle',
  },
  {
    component: 'FormTextarea',
    isSizeOwned: false,
    module: 'textarea.form',
    rule: 'textarea-restyle',
  },
] as const;

const area: HandBuiltArea = {
  id: 'field-controls',
  scan: (source) =>
    CONTROLS.flatMap(({ component, isSizeOwned, module, rule }) =>
      scanRestyle(source, {
        callerUtilities: CALLER_UTILITIES,
        component,
        importPaths: [
          `@ui/primitives/${module}`,
          `@genfeedai/ui/primitives/${module}`,
          ...BARREL_PATHS,
        ],
        isScopeLocal: true,
        isSizeOwned,
        rule,
      }),
    ),
};

export default area;
