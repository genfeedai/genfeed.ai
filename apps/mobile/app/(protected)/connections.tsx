import { useEffect, useState } from 'react';
import {
  AppState,
  Linking,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { createWorkflowScreenStyles } from '@/components/workflow-screen.styles';
import { useMobileAuth } from '@/contexts/auth-context';
import { useAsyncList } from '@/hooks/use-async-data';
import { useThemedStyles } from '@/hooks/use-themed-styles';
import {
  connectionUrl,
  fetchAccounts,
  type Network,
  networks,
} from '@/services/api/social';

export default function Connections() {
  const styles = useThemedStyles(createWorkflowScreenStyles);
  const { getToken } = useMobileAuth();
  const { data, error, refresh, isLoading } = useAsyncList(
    fetchAccounts,
    'social accounts',
  );
  const [busy, setBusy] = useState<Network | null>(null);
  const [notice, setNotice] = useState('');
  // use-effect-audit: ignore refresh credentials after returning from provider authorization
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => listener.remove();
  }, [refresh]);
  async function connect(network: Network) {
    setNotice('');
    setBusy(network);
    try {
      const token = await getToken();
      if (!token) throw new Error();
      await Linking.openURL(await connectionUrl(token, network));
    } catch {
      setNotice('Could not start authorization. Please try again.');
    } finally {
      setBusy(null);
    }
  }
  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.contentContainer}
    >
      <Text style={styles.meta}>
        Choose a network, approve access, then return to Genfeed.
      </Text>
      {error || notice ? (
        <Text accessibilityRole="alert" style={styles.errorText}>
          {notice || error?.message}
        </Text>
      ) : null}
      {isLoading && <Text style={styles.meta}>Loading accounts…</Text>}
      {data.map((account) => (
        <View key={account.id}>
          <Text style={styles.title}>{account.label}</Text>
          <Text style={styles.meta}>
            {account.ready ? 'Ready to publish' : 'Publishing unavailable'}
          </Text>
        </View>
      ))}
      <Pressable onPress={() => void refresh()}>
        <Text style={styles.link}>Refresh accounts</Text>
      </Pressable>
      {(Object.keys(networks) as Network[]).map((network) => (
        <Pressable
          key={network}
          accessibilityRole="button"
          disabled={!!busy}
          style={styles.card}
          onPress={() => void connect(network)}
        >
          <Text style={styles.title}>
            {busy === network ? 'Opening' : 'Connect'} {networks[network][0]} ↗
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}
