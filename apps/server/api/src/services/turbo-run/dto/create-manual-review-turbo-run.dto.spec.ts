import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { CreateManualReviewTurboRunDto } from '@api/services/turbo-run/dto/create-manual-review-turbo-run.dto';
import type { IValidationErrorResponse } from '@genfeedai/contracts/interfaces';
import { testId } from '@helpers/testing/test-id.helper';
import { type ArgumentMetadata, BadRequestException } from '@nestjs/common';

const MAX_REVIEW_ITEMS = 100;

const metadata: ArgumentMetadata = {
  metatype: CreateManualReviewTurboRunDto,
  type: 'body',
};

function buildBody(itemCount: number) {
  return {
    brandId: testId('brand'),
    items: Array.from({ length: itemCount }, (_value, index) => ({
      format: 'post',
      label: `Review item ${index}`,
    })),
  };
}

describe('CreateManualReviewTurboRunDto', () => {
  let pipe: ValidationPipe;

  beforeEach(() => {
    pipe = new ValidationPipe();
  });

  it(`accepts an items array at the ${MAX_REVIEW_ITEMS} limit`, async () => {
    await expect(
      pipe.transform(buildBody(MAX_REVIEW_ITEMS), metadata),
    ).resolves.toBeInstanceOf(CreateManualReviewTurboRunDto);
  });

  it('rejects an over-limit items array with a 400', async () => {
    const error = await pipe
      .transform(buildBody(MAX_REVIEW_ITEMS + 1), metadata)
      .then(
        () => null,
        (thrown: unknown) => thrown as BadRequestException,
      );

    expect(error).toBeInstanceOf(BadRequestException);

    const response = error?.getResponse() as IValidationErrorResponse;

    expect(
      response.errors.find((entry) => entry.property === 'items')?.constraints,
    ).toHaveProperty('arrayMaxSize');
  });

  it.each([
    ['https://example.com/coffee', true],
    ['javascript:alert(1)', false],
    ['example.com/coffee', false],
  ])(
    'checks the source story link %s',
    async (opportunitySourceUrl, isValid) => {
      const body = {
        brandId: testId('brand'),
        items: [{ format: 'post', opportunitySourceUrl }],
      };
      const result = pipe.transform(body, metadata);

      if (isValid) {
        await expect(result).resolves.toMatchObject({
          items: [{ opportunitySourceUrl }],
        });
      } else {
        await expect(result).rejects.toBeInstanceOf(BadRequestException);
      }
    },
  );
});
