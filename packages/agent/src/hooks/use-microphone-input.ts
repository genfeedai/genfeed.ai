import {
  describeRecordedAudio,
  pickAudioRecordingFormat,
} from '@genfeedai/helpers/media/audio-recording/audio-recording-format.helper';
import { useCallback, useRef, useState, useSyncExternalStore } from 'react';

interface UseMicrophoneInputOptions {
  apiBaseUrl: string;
  getToken: () => Promise<string | null>;
  onTranscript: (text: string) => void;
  onError?: (error: string) => void;
}

interface UseMicrophoneInputReturn {
  isListening: boolean;
  isSupported: boolean;
  isTranscribing: boolean;
  startListening: () => void;
  stopListening: () => void;
}

function subscribeMediaSupport(): () => void {
  return () => undefined;
}

function getMediaSupportSnapshot(): boolean {
  return Boolean(navigator.mediaDevices?.getUserMedia);
}

function getMediaSupportServerSnapshot(): boolean {
  return false;
}

/** The reason the API gives, such as audio that is too long or too few credits. */
async function readRefusal(response: Response): Promise<string> {
  const fallback = `Transcription failed: ${response.status}`;
  try {
    const body: { errors?: Array<{ detail?: string }> } = await response.json();
    return body.errors?.[0]?.detail || fallback;
  } catch {
    return fallback;
  }
}

export function useMicrophoneInput({
  apiBaseUrl,
  getToken,
  onTranscript,
  onError,
}: UseMicrophoneInputOptions): UseMicrophoneInputReturn {
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const isSupported = useSyncExternalStore(
    subscribeMediaSupport,
    getMediaSupportSnapshot,
    getMediaSupportServerSnapshot,
  );

  const stopListening = useCallback(() => {
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive'
    ) {
      mediaRecorderRef.current.stop();
    }
    setIsListening(false);
  }, []);

  const startListening = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
      });
      const recordingFormat = pickAudioRecordingFormat();
      const mediaRecorder = new MediaRecorder(
        stream,
        recordingFormat?.recorderMimeType
          ? { mimeType: recordingFormat.recorderMimeType }
          : undefined,
      );
      mediaRecorderRef.current = mediaRecorder;
      chunksRef.current = [];

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      mediaRecorder.onstop = async () => {
        for (const track of stream.getTracks()) {
          track.stop();
        }
        const recordedAudio = describeRecordedAudio(mediaRecorder.mimeType);
        const blob = new Blob(chunksRef.current, {
          type: recordedAudio.blobType,
        });

        setIsTranscribing(true);
        try {
          const token = await getToken();
          const formData = new FormData();
          formData.append(
            'audio',
            blob,
            `recording.${recordedAudio.extension}`,
          );

          const { whenRequestOrganizationSettled } = await import(
            '@services/core/interceptor.service'
          );
          const response = await fetch(
            `${apiBaseUrl}/speech/transcribe/audio`,
            {
              body: formData,
              headers: {
                ...(await whenRequestOrganizationSettled()),
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
              },
              method: 'POST',
            },
          );

          if (!response.ok) throw new Error(await readRefusal(response));

          const data = await response.json();
          // Response is JSON:API serialized — extract transcript text
          const text =
            data?.data?.attributes?.text ??
            data?.data?.text ??
            data?.text ??
            '';
          if (text) {
            onTranscript(text);
          }
        } catch (err) {
          onError?.((err as Error).message ?? 'Transcription failed');
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorder.start();
      setIsListening(true);
    } catch (_err) {
      onError?.('Microphone access denied');
    }
  }, [apiBaseUrl, getToken, onTranscript, onError]);

  return {
    isListening,
    isSupported,
    isTranscribing,
    startListening,
    stopListening,
  };
}
