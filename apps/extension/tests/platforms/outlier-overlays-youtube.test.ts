// @vitest-environment-options {"url":"https://www.youtube.com/@synthetic/videos"}
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  stopOutlierOverlays,
  syncOutlierOverlays,
} from '~platforms/outlier/outlier-overlays';

const TILE = 'yt-lockup-view-model';
const video = (id: number, views: number) => `<${TILE}>
  <a href="/watch?v=vid${id}"><yt-thumbnail-view-model></yt-thumbnail-view-model></a>
  <yt-content-metadata-view-model><div><span>${views} views</span><span>${10 + id} days ago</span></div></yt-content-metadata-view-model>
</${TILE}>`;

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(chrome.storage.local.get).mockResolvedValue({} as never);
  vi.mocked(chrome.runtime.sendMessage).mockReset();
});
afterEach(() => {
  stopOutlierOverlays();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it('leaves a YouTube channel page alone, however many videos it shows', async () => {
  document.body.innerHTML = [100, 110, 120, 130, 140, 150, 9000]
    .map((views, index) => video(index, views))
    .join('');
  const before = document.body.innerHTML;
  const queries = vi.spyOn(document, 'querySelectorAll');

  syncOutlierOverlays();
  await vi.advanceTimersByTimeAsync(1000);
  document.body.insertAdjacentHTML('beforeend', video(7, 500));
  syncOutlierOverlays();
  await vi.advanceTimersByTimeAsync(1000);

  expect(document.body.innerHTML).toBe(before + video(7, 500));
  expect(queries.mock.calls.flat().join()).not.toContain('yt-');
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
});
