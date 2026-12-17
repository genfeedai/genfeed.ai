import { ROLES_KEY } from '@api/helpers/decorators/roles/roles.decorator';
import { MemberRole } from '@genfeedai/contracts';
import { validate } from 'class-validator';
import {
  IssueDraftFeedbackDto,
  SubmitDraftFeedbackDto,
} from '../../dto/draft-feedback.dto';
import { DraftFeedbackController } from './draft-feedback.controller';

describe('draft review permissions', () => {
  it.each(['issue', 'history', 'revoke'] as const)(
    'limits %s to publishing roles',
    (operation) => {
      expect(
        Reflect.getMetadata(
          ROLES_KEY,
          DraftFeedbackController.prototype[operation],
        ),
      ).toEqual([MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR]);
    },
  );
  it('requires bounded expiry and accepts no approval or post mutation fields', async () => {
    expect(
      await validate(Object.assign(new IssueDraftFeedbackDto(), { hours: 0 })),
    ).not.toHaveLength(0);
    const input = Object.assign(new SubmitDraftFeedbackDto(), {
      token: 'b3Jn.' + 'a'.repeat(64),
      feedback: 'Please shorten',
      approved: true,
      description: 'replace',
    });
    const errors = await validate(input, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    expect(errors.map((e) => e.property).sort()).toEqual([
      'approved',
      'description',
    ]);
  });
});
