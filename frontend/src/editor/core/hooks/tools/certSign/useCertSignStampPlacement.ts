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
  type HardwareCertificateInfo,
} from "@editor/services/hardwareSigningService";
import {
  DEFAULT_STAMP_MARGIN,
  DEFAULT_STAMP_SIZE,
  renderStampPreview,
  stampDetails,
} from "@editor/services/signatureStampPreview";
import {
  readSignatureLayout,
  viewerRectToPdfBox,
  type SignatureLayout,
} from "@editor/services/signatureFieldLayout";
import type { StirlingFile } from "@editor/types/fileContext";

type ParameterChange = <K extends keyof CertSignParameters>(
  key: K,
  value: CertSignParameters[K],
) => void;

interface StampPlacementOptions {
  file: StirlingFile | null;
  parameters: CertSignParameters;
  onParameterChange: ParameterChange;
  /** False while results are shown: any parameter write would reset them. */
  active: boolean;
  deviceCertificate: HardwareCertificateInfo | null;
}

export interface CertSignStampPlacement {
  layout: SignatureLayout | null;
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

function useSignatureLayout(file: StirlingFile | null) {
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

type Upload = Parameters<typeof describeUploadedCertificate>[0];

// Only the chosen format's file, so a stale upload of another kind is not read.
function uploadOf(parameters: CertSignParameters): Upload | null {
  const { certType, certFile, p12File, jksFile, password } = parameters;
  switch (certType) {
    case "PEM":
      return certFile ? { certType, certFile, password: "" } : null;
    case "PKCS12":
    case "PFX":
      return p12File ? { certType, p12File, password } : null;
    case "JKS":
      return jksFile ? { certType, jksFile, password } : null;
    default:
      return null;
  }
}

function useUploadedSigner(parameters: CertSignParameters): Signer | null {
  const upload =
    parameters.signMode === "MANUAL" && parameters.showSignature
      ? uploadOf(parameters)
      : null;
  const file = upload?.certFile ?? upload?.p12File ?? upload?.jksFile;
  const certType = upload?.certType;
  const password = upload?.password;
  const [signer, setSigner] = useState<Signer | null>(null);
  useEffect(() => {
    setSigner(null);
    if (!certType || !file) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      describeUploadedCertificate({
        certType,
        certFile: certType === "PEM" ? file : undefined,
        p12File: certType === "PKCS12" || certType === "PFX" ? file : undefined,
        jksFile: certType === "JKS" ? file : undefined,
        password: password ?? "",
      }).then((cert) => {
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
  const uploaded = useUploadedSigner(parameters);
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
}: StampPlacementOptions): CertSignStampPlacement {
  const { workbench, setWorkbench } = useNavigation();
  const { activeFileId, setActiveFileId, scrollActions } = useViewer();
  const { setGuide } = useSignatureFieldPicker();
  const layout = useSignatureLayout(
    active && parameters.showSignature ? file : null,
  );

  const [placing, setPlacing] = useState(false);
  const [placed, setPlaced] = useState<Placed | null>(null);
  const offeredFieldFor = useRef<SignatureLayout | null>(null);
  const fieldJustOffered = useRef(false);

  const placingActive = parameters.showSignature && !parameters.fieldName;
  const renderStamp = useStampRenderer(parameters, deviceCertificate);

  useEffect(() => {
    if (!layout || offeredFieldFor.current === layout) return;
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
    parameters.fieldName,
    parameters.pageNumber,
    placed,
    onParameterChange,
  ]);

  const stopPlacing = useCallback(() => setPlacing(false), []);

  const place = useCallback(() => {
    if (file && activeFileId !== file.fileId) setActiveFileId(file.fileId);
    setWorkbench("viewer");
    setPlacing(true);
  }, [file, activeFileId, setActiveFileId, setWorkbench]);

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
  const showingFile =
    !!file && workbench === "viewer" && activeFileId === file.fileId;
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
      if (file && activeFileId !== file.fileId) setActiveFileId(file.fileId);
      setWorkbench("viewer");
    },
    [
      layout,
      placed,
      moveTo,
      showDefaultBox,
      onParameterChange,
      showingFile,
      scrollToTarget,
      file,
      activeFileId,
      setActiveFileId,
      setWorkbench,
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
      !file ||
      !layout ||
      (!placing && !placed)
    ) {
      setGuide(null);
      return;
    }
    setGuide({
      fileId: file.fileId,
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
    file,
    layout,
    placing,
    placed,
    pageSizes,
    guidePreview,
    moveTo,
    setGuide,
  ]);
  useEffect(() => () => setGuide(null), [setGuide]);

  const fileKey = file?.fileId ?? null;
  const placedFor = useRef(fileKey);
  useEffect(() => {
    if (placedFor.current === fileKey) return;
    placedFor.current = fileKey;
    setPlacing(false);
    setPlaced(null);
  }, [fileKey]);

  useEffect(() => {
    if (active && !placingActive) {
      setPlacing(false);
      setPlaced(null);
    }
  }, [active, placingActive]);

  useEffect(() => {
    if (active && !placed?.chosen && parameters.stampBox) {
      onParameterChange("stampBox", undefined);
    }
  }, [active, placed, parameters.stampBox, onParameterChange]);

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
    placing,
    placedPage: stampPage === undefined ? null : stampPage + 1,
    place,
    stopPlacing,
    moveToPage,
    preview,
  };
}
