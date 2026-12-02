import Spinner from '@ui/primitives/spinner';
export default function EditorLoadingState() {
  return (
    <div className="flex h-full min-h-64 items-center justify-center">
      <Spinner className="size-12 text-primary" />
    </div>
  );
}
