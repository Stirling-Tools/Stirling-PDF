import { Menu } from "@mantine/core";
import { Icon } from "@editor/ui/Icon";
import { useRevealInFileManager } from "@editor/extensions/revealInFileManager";

interface RevealInFileManagerMenuItemProps {
  /** Absolute path on disk; absent renders nothing. */
  path: string | undefined;
  iconSize?: number | string;
}

/** Menu item that shows a file or folder in the OS file manager. Renders
 *  nothing where there is none, or nothing on disk to show. */
export function RevealInFileManagerMenuItem({
  path,
  iconSize = 20,
}: RevealInFileManagerMenuItemProps) {
  const fileManager = useRevealInFileManager();

  if (!fileManager || !path) return null;

  return (
    <Menu.Item
      leftSection={<Icon name="folder-open" size={iconSize} />}
      onClick={(e) => {
        e.stopPropagation();
        fileManager.reveal(path);
      }}
      data-testid="reveal-in-file-manager"
    >
      {fileManager.label}
    </Menu.Item>
  );
}
