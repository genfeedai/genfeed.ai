import { getAppSignUpUrl, SIGN_UP_LABEL } from '@data/app-links';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import ButtonTracked from '@web-components/buttons/tracked/ButtonTracked';
import { ArrowRight } from 'lucide-react';

interface ButtonRequestAccessProps {
  label?: string;
  variant?: ButtonVariant;
  className?: string;
}

/** Always opens sign-up. A sales call has its own links, built on `BOOKING_HREF`. */
export default function ButtonRequestAccess({
  label = SIGN_UP_LABEL,
  variant = ButtonVariant.DEFAULT,
  className,
}: ButtonRequestAccessProps) {
  return (
    <ButtonTracked
      asChild
      variant={variant}
      size={ButtonSize.PUBLIC}
      className={className}
      trackingName="signup_cta_click"
      trackingData={{
        action: 'start_signup_cta',
        label,
      }}
    >
      <a href={getAppSignUpUrl()} target="_blank" rel="noopener noreferrer">
        {label}
        <ArrowRight className="size-4" />
      </a>
    </ButtonTracked>
  );
}
