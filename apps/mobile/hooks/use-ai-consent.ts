import { useRef } from 'react';
import { Alert } from 'react-native';

export function useAIConsent() {
  const allowed = useRef(false);
  return (proceed: () => void) => {
    if (allowed.current) {
      proceed();
      return;
    }
    Alert.alert(
      'Share with AI providers?',
      'Genfeed sends your prompt and the context it needs, such as conversation history, website content or brand details, to third-party AI providers like OpenRouter, Anthropic, OpenAI and fal. Avoid sensitive information.\n\nIf you allow this, Genfeed asks again the next time this screen loads.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Allow',
          onPress: () => {
            allowed.current = true;
            proceed();
          },
        },
      ],
    );
  };
}
