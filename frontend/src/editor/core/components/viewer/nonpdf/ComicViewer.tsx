import { useTranslation } from "react-i18next";
import { ImageStage } from "@editor/components/viewer/nonpdf/ImageStage";
import { readComicPages } from "@editor/components/viewer/nonpdf/comicPages";
import { RarComicViewer } from "@editor/components/viewer/nonpdf/RarComicViewer";
import { useFileContent } from "@editor/components/viewer/nonpdf/useFileContent";
import {
  ViewerLoading,
  ViewerMessage,
  ViewerReadError,
} from "@editor/components/viewer/nonpdf/ViewerMessage";

export function ComicViewer({ file }: { file: File }) {
  const { t } = useTranslation();
  const content = useFileContent(file, readComicPages);
  if (content.status === "loading") return <ViewerLoading />;
  if (content.status === "error") return <ViewerReadError />;
  if (content.data === null) return <RarComicViewer file={file} />;
  if (content.data.count === 0) {
    return (
      <ViewerMessage
        icon="book-open"
        title={t("viewer.nonPdf.comicEmpty", "This comic has no pages")}
      />
    );
  }
  return (
    <ImageStage pages={content.data} name={file.name} fileSize={file.size} />
  );
}
