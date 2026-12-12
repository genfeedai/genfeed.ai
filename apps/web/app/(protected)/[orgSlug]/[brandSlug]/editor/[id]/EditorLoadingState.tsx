import Loading from '@ui/loading/default/Loading';

export default function EditorLoadingState() {
  return (
    <Loading
      className="h-full min-h-64"
      layout="block"
      size="2xl"
      tone="primary"
    />
  );
}
