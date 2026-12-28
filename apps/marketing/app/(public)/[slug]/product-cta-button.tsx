import type { Product } from '@data/products.data';
import ConnectAgentButton from '@web-components/buttons/connect-agent/ConnectAgentButton';
import ButtonRequestAccess from '@web-components/buttons/request-access/button-request-access/ButtonRequestAccess';

type Props = Pick<Product, 'cta' | 'opensAgentConnect'>;

export default function ProductCTAButton({ cta, opensAgentConnect }: Props) {
  return opensAgentConnect ? (
    <ConnectAgentButton label={cta} trackingName="product_cta_click" />
  ) : (
    <ButtonRequestAccess label={cta} />
  );
}
