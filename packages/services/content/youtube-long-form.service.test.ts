import {
  axiosResponse,
  installMockHttp,
  type MockHttpInstance,
  resourceDocument,
} from '@services/__mocks__/http.mock';
import { YoutubeLongFormService } from '@services/content/youtube-long-form.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('YoutubeLongFormService', () => {
  let http: MockHttpInstance;
  let service: YoutubeLongFormService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = YoutubeLongFormService.getInstance('youtube-long-form-token');
    http = installMockHttp(service);
  });

  it('runs the authenticated long-form workflow', async () => {
    const result = {
      content: 'Article body',
      contentId: 'article-1',
      executionId: 'execution-1',
      outputType: 'linkedin-article',
      summary: 'Summary',
      title: 'Title',
    } as const;
    http.post.mockResolvedValue(
      axiosResponse(resourceDocument(result, { id: result.contentId })),
    );

    await expect(
      service.create('upload-token', result.outputType),
    ).resolves.toEqual(expect.objectContaining(result));
    expect(http.post).toHaveBeenCalledWith('/youtube-long-form', {
      outputType: 'linkedin-article',
      uploadToken: 'upload-token',
    });
  });
});
