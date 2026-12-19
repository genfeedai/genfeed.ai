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
      'Genfeed sends your prompt and relevant context, such as conversation history, website content or brand details, to third-party AI providers for this task. Image generation may use fal. Avoid sensitive information. Allow sharing for requests on this screen while it stays loaded?',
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
