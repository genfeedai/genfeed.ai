import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import { cva } from 'class-variance-authority';
import { focusRingClassName } from './focus-ring';

export type ButtonVariantConfig = {
  nativeVariant:
    | 'default'
    | 'secondary'
    | 'destructive'
    | 'ghost'
    | 'link'
    | 'overlay'
    | 'success'
    | 'warning';
};

export type CanonicalButtonVariant =
  | ButtonVariant.DEFAULT
  | ButtonVariant.DESTRUCTIVE
  | ButtonVariant.GHOST
  | ButtonVariant.LINK
  | ButtonVariant.OVERLAY
  | ButtonVariant.SECONDARY
  | ButtonVariant.SUCCESS
  | ButtonVariant.UNSTYLED
  | ButtonVariant.WARNING;

export const BUTTON_VARIANT_CONFIG: Record<
  CanonicalButtonVariant,
  ButtonVariantConfig
> = {
  [ButtonVariant.DEFAULT]: { nativeVariant: 'default' },
  [ButtonVariant.DESTRUCTIVE]: { nativeVariant: 'destructive' },
  [ButtonVariant.GHOST]: { nativeVariant: 'ghost' },
  [ButtonVariant.LINK]: { nativeVariant: 'link' },
  [ButtonVariant.OVERLAY]: { nativeVariant: 'overlay' },
  [ButtonVariant.SECONDARY]: { nativeVariant: 'secondary' },
  [ButtonVariant.SUCCESS]: { nativeVariant: 'success' },
  [ButtonVariant.UNSTYLED]: { nativeVariant: 'default' },
  [ButtonVariant.WARNING]: { nativeVariant: 'warning' },
};

export function resolveButtonVariant(
  variant?: ButtonVariant | null,
): CanonicalButtonVariant {
  if (!variant) {
    return ButtonVariant.DEFAULT;
  }

  const canonicalVariant = variant as CanonicalButtonVariant;
  return canonicalVariant in BUTTON_VARIANT_CONFIG
    ? canonicalVariant
    : ButtonVariant.DEFAULT;
}

export function getMappedButtonSize(size?: ButtonSize | null) {
  switch (size) {
    case ButtonSize.SM:
      return 'sm';
    case ButtonSize.LG:
      return 'lg';
    case ButtonSize.XS:
      return 'xs';
    case ButtonSize.MICRO:
      return 'micro';
    case ButtonSize.INLINE:
      return 'inline';
    case ButtonSize.ICON:
      return 'icon';
    case ButtonSize.PUBLIC:
      return 'xl';
    default:
      return 'default';
  }
}

export function getSizeOverrideClassName(size?: ButtonSize | null) {
  if (size === ButtonSize.PUBLIC) {
    return 'h-10 px-5 text-sm uppercase tracking-label';
  }

  return '';
}

export type ButtonStyleProps = {
  className?: string;
  size?: ButtonSize | null;
  variant?: ButtonVariant | null;
};

export const TEXT_TRANSFORM_CLASSES: Record<string, string> = {
  capitalize: 'capitalize',
  lowercase: 'lowercase',
  none: 'normal-case',
  uppercase: 'uppercase',
};

const nativeButtonVariants = cva(
  `${focusRingClassName} inline-flex items-center gap-2 whitespace-nowrap text-left text-xs font-medium cursor-pointer disabled:pointer-events-none disabled:opacity-50 disabled:cursor-not-allowed [&_svg]:pointer-events-none [&_svg]:shrink-0`,
  {
    defaultVariants: {
      size: 'default',
      variant: 'default',
    },
    variants: {
      size: {
        // Icon-leading buttons pull the icon side in ~2px: the glyph's visual
        // mass sits inside its box, so equal padding reads as off-centre.
        default: 'h-8 px-3.5 py-1.5 has-[>svg:first-child]:pl-3',
        // 32px visual, 44px hit area via an invisible pseudo-element.
        icon: "relative h-8 w-8 justify-center after:absolute after:-inset-1.5 after:content-['']",
        lg: 'h-9 px-4 text-sm has-[>svg:first-child]:pl-3.5',
        // 28px visual, 40px hit area (dense desktop floor).
        micro:
          "relative size-7 justify-center p-0 after:absolute after:-inset-1.5 after:content-['']",
        inline: 'h-auto p-0',
        sm: 'h-8 px-2.5 has-[>svg:first-child]:pl-2',
        xl: 'h-10 px-5 text-sm has-[>svg:first-child]:pl-4',
        xs: 'h-8 gap-1 px-2 has-[>svg:first-child]:pl-1.5',
      },
      variant: {
        default:
          'justify-center rounded-md bg-primary text-primary-foreground hover:bg-accent-hover shadow-border',
        destructive:
          'justify-center rounded-md bg-destructive/10 text-destructive border border-destructive/20 hover:bg-destructive/20',
        // `aria-current` marks the row a list is on, or the page a link opened.
        ghost:
          'rounded-md bg-transparent text-muted-foreground hover:bg-hover hover:text-foreground aria-[current=true]:bg-hover aria-[current=true]:text-foreground aria-[current=page]:bg-hover aria-[current=page]:text-foreground',
        link: 'justify-center text-foreground underline-offset-4 hover:underline',
        // Sits on media, so its colours are fixed rather than themed.
        overlay:
          'justify-center rounded-md bg-black/50 text-white hover:bg-black/70', // design-system-allow-content-color -- media overlay control
        secondary:
          'justify-center rounded-md bg-tertiary text-foreground border border-border hover:bg-hover',
        success:
          'justify-center rounded-md bg-success text-success-foreground hover:bg-success/90',
        warning:
          'justify-center rounded-md bg-warning/10 text-warning border border-warning/20 hover:bg-warning/20',
      },
    },
    compoundVariants: [
      {
        className: 'justify-start',
        size: ['default', 'lg', 'sm', 'xl', 'xs'],
        variant: 'ghost',
      },
    ],
  },
);

export const buttonVariants = ({
  className,
  size = ButtonSize.DEFAULT,
  variant = ButtonVariant.DEFAULT,
}: ButtonStyleProps = {}) => {
  const resolvedVariant = resolveButtonVariant(variant);

  if (resolvedVariant === ButtonVariant.UNSTYLED) {
    return className ?? '';
  }

  return cn(
    nativeButtonVariants({
      size: getMappedButtonSize(size),
      variant: BUTTON_VARIANT_CONFIG[resolvedVariant].nativeVariant,
    }),
    getSizeOverrideClassName(size),
    className,
  );
};
