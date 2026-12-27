import {
  assertValidIntegrationProviderCatalog,
  getIntegrationProviderDefinition,
  listIntegrationProviderDefinitions,
  listIntegrationProvidersByCapability,
  providerSupportsCapability,
  resolveIntegrationProviderForCapability,
  validateIntegrationProviderDefinition,
} from './index';

describe('integration provider catalog', () => {
  it('lists the supported providers', () => {
    const providers = listIntegrationProviderDefinitions();

    expect(providers.map((provider) => provider.key)).toEqual([
      'linkedin',
      'twitter',
      'google_ads',
      'google_search_console',
      'meta_ads',
    ]);
  });

  it('validates every provider definition', () => {
    expect(() => assertValidIntegrationProviderCatalog()).not.toThrow();

    for (const provider of listIntegrationProviderDefinitions()) {
      expect(validateIntegrationProviderDefinition(provider)).toEqual([]);
    }
  });

  it('exposes provider setup metadata and capabilities', () => {
    const linkedIn = getIntegrationProviderDefinition('linkedin');

    expect(linkedIn?.displayName).toBe('LinkedIn');
    expect(linkedIn?.endpoints.apiBaseUrl).toBe('https://api.linkedin.com/v2');
    expect(linkedIn?.credentialFields.some((field) => field.secret)).toBe(true);
    expect(
      linkedIn ? providerSupportsCapability(linkedIn, 'publish_post') : false,
    ).toBe(true);

    const twitter = getIntegrationProviderDefinition('twitter');
    expect(twitter?.oauth?.scopes).toEqual(
      expect.arrayContaining(['tweet.write', 'media.write']),
    );
  });

  it('routes providers by capability with optional preference', () => {
    expect(listIntegrationProvidersByCapability('send_email')).toEqual([]);
    expect(
      resolveIntegrationProviderForCapability('send_email'),
    ).toBeUndefined();
    expect(
      resolveIntegrationProviderForCapability('publish_post', ['google_ads'])
        ?.key,
    ).toBe('linkedin');
    expect(
      resolveIntegrationProviderForCapability('publish_post', ['twitter'])?.key,
    ).toBe('twitter');
  });
});
