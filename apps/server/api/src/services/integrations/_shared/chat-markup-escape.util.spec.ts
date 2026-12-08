import { escapeChatMarkup } from '@api/services/integrations/_shared/chat-markup-escape.util';

describe('escapeChatMarkup', () => {
  it('writes ampersands and angle brackets as entities and leaves the rest', () => {
    expect(escapeChatMarkup('Tom & <b>Jerry</b> *stay* _put_')).toBe(
      'Tom &amp; &lt;b&gt;Jerry&lt;/b&gt; *stay* _put_',
    );
  });

  it('does not escape an entity twice in one pass', () => {
    expect(escapeChatMarkup('&lt;')).toBe('&amp;lt;');
  });
});
