import {
  Children,
  useCallback,
  useEffect,
  useLayoutEffect,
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
import { Button } from "@editor/ui/Button";
import { rememberDecodedImage } from "@editor/utils/decodedImages";
import "@editor/components/shared/signatureFields/SignatureImagePicker.css";

export interface SignatureImageChoice {
  id: string;
  label: string;
  dataUrl: string;
  badge?: string;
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
  /** Called once a saved signature's file is ready and chosen. */
  onPickedSaved?: (id: string) => void;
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

// Must match grid-template-columns in SignatureImagePicker.css.
const COLUMNS = 3;
const COLLAPSED_ROWS = 2;
// A half row cut off at the bottom shows the list scrolls.
const EXPANDED_ROWS = 3.5;

/**
 * The saved signatures that fit in `room` tiles, newest first. A chosen one that
 * would not fit takes the last place, so the choice stays in view.
 */
function collapsedChoices(
  choices: SignatureImageChoice[],
  room: number,
  chosenId: string | undefined,
): SignatureImageChoice[] {
  const shown = choices.slice(0, room);
  const chosen = choices.find((choice) => choice.id === chosenId);
  if (!chosen || shown.includes(chosen) || room === 0) return shown;
  return [...shown.slice(0, room - 1), chosen];
}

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
  onPickedSaved,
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
        if (!stillCurrent()) return;
        onChange(file);
        onPickedSaved?.(choice.id);
      })
      .catch(() => {
        if (stillCurrent()) setFailed(true);
      });
  };

  const [expanded, setExpanded] = useState(false);
  const unsavedShown = !!(unsaved && unsavedUrl);
  const otherTiles = Children.count(leadingTiles) + (unsavedShown ? 1 : 0) + 1; // + new signature
  const room = Math.max(COLLAPSED_ROWS * COLUMNS - otherTiles, 0);
  const overflows = tiles.length > room;
  const shownTiles =
    overflows && !expanded
      ? collapsedChoices(tiles, room, selectionShown ? selectedId : undefined)
      : tiles;

  const grid = useRef<HTMLDivElement>(null);
  const [expandedHeight, setExpandedHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const cells = grid.current?.children;
    if (!expanded || !cells || cells.length <= COLUMNS) {
      setExpandedHeight(null);
      return;
    }
    const first = cells[0] as HTMLElement;
    const nextRow = cells[COLUMNS] as HTMLElement;
    const pitch = nextRow.offsetTop - first.offsetTop;
    setExpandedHeight(pitch > 0 ? pitch * EXPANDED_ROWS : null);
  }, [expanded, shownTiles.length]);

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
        ref={grid}
        className="signature-image-picker__grid"
        data-expanded={expanded || undefined}
        style={
          expanded && expandedHeight !== null
            ? { maxHeight: expandedHeight }
            : undefined
        }
        role="group"
        aria-label={heading}
      >
        {leadingTiles}
        {shownTiles.map((choice) => (
          <SignatureTile
            key={choice.id}
            label={choice.label}
            dataUrl={choice.dataUrl}
            badge={choice.badge}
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
      {overflows && (
        <Button
          className="signature-image-picker__more"
          variant="tertiary"
          size="sm"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
        >
          {expanded
            ? t("certSign.appearance.graphic.showLess", "Show less")
            : t("certSign.appearance.graphic.showMore", "Show more")}
        </Button>
      )}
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
