import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigation } from "@editor/contexts/NavigationContext";
import { useViewer } from "@editor/contexts/ViewerContext";
import { useOfferSignatureFields } from "@editor/hooks/signing/useOfferSignatureFields";
import {
  useSignatureFieldPicker,
  type StampGuideRect,
} from "@editor/contexts/SignatureFieldPickerContext";
import type { CertSignParameters } from "@editor/hooks/tools/certSign/useCertSignParameters";
import { stampLabels } from "@editor/hooks/tools/certSign/useCertSignOperation";
import { useSignatureLogo } from "@editor/hooks/tools/certSign/useSignatureLogo";
import { useImageFile } from "@editor/hooks/tools/certSign/useImageFile";
import {
  describeUploadedCertificate,
  getServerSigningCertificate,
  type CertificateUpload,
  type HardwareCertificateInfo,
} from "@editor/services/hardwareSigningService";
import {
  DEFAULT_STAMP_MARGIN,
  DEFAULT_STAMP_SIZE,
  renderStampPreview,
  stampDetails,
} from "@editor/services/signatureStampPreview";
import {
  pdfBoxToViewerRect,
  readSignatureLayout,
  viewerRectToPdfBox,
  type SignatureLayout,
} from "@editor/services/signatureFieldLayout";
import { isStirlingFile } from "@editor/types/fileContext";
import { pdfSourceKey } from "@editor/utils/pdfSourceKey";

type ParameterChange = <K extends keyof CertSignParameters>(
  key: K,
  value: CertSignParameters[K],
) => void;

interface StampPlacementOptions {
  /** A workbench file, or a preview file shown outside the workbench. */
  file: File | null;
  parameters: CertSignParameters;
  onParameterChange: ParameterChange;
  /** False while results are shown: any parameter write would reset them. */
  active: boolean;
  deviceCertificate: HardwareCertificateInfo | null;
  /** Fields someone else already signs into. */
  excludeFields?: readonly string[];
  /** The checked upload's holder, named on the preview instead of a placeholder. */
  uploadedHolder?: string | null;
}

export interface CertSignStampPlacement {
  layout: SignatureLayout | null;
  /** The empty fields this signer may choose. */
  fields: SignatureLayout["emptyFields"];
  placing: boolean;
  placedPage: number | null;
  place: () => void;
  stopPlacing: () => void;
  /**
   * Puts the signature on `page`, clamped to the document's pages, and scrolls the viewer to it.
   * A box the user has moved keeps its spot on the new page; the default box stays in the
   * bottom-right corner.
   */
  moveToPage: (page: number) => void;
  preview: string | null;
}

interface PageSize {
  width: number;
  height: number;
}

/**
 * The box the server draws when the request has none, on an unrotated page. Mirrors
 * SignatureStampPlacement.defaultRectangle.
 */
function defaultStampRect(page: PageSize): StampGuideRect {
  const width = Math.min(DEFAULT_STAMP_SIZE.width, page.width);
  const height = Math.min(DEFAULT_STAMP_SIZE.height, page.height);
  const marginX = Math.min(DEFAULT_STAMP_MARGIN, (page.width - width) / 2);
  const marginY = Math.min(DEFAULT_STAMP_MARGIN, (page.height - height) / 2);
  return {
    width,
    height,
    x: page.width - marginX - width,
    y: page.height - marginY - height,
  };
}

function fitOnPage(rect: StampGuideRect, page: PageSize): StampGuideRect {
  const width = Math.min(rect.width, page.width);
  const height = Math.min(rect.height, page.height);
  return {
    width,
    height,
    x: Math.min(Math.max(rect.x, 0), page.width - width),
    y: Math.min(Math.max(rect.y, 0), page.height - height),
  };
}

interface Placed {
  pageIndex: number;
  rect: StampGuideRect;
  /**
   * False while the box is the server's default. The request then leaves the box out and the
   * server draws it, so a signature nobody moved signs exactly as it would without this guide.
   */
  chosen: boolean;
}

