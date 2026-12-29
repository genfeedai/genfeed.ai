'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import NotFoundState from '@ui/feedback/NotFoundState';
import Container from '@ui/layout/container/Container';
import { useTranslations } from 'next-intl';

type Props = {
  type: string;
};

export default function IngredientDetailNotFound({ type }: Props) {
  const translate = useTranslations('pages.adminTitles');

  return (
    <Container label={translate('asset')}>
      <NotFoundState
        backLinkHref={`${APP_ROUTES.ADMIN.CONTENT.INGREDIENTS}/${type}`}
        backLinkLabel={`Back to ${type}`}
        message="The ingredient you're looking for doesn't exist or has been deleted."
        title="Ingredient Not Found"
      />
    </Container>
  );
}
