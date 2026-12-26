import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHOTO_MAX_BYTES } from './christmas-format';
import { FilmPhotoField } from './film-photo-field';

const photoOf = (size: number) => {
  const file = new File(['x'], 'phone.jpg', { type: 'image/jpeg' });
  Object.defineProperty(file, 'size', { value: size });
  return file;
};

/** jsdom decodes no images: stand in for the browser's decoder and canvas. */
function stubImageDecoding() {
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn().mockResolvedValue({ close: vi.fn(), height: 3000, width: 4000 }),
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
    fillRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) =>
    done(new Blob(['small'], { type: 'image/jpeg' })),
  );
}

describe('a film photo over the upload limit', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('is accepted as a smaller JPEG copy', async () => {
    stubImageDecoding();
    URL.createObjectURL = () => 'blob:preview';
    const onChange = vi.fn();
    const onReject = vi.fn();
    render(
      <FilmPhotoField
        locale="en"
        name="Mia"
        photo={undefined}
        onChange={onChange}
        onPreparing={vi.fn()}
        onReject={onReject}
      />,
    );
    fireEvent.change(screen.getByLabelText('Mia'), {
      target: { files: [photoOf(PHOTO_MAX_BYTES + 1)] },
    });
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const [[{ file }]] = onChange.mock.calls;
    expect(file.type).toBe('image/jpeg');
    expect(file.size).toBeLessThanOrEqual(PHOTO_MAX_BYTES);
    expect(onReject).not.toHaveBeenCalled();
  });

  it('drops the old photo at once and never overwrites a later choice', async () => {
    let finish: (bitmap: object) => void = () => {};
    stubImageDecoding();
    vi.stubGlobal(
      'createImageBitmap',
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    URL.createObjectURL = () => 'blob:preview';
    const onChange = vi.fn();
    const onPreparing = vi.fn();
    render(
      <FilmPhotoField
        locale="en"
        name="Mia"
        photo={undefined}
        onChange={onChange}
        onPreparing={onPreparing}
        onReject={vi.fn()}
      />,
    );
    const input = screen.getByLabelText('Mia');
    fireEvent.change(input, {
      target: { files: [photoOf(PHOTO_MAX_BYTES + 1)] },
    });
    expect(onPreparing).toHaveBeenCalledTimes(1);
    const later = photoOf(10);
    fireEvent.change(input, { target: { files: [later] } });
    // `act` lets the superseded conversion run to its end.
    await act(async () => {
      finish({ close: vi.fn(), height: 3000, width: 4000 });
    });
    expect(onChange.mock.calls.map(([{ file }]) => file)).toEqual([later]);
  });

  it('drops a conversion still running when the step is left', async () => {
    let finish: (bitmap: object) => void = () => {};
    stubImageDecoding();
    vi.stubGlobal(
      'createImageBitmap',
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    // Everything the field hands back to the questionnaire.
    const arrived: unknown[] = [];
    const { unmount } = render(
      <FilmPhotoField
        locale="en"
        name="Mia"
        photo={undefined}
        onChange={(photo) => arrived.push(photo)}
        onPreparing={() => undefined}
        onReject={(reason) => arrived.push(reason)}
      />,
    );
    fireEvent.change(screen.getByLabelText('Mia'), {
      target: { files: [photoOf(PHOTO_MAX_BYTES + 1)] },
    });
    unmount();
    await act(async () => {
      finish({ close: vi.fn(), height: 3000, width: 4000 });
    });
    expect(arrived).toEqual([]);
  });
});
