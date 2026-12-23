import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { useAllFiles } from "@editor/contexts/FileContext";
import { useFileSelectors } from "@editor/contexts/file/fileHooks";
import { useFilesModalContext } from "@editor/contexts/FilesModalContext";
import { useFileHandler } from "@editor/hooks/useFileHandler";
import { useFileThumbnail } from "@editor/hooks/useFileThumbnail";
import DocumentThumbnail from "@editor/components/shared/filePreview/DocumentThumbnail";
import { PrivateContent } from "@editor/components/shared/PrivateContent";
import {
  createQuickKey,
  type StirlingFileStub,
} from "@editor/types/fileContext";
import thumbnailStyles from "@editor/components/fileEditor/FileEditorThumbnail.module.css";
import { privateContentClassName } from "@editor/components/shared/privateContentClassName";

/** Picks one PDF without navigating away; library imports use the normal FileContext ingestion path. */
export function SigningDocumentPicker({
  value,
  onChange,
  disabled,
  loading,
  onLoadingChange,
}: {
  value: string | null;
  onChange: (fileId: string | null) => void;
  disabled: boolean;
  loading: boolean;
  onLoadingChange: (loading: boolean) => void;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const { fileStubs } = useAllFiles();
  const selectors = useFileSelectors();
  const { openFilesModal } = useFilesModalContext();
  const { addFiles } = useFileHandler();
  const pdfs = fileStubs.filter((file) =>
    file.name.toLowerCase().endsWith(".pdf"),
  );
  const selectedFile = pdfs.find((file) => file.id === value);

  const openLibrary = () => {
    openFilesModal({
      maxSelectable: 1,
      supportedFormats: ["pdf"],
      customHandler: async (files) => {
        if (
          files.length !== 1 ||
          !files[0].name.toLowerCase().endsWith(".pdf")
        ) {
          throw new Error(
            t(
              "signWorkspace.selectOnePdf",
              "Choose one PDF for this signing request.",
            ),
          );
        }
        onLoadingChange(true);
        try {
          const key = createQuickKey(files[0]);
          const findOpen = () =>
            selectors.getFiles().find((file) => createQuickKey(file) === key);
          // A library pick may already be loading into the workspace, in which
          // case addFiles skips it as a duplicate and returns nothing.
          const selected =
            findOpen() ??
            (await addFiles(files, { selectFiles: false }))[0] ??
            findOpen();
          if (!selected)
            throw new Error(
              t(
                "signWorkspace.uploadFailed",
                "Could not open this PDF. Please try again.",
              ),
            );
          onChange(selected.fileId);
        } finally {
          onLoadingChange(false);
        }
      },
    });
  };

  return (
    <div className="signing-workspace__document-picker">
      <div className="signing-document-picker__heading">
        <h2 id={headingId} title={selectedFile?.name}>
          {selectedFile ? (
            <PrivateContent>{selectedFile.name}</PrivateContent>
          ) : (
            t("signWorkspace.document", "Document")
          )}
        </h2>
        {selectedFile ? (
          <Button
            variant="secondary"
            disabled={disabled || loading}
            onClick={() => onChange(null)}
            leftSection={<Icon name="arrow-left" size={18} />}
          >
            {t("signWorkspace.changeDocument", "Change PDF")}
          </Button>
        ) : pdfs.length > 0 ? (
          <Button
            variant="secondary"
            loading={loading}
            disabled={disabled}
            leftSection={<Icon name="folder-open" size={18} />}
            onClick={openLibrary}
          >
            {t("signWorkspace.chooseFromLibrary", "Choose from library")}
          </Button>
        ) : null}
      </div>
      {selectedFile ? (
        <figure
          className="signing-document-picker__selected"
          aria-labelledby={headingId}
        >
          <SigningDocumentPreview
            key={selectedFile.id}
            file={selectedFile}
            floating
          />
        </figure>
      ) : pdfs.length > 0 ? (
        <fieldset
          disabled={disabled || loading}
          className="signing-document-picker__files"
        >
          <legend>
            {t("signWorkspace.chooseDocument", "Choose an open PDF")}
          </legend>
          <div className="signing-document-picker__grid">
            {pdfs.map((file) => (
              <SigningDocumentCard
                key={file.id}
                file={file}
                onSelect={() => onChange(file.id)}
              />
            ))}
          </div>
        </fieldset>
      ) : (
        <div className="signing-document-picker__empty">
          <div className="signing-document-picker__empty-content">
            <div
              className="signing-document-picker__empty-icon"
              aria-hidden="true"
            >
              <Icon name="file-text" size={40} />
            </div>
            <h3>
              {t("signWorkspace.choosePdfHeading", "Start with your document")}
            </h3>
            <p>
              {t(
                "signWorkspace.noOpenPdfs",
                "Choose a PDF from your library or add one from your computer.",
              )}
            </p>
            <Button
              size="lg"
              loading={loading}
              disabled={disabled}
              leftSection={<Icon name="folder-open" size={20} />}
              onClick={openLibrary}
            >
              {t("signWorkspace.choosePdf", "Choose a PDF")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function SigningDocumentCard({
  file,
  onSelect,
}: {
  file: StirlingFileStub;
  onSelect: () => void;
}) {
  return (
    <label className={`signing-document-card ${privateContentClassName}`}>
      <input
        type="radio"
        name="signing-document"
        aria-label={file.name}
        checked={false}
        onChange={onSelect}
      />
      <SigningDocumentPreview file={file} />
      <span className="signing-document-card__name" title={file.name}>
        {file.name}
      </span>
    </label>
  );
}

function SigningDocumentPreview({
  file,
  floating = false,
}: {
  file: StirlingFileStub;
  floating?: boolean;
}) {
  const { thumbnail, isEncrypted, isGenerating } = useFileThumbnail(file);
  const [pageRatio, setPageRatio] = useState(210 / 297);
  return (
    <div
      className={
        floating
          ? "signing-document-preview"
          : `${thumbnailStyles.thumbContainer} signing-document-card__preview`
      }
    >
      {floating && thumbnail && !isEncrypted ? (
        <PrivateContent>
          <img
            src={thumbnail}
            alt={`Preview of ${file.name}`}
            draggable={false}
            className="signing-document-preview__page"
            style={{ width: `min(100cqw, calc(100cqh * ${pageRatio}))` }}
            onLoad={(event) => {
              const image = event.currentTarget;
              if (image.naturalHeight > 0)
                setPageRatio(image.naturalWidth / image.naturalHeight);
            }}
          />
        </PrivateContent>
      ) : (
        <DocumentThumbnail
          file={file}
          thumbnail={thumbnail}
          isEncrypted={isEncrypted}
          isLoading={isGenerating}
          imgClassName={thumbnailStyles.thumbImage}
        />
      )}
    </div>
  );
}
