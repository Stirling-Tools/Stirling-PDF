import { EmptyState } from "@editor/ui/EmptyState";
import { Icon } from "@editor/ui/Icon";

/** The "nothing here" message every Form Editor mode shows, drawn the same way. */
export function FormEmptyState({ title }: { title: string }) {
  return (
    <EmptyState
      size="compact"
      icon={<Icon name="file-text" size={22} />}
      title={title}
    />
  );
}
