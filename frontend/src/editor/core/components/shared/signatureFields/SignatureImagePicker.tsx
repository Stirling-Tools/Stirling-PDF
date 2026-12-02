import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { Group, Text } from "@mantine/core";
import {
  NewSignatureTile,
  SignatureTile,
} from "@editor/components/tools/sign/wallet/SignatureTile";
import { ToolInfoTooltip } from "@editor/components/tools/shared/ToolInfoTooltip";
import { rememberDecodedImage } from "@editor/utils/decodedImages";
import "@editor/components/shared/signatureFields/SignatureImagePicker.css";

export interface SignatureImageChoice {
  id: string;
  label: string;
  dataUrl: string;
}

interface SignatureImagePickerProps {
  /** Saved signatures to offer, newest first. */
  saved: SignatureImageChoice[];
  value: File | undefined;
  onChange: (file: File | undefined) => void;
  /**
   * Called as an image tile is clicked. A saved signature reaches `onChange` only
   * once it decodes, and only if the returned check still holds then.
   */
  onPickStart?: () => () => boolean;
  onAdd: () => void;
  disabled?: boolean;
  addLabel?: string;
  /** False while a choice outside the picker is active, so no image tile shows as chosen. */
  selectionShown?: boolean;
  /** Further choices drawn before the saved images. */
  leadingTiles?: ReactNode;
  /** Drops the visible heading where the surrounding control already names the choice. */
  headingHidden?: boolean;
}

const pickedFrom = new WeakMap<File, string>();

interface PreparedFile {
  dataUrl: string;
  file: Promise<File>;
}

export async function signatureImageFile(
  choice: Omit<SignatureImageChoice, "id"> & { id?: string },
): Promise<File> {
  const image = new Image();
  image.src = choice.dataUrl;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth || 600;
  canvas.height = image.naturalHeight || 200;
  canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!blob) throw new Error("Could not read the saved signature");
  const file = new File([blob], `${choice.label || "signature"}.png`, {
    type: "image/png",
  });
  if (choice.id) pickedFrom.set(file, choice.id);
  rememberDecodedImage(file, image);
  return file;
}

function useObjectUrl(file: File | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url;
}

/** Picks the image drawn beside the signature details: a saved signature or a new one. */
export function SignatureImagePicker({
  saved,
  value,
  onChange,
  onPickStart,
  onAdd,
  disabled = false,
  addLabel,
  selectionShown = true,
  leadingTiles,
  headingHidden = false,
}: SignatureImagePickerProps) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  const selectedId = value ? pickedFrom.get(value) : undefined;
  const unsaved = value && selectedId === undefined ? value : undefined;
  const unsavedUrl = useObjectUrl(unsaved);
  const heading = t(
    "certSign.appearance.graphic.imageTitle",
    "Signature image",
  );
  const tiles = useMemo(
    () => saved.filter((choice) => choice.dataUrl),
    [saved],
  );

  // Each saved signature is made into its file once, as the picker shows it, so a
  // click can hand over the same file within the frame instead of re-encoding it.
  const files = useRef(new Map<string, PreparedFile>());
  const fileFor = useCallback((choice: SignatureImageChoice) => {
    const prepared = files.current.get(choice.id);
    if (prepared?.dataUrl === choice.dataUrl) return prepared.file;
    const file = signatureImageFile(choice);
    const entry = { dataUrl: choice.dataUrl, file };
    files.current.set(choice.id, entry);
    file.catch(() => {
      if (files.current.get(choice.id) === entry)
        files.current.delete(choice.id);
    });
    return file;
  }, []);
  useEffect(() => {
    for (const choice of tiles) fileFor(choice).catch(() => {});
  }, [tiles, fileFor]);

  const choose = (choice: SignatureImageChoice) => {
    const stillCurrent = onPickStart?.() ?? (() => true);
    setFailed(false);
    fileFor(choice)
      .then((file) => {
        if (stillCurrent()) onChange(file);
      })
      .catch(() => {
        if (stillCurrent()) setFailed(true);
      });
  };

  return (
    <div className="signature-image-picker">
      {!headingHidden && (
        <Group gap={4} wrap="nowrap">
          <Text size="sm" fw={500}>
            {heading}
          </Text>
          <ToolInfoTooltip
            label={t(
              "certSign.appearance.graphic.imageHint",
              "A handwritten signature or seal, PNG or JPEG",
            )}
            ariaLabel={t("common.aboutField", "About {{field}}", {
              field: heading,
            })}
          />
        </Group>
      )}
      <div
        className="signature-image-picker__grid"
        role="group"
        aria-label={heading}
      >
        {leadingTiles}
        {tiles.map((choice) => (
          <SignatureTile
            key={choice.id}
            label={choice.label}
            dataUrl={choice.dataUrl}
            selected={selectionShown && selectedId === choice.id}
            disabled={disabled}
            actions={[]}
            onClick={() => choose(choice)}
          />
        ))}
        {unsaved && unsavedUrl && (
          <SignatureTile
            label={unsaved.name.replace(/\.png$/, "")}
            dataUrl={unsavedUrl}
            selected={selectionShown}
            disabled={disabled}
            actions={[]}
            onClick={() => {
              onPickStart?.();
              onChange(unsaved);
            }}
          />
        )}
        <NewSignatureTile
          label={addLabel ?? t("certSign.appearance.graphic.add", "Add")}
          disabled={disabled}
          onClick={onAdd}
        />
      </div>
      {failed && (
        <Text size="xs" c="var(--c-danger)" role="alert">
          {t(
            "certSign.appearance.graphic.savedFailed",
            "That signature could not be used. Try another or add a new one.",
          )}
        </Text>
      )}
    </div>
  );
}
