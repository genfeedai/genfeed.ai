import { isMediaGenerationType } from '@genfeedai/actions';

const INAPPLICABLE_MEDIA_PARAMETERS =
  /^([a-zA-Z][a-zA-Z0-9]*(?:, [a-zA-Z][a-zA-Z0-9]*)*) (?:does|do) not apply to type ([a-z]+)$/;
const PROVIDER_CREDIT_MESSAGE =
  /^(?:Provider out of credit(?::|$)|(?:Replicate|fal) (?:reported insufficient credit|rejected the request due to insufficient credit)\b)/i;
const PERSISTED_VIDEO_JOB =
  /The video job ([a-zA-Z0-9_-]{1,128}) was created and may still finish\./;

// AgentToolResult flattens the dispatch exception to "title: detail". An
// upstream balance refusal must never take the caller through first payment.
export function isProviderOutOfCredit(
  title?: string,
  message?: string,
): boolean {
  return (
    title === 'Provider out of credit' ||
    PROVIDER_CREDIT_MESSAGE.test(message ?? '')
  );
}

export function classifyMediaFailure(title: string, message: string) {
  const invalidMedia = INAPPLICABLE_MEDIA_PARAMETERS.exec(message);
  if (invalidMedia && isMediaGenerationType(invalidMedia[2])) {
    const [, fields, type] = invalidMedia;
    const errors = fields.split(', ').map((field) => ({
      field,
      message: `Remove ${field} from the ${type} request.`,
    }));
    return {
      code: 'validation_failed' as const,
      errors,
      message:
        errors.length === 1
          ? errors[0].message
          : `Unsupported fields for ${type}: ${fields}.`,
    };
  }

  if (isProviderOutOfCredit(title, message)) {
    const job = PERSISTED_VIDEO_JOB.exec(message)?.[1];
    return {
      code: 'provider_out_of_credit' as const,
      message: [
        'The generation provider is out of credit. Adding Genfeed credits will not resolve this.',
        job
          ? `Check job ${job} with check_job before retrying to avoid a second charge.`
          : 'Contact support before submitting again.',
      ].join(' '),
    };
  }

  return null;
}
