import { truncateCenter } from "@editor/utils/textUtils";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";
import "@editor/components/viewer/readerRail/ReaderDocumentTitle.css";

interface ReaderDocumentTitleProps {
  name: string;
  /** Space the side panels take on the right, in rem. */
  rightMarginRem: number;
  scrollbarWidth: number;
}

/**
 * The name of the document being read, floated over the top of the pages as
 * the page bar is over the bottom. Reading hides the workbench bar that names
 * it everywhere else, and with several documents open nothing else would.
 */
export function ReaderDocumentTitle({
  name,
  rightMarginRem,
  scrollbarWidth,
}: ReaderDocumentTitleProps) {
  return (
    <div
      className="reader-document-title-dock"
      // Centred on the pages the same way the page bar's dock is.
      style={{
        right: `${rightMarginRem}rem`,
        paddingInlineEnd: `${scrollbarWidth}px`,
      }}
    >
      <div
        className={`reader-document-title ${privateContentClassName}`}
        title={name}
      >
        {truncateCenter(name, 60)}
      </div>
    </div>
  );
}

export default ReaderDocumentTitle;
