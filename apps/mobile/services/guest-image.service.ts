import { requireOptionalNativeModule } from 'expo';
import { API_URL } from '@/services/api/base-http.service';

const device = requireOptionalNativeModule<{
  token: () => Promise<string | null>;
}>('GenfeedDeviceCheck');
const suffix = /(?:\/v1)?\/?$/;
export async function tryImage(prompt: string) {
  const deviceToken = await device?.token();
  if (!deviceToken) return { status: 'unsupported' } as const;
  const response = await fetch(
    `${API_URL.replace(suffix, '')}/v1/public/guest-images`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceToken, prompt }),
    },
  );
  if (response.status === 409) return { status: 'used' } as const;
  if (!response.ok) throw new Error('Unavailable');
  const data = await response.json();
  if (
    typeof data?.imageUrl !== 'string' ||
    !data.imageUrl.startsWith('https://')
  )
    throw new Error('Missing image');
  return { status: 'ready', imageUrl: data.imageUrl } as const;
}