interface ScrollTarget {
  pageIndex: number;
  rect: StampGuideRect;
}

function useSignatureLayout(file: File | null) {
  const [layout, setLayout] = useState<SignatureLayout | null>(null);
  useEffect(() => {
    setLayout(null);
    if (!file) return;
    let cancelled = false;
    file
      .arrayBuffer()
      .then(readSignatureLayout)
      .then((next) => {
        if (!cancelled) setLayout(next);
      })
      .catch((error) => {
        console.warn("Could not read signature fields:", error);
        if (!cancelled) setLayout({ emptyFields: [], cropBoxes: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [file]);
  return layout;
}

interface Signer {
  name: string | null;
  subject: string | null;
}

function signerOf(cert: HardwareCertificateInfo): Signer {
  return {
    name: cert.subjectCommonName || null,
    subject: cert.displaySubject || null,
  };
}

function useServerSigner(serverSigning: boolean): Signer | null {
  const [signer, setSigner] = useState<Signer | null>(null);
  useEffect(() => {
    setSigner(null);
    if (!serverSigning) return;
    let cancelled = false;
    getServerSigningCertificate().then((cert) => {
      if (!cancelled && cert) setSigner(signerOf(cert));
    });
    return () => {
      cancelled = true;
    };
  }, [serverSigning]);
  return signer;
}

// Waits for typing to pause so each password keystroke is not a request.
const UPLOAD_LOOKUP_DELAY_MS = 400;

// Only the chosen format's file, so a stale upload of another kind is not read.
function uploadOf(parameters: CertSignParameters): CertificateUpload | null {
  const { certType, certFile, p12File, jksFile, password } = parameters;
  switch (certType) {
    case "PEM":
      return certFile ? { certType, file: certFile, password: "" } : null;
    case "PKCS12":
    case "PFX":
      return p12File ? { certType, file: p12File, password } : null;
    case "JKS":
      return jksFile ? { certType, file: jksFile, password } : null;
    default:
      return null;
  }
}

function useUploadedSigner(parameters: CertSignParameters): Signer | null {
  const upload =
    parameters.signMode === "MANUAL" && parameters.showSignature
      ? uploadOf(parameters)
      : null;
  const certType = upload?.certType;
  const file = upload?.file;
  const password = upload?.password ?? "";
  const [signer, setSigner] = useState<Signer | null>(null);
  useEffect(() => {
    setSigner(null);
    if (!certType || !file) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      describeUploadedCertificate({ certType, file, password }).then((cert) => {
        if (!cancelled && cert) setSigner(signerOf(cert));
      });
    }, UPLOAD_LOOKUP_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [certType, file, password]);
  return signer;
}

type StampRenderer = (width: number, height: number) => string | null;

/**
 * Draws the stamp as the server will, at a given size in points, for the placement guide.
 */
function useStampRenderer(
  parameters: CertSignParameters,
  deviceCertificate: HardwareCertificateInfo | null,
  uploadedHolder?: string | null,
): StampRenderer {
  const { t } = useTranslation();
  const logo = useSignatureLogo();
  const image = useImageFile(parameters.signatureImage ?? null);
  const server = useServerSigner(parameters.signMode === "AUTO");
  const device =
    parameters.signMode === "DEVICE" &&
    deviceCertificate &&
    deviceCertificate.alias === parameters.alias
      ? signerOf(deviceCertificate)
      : null;
  const lookedUp = useUploadedSigner(parameters);
  // Shared signing already knows the holder; the tool looks it up from the uploaded file.
  const uploaded =
    parameters.signMode === "MANUAL" && uploadedHolder
      ? { name: uploadedHolder, subject: null }
      : lookedUp;
  const certificate = server ?? device ?? uploaded;
  const knownHolder = certificate?.name || null;
  const typedName = parameters.name.trim();
  const namePlaceholder = !typedName && !knownHolder;
  const signer =
    typedName ||
    knownHolder ||
    t("certSign.appearance.placement.yourName", "Name from your certificate");
  const holder =
    typedName ||
    knownHolder ||
    t(
      "certSign.appearance.placement.holderPlaceholder",
      "(name from your certificate)",
    );
  const subject = parameters.showCertificateDetails
    ? (certificate?.subject ??
      t(
        "certSign.appearance.placement.yourSubject",
        "(details from your certificate)",
      ))
    : null;
  const { stampGraphic, showWatermark } = parameters;
  const { reason, location } = parameters;

  return useMemo(() => {
    const content = {
      name: signer,
      details: stampDetails(stampLabels(t), {
        name: holder,
        date: new Date(),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        reason,
        location,
        subject,
      }),
      graphic: stampGraphic,
      image,
      watermark: showWatermark ? (logo?.image ?? null) : null,
      namePlaceholder,
    };
    return (width: number, height: number) =>
      renderStampPreview(content, width, height);
  }, [
    t,
    signer,
    namePlaceholder,
    holder,
    subject,
    reason,
    location,
    stampGraphic,
    image,
    showWatermark,
    logo,
  ]);
}

/** The stamp at the server's default box size, for showing where no box has been chosen. */
export function useDefaultStampPreview(
  parameters: CertSignParameters,
  deviceCertificate: HardwareCertificateInfo | null,
): string | null {
  const renderStamp = useStampRenderer(parameters, deviceCertificate);
  return useMemo(
    () => renderStamp(DEFAULT_STAMP_SIZE.width, DEFAULT_STAMP_SIZE.height),
    [renderStamp],
  );
}

/**
 * Offers the file's empty signature fields, and lets the user put the visible signature box
 * anywhere on a page instead. The box is drawn over the viewer, never added to the document, so
 * no save can write it into the file.
 */
export function useCertSignStampPlacement({
  file,
  parameters,
  onParameterChange,
  active,
  deviceCertificate,
  excludeFields,
  uploadedHolder,
}: StampPlacementOptions): CertSignStampPlacement {
  const { workbench, setWorkbench } = useNavigation();
  const { activeFileId, setActiveFileId, scrollActions } = useViewer();
  const { setGuide } = useSignatureFieldPicker();
  const fullLayout = useSignatureLayout(
    active && parameters.showSignature ? file : null,
  );
  // JSON keeps the memo stable by content; a field name may itself hold any separator.
  const excludeKey = JSON.stringify(excludeFields ?? []);
  const layout = useMemo(() => {
    const excluded = new Set<string>(JSON.parse(excludeKey));
    if (!fullLayout || excluded.size === 0) return fullLayout;
    return {
      ...fullLayout,
      emptyFields: fullLayout.emptyFields.filter(
        (field) => !excluded.has(field.name),
      ),
    };
  }, [fullLayout, excludeKey]);
  const fileKey = pdfSourceKey(file);

  const [placing, setPlacing] = useState(false);
  const [placed, setPlaced] = useState<Placed | null>(null);
  // A box chosen before this step was left and reopened, put back once the pages are known.
  const [restoring, setRestoring] = useState(parameters.stampBox ?? null);
  const offeredFieldFor = useRef<SignatureLayout | null>(null);
  const fieldJustOffered = useRef(false);

  const placingActive = parameters.showSignature && !parameters.fieldName;
  const renderStamp = useStampRenderer(
    parameters,
    deviceCertificate,
    uploadedHolder,
  );

  useEffect(() => {
    if (!layout || !restoring) return;
    setRestoring(null);
    const pageIndex = parameters.pageNumber - 1;
    const cropBox = layout.cropBoxes[pageIndex];
    if (!cropBox || parameters.fieldName) return;
    setPlaced({
      pageIndex,
      rect: pdfBoxToViewerRect(restoring, cropBox),
      chosen: true,
    });
  }, [layout, restoring, parameters.pageNumber, parameters.fieldName]);

  useEffect(() => {
    if (!layout || restoring || offeredFieldFor.current === layout) return;
    offeredFieldFor.current = layout;
    const pageCount = layout.cropBoxes.length;
    if (pageCount > 0 && parameters.pageNumber > pageCount) {
      onParameterChange("pageNumber", pageCount);
    }
    const names = layout.emptyFields.map((field) => field.name);
    if (parameters.fieldName && !names.includes(parameters.fieldName)) {
      onParameterChange("fieldName", undefined);
    } else if (!parameters.fieldName && !placed && names.length > 0) {
      fieldJustOffered.current = true;
      onParameterChange("fieldName", names[0]);
    }
  }, [
    layout,
    restoring,
    parameters.fieldName,
    parameters.pageNumber,
    placed,
    onParameterChange,
  ]);

  const stopPlacing = useCallback(() => setPlacing(false), []);

  // Only a workbench file can be opened in the viewer; a preview file is already on show.
  const workbenchFileId = file && isStirlingFile(file) ? file.fileId : null;
  const showInViewer = useCallback(() => {
    if (!workbenchFileId) return;
    if (activeFileId !== workbenchFileId) setActiveFileId(workbenchFileId);
    setWorkbench("viewer");
  }, [workbenchFileId, activeFileId, setActiveFileId, setWorkbench]);

  const place = useCallback(() => {
    showInViewer();
    setPlacing(true);
  }, [showInViewer]);

  const moveTo = useCallback(
    (pageIndex: number, rect: StampGuideRect) => {
      setPlacing(false);
      setPlaced({ pageIndex, rect, chosen: true });
      const cropBox = layout?.cropBoxes[pageIndex];
      if (!cropBox) return;
      onParameterChange("stampBox", viewerRectToPdfBox(rect, cropBox));
      onParameterChange("pageNumber", pageIndex + 1);
    },
    [layout, onParameterChange],
  );

  const scrollTarget = useRef<ScrollTarget | null>(null);
  const showingFile = workbenchFileId
    ? workbench === "viewer" && activeFileId === workbenchFileId
    : !!file;
  const scrollToTarget = useCallback(() => {
    const target = scrollTarget.current;
    if (!target) return;
    scrollTarget.current = null;
    const { pageIndex, rect } = target;
    scrollActions.centrePagePoint(pageIndex + 1, {
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
    });
  }, [scrollActions]);
  // A page chosen while another view is showing is scrolled to once the viewer shows this file.
  useEffect(() => {
    if (showingFile) scrollToTarget();
  }, [showingFile, scrollToTarget]);

  const showDefaultBox = useCallback(
    (pageIndex: number, page: PageSize) => {
      const rect = defaultStampRect(page);
      setPlaced({ pageIndex, rect, chosen: false });
      onParameterChange("pageNumber", pageIndex + 1);
      return rect;
    },
    [onParameterChange],
  );

  // The box is on the page from the moment the signature is shown, so it can be dragged
  // straight away; until it is, it sits where the server would put it.
  useEffect(() => {
    if (!active || !placingActive || !file || !layout || placed || placing)
      return;
    if (restoring) return;
    // The field just offered reaches the parameters on the next render.
    if (fieldJustOffered.current) {
      fieldJustOffered.current = false;
      return;
    }
    const pageCount = layout.cropBoxes.length;
    if (pageCount === 0) return;
    const pageIndex =
      Math.min(Math.max(parameters.pageNumber, 1), pageCount) - 1;
    const rect = showDefaultBox(pageIndex, layout.cropBoxes[pageIndex]);
    scrollTarget.current = { pageIndex, rect };
    if (showingFile) scrollToTarget();
  }, [
    active,
    placingActive,
    file,
    layout,
    placed,
    placing,
    restoring,
    parameters.pageNumber,
    showDefaultBox,
    showingFile,
    scrollToTarget,
  ]);

  const moveToPage = useCallback(
    (page: number) => {
      const pageSizes = layout?.cropBoxes ?? [];
      if (pageSizes.length === 0) {
        onParameterChange("pageNumber", Math.max(Math.round(page), 1));
        return;
      }
      const pageIndex =
        Math.min(Math.max(Math.round(page), 1), pageSizes.length) - 1;
      const pageSize = pageSizes[pageIndex];
      let rect: StampGuideRect;
      if (placed?.chosen) {
        rect = fitOnPage(placed.rect, pageSize);
        moveTo(pageIndex, rect);
      } else {
        rect = showDefaultBox(pageIndex, pageSize);
      }
      scrollTarget.current = { pageIndex, rect };
      if (showingFile) {
        scrollToTarget();
        return;
      }
      showInViewer();
    },
    [
      layout,
      placed,
      moveTo,
      showDefaultBox,
      onParameterChange,
      showingFile,
      scrollToTarget,
      showInViewer,
    ],
  );

  const guideSize = placed?.rect ?? DEFAULT_STAMP_SIZE;
  const guidePreview = useMemo(
    () => renderStamp(guideSize.width, guideSize.height),
    [renderStamp, guideSize.width, guideSize.height],
  );
  const pageSizes = useMemo(
    () =>
      (layout?.cropBoxes ?? []).map((box) => ({
        width: box.width,
        height: box.height,
      })),
    [layout],
  );
  useEffect(() => {
    if (
      !active ||
      !placingActive ||
      !fileKey ||
      !layout ||
      (!placing && !placed)
    ) {
      setGuide(null);
      return;
    }
    setGuide({
      fileId: fileKey,
      placing,
      pageIndex: placed?.pageIndex ?? null,
      rect: placed?.rect ?? null,
      pageSizes,
      defaultSize: DEFAULT_STAMP_SIZE,
      preview: guidePreview,
      onChange: moveTo,
    });
  }, [
    active,
    placingActive,
    fileKey,
    layout,
    placing,
    placed,
    pageSizes,
    guidePreview,
    moveTo,
    setGuide,
  ]);
  useEffect(() => () => setGuide(null), [setGuide]);

  const placedFor = useRef(fileKey);
  useEffect(() => {
    if (placedFor.current === fileKey) return;
    placedFor.current = fileKey;
    setPlacing(false);
    setPlaced(null);
    setRestoring(null);
  }, [fileKey]);

  useEffect(() => {
    if (active && !placingActive) {
      setPlacing(false);
      setPlaced(null);
    }
  }, [active, placingActive]);

  useEffect(() => {
    if (active && !restoring && !placed?.chosen && parameters.stampBox) {
      onParameterChange("stampBox", undefined);
    }
  }, [active, restoring, placed, parameters.stampBox, onParameterChange]);

  const stampPage = placed?.pageIndex;

  const emptyFields = useMemo(() => layout?.emptyFields ?? [], [layout]);
  const fieldName = parameters.fieldName ?? null;
  const chosenField = emptyFields.find((field) => field.name === fieldName);
  const stampBox = parameters.stampBox;
  const fieldPreview = useMemo(
    () =>
      chosenField
        ? renderStamp(chosenField.box.width, chosenField.box.height)
        : null,
    [chosenField, renderStamp],
  );
  const preview = useMemo(
    () =>
      fieldPreview ??
      renderStamp(
        stampBox?.width ?? DEFAULT_STAMP_SIZE.width,
        stampBox?.height ?? DEFAULT_STAMP_SIZE.height,
      ),
    [fieldPreview, stampBox, renderStamp],
  );
  const selectField = useCallback(
    (name: string) => onParameterChange("fieldName", name),
    [onParameterChange],
  );
  useOfferSignatureFields({
    enabled: active && parameters.showSignature,
    file,
    layout,
    selected: fieldName,
    onSelect: selectField,
    preview: fieldPreview,
  });

  return {
    layout,
    fields: emptyFields,
    placing,
    placedPage: stampPage === undefined ? null : stampPage + 1,
    place,
    stopPlacing,
    moveToPage,
    preview,
  };
}
