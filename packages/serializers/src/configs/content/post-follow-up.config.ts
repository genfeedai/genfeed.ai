import { postFollowUpAttributes } from '@serializers/attributes/content/post-follow-up.attributes';
import { STANDARD_ENTITY_RELS } from '@serializers/relationships';

export const postFollowUpSerializerConfig = {
  attributes: postFollowUpAttributes,
  type: 'post-follow-up',
  ...STANDARD_ENTITY_RELS,
};
