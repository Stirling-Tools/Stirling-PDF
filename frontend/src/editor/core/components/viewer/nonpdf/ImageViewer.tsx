import { ImageStage } from "@editor/components/viewer/nonpdf/ImageStage";
import { readImagePages } from "@editor/components/viewer/nonpdf/imagePages";
import { useFileContent } from "@editor/components/viewer/nonpdf/useFileContent";
import {
  ViewerLoading,
  ViewerReadError,
} from "@editor/components/viewer/nonpdf/ViewerMessage";

const readPages = (file: File) => readImagePages(file);

interface ImageViewerProps {
  file: File;
  fileName: string;
}

export function ImageViewer({ file, fileName }: ImageViewerProps) {
  const content = useFileContent(file, readPages);
  if (content.status === "loading") return <ViewerLoading />;
  if (content.status === "error") return <ViewerReadError />;
  return (
    <ImageStage pages={content.data} name={fileName} fileSize={file.size} />
  );
}
