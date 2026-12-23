import type { ToolOperationConfigMap } from "@editor/data/useTranslatedToolRegistry";
import { asRegistryConfig } from "@editor/hooks/tools/shared/toolOperationTypes";
import { mergeOperationConfig } from "@editor/hooks/tools/merge/useMergeOperation";
import { certSignOperationConfig } from "@editor/hooks/tools/certSign/useCertSignOperation";
import { timestampPdfOperationConfig } from "@editor/hooks/tools/timestampPdf/useTimestampPdfOperation";
import { signOperationConfig } from "@editor/hooks/tools/sign/useSignOperation";
import { addPasswordOperationConfig } from "@editor/hooks/tools/addPassword/useAddPasswordOperation";
import { addWatermarkOperationConfig } from "@editor/hooks/tools/addWatermark/useAddWatermarkOperation";
import { addStampOperationConfig } from "@editor/components/tools/addStamp/useAddStampOperation";
import { sanitizeOperationConfig } from "@editor/hooks/tools/sanitize/useSanitizeOperation";
import { flattenOperationConfig } from "@editor/hooks/tools/flatten/useFlattenOperation";
import { unlockPdfFormsOperationConfig } from "@editor/hooks/tools/unlockPdfForms/useUnlockPdfFormsOperation";
import { autoFormDetectionOperationConfig } from "@editor/hooks/tools/autoFormDetection/useAutoFormDetectionOperation";
import { changePermissionsOperationConfig } from "@editor/hooks/tools/changePermissions/useChangePermissionsOperation";
import { archivePdfOperationConfig } from "@editor/hooks/tools/archivePdf/useArchivePdfOperation";
import { changeMetadataOperationConfig } from "@editor/hooks/tools/changeMetadata/useChangeMetadataOperation";
import { editTableOfContentsOperationConfig } from "@editor/hooks/tools/editTableOfContents/useEditTableOfContentsOperation";
import { cropOperationConfig } from "@editor/hooks/tools/crop/useCropOperation";
import { rotateOperationConfig } from "@editor/hooks/tools/rotate/useRotateOperation";
import { autoRotateOperationConfig } from "@editor/hooks/tools/autoRotate/useAutoRotateOperation";
import { splitOperationConfig } from "@editor/hooks/tools/split/useSplitOperation";
import { reorganizePagesOperationConfig } from "@editor/hooks/tools/reorganizePages/useReorganizePagesOperation";
import { adjustPageScaleOperationConfig } from "@editor/hooks/tools/adjustPageScale/useAdjustPageScaleOperation";
import { addPageNumbersOperationConfig } from "@editor/components/tools/addPageNumbers/useAddPageNumbersOperation";
import { pageLayoutOperationConfig } from "@editor/hooks/tools/pageLayout/usePageLayoutOperation";
import { bookletImpositionOperationConfig } from "@editor/hooks/tools/bookletImposition/useBookletImpositionOperation";
import { singleLargePageOperationConfig } from "@editor/hooks/tools/singleLargePage/useSingleLargePageOperation";
import { addAttachmentsOperationConfig } from "@editor/hooks/tools/addAttachments/useAddAttachmentsOperation";
import { createPortfolioOperationConfig } from "@editor/hooks/tools/createPortfolio/useCreatePortfolioOperation";
import { extractPagesOperationConfig } from "@editor/hooks/tools/extractPages/useExtractPagesOperation";
import { extractImagesOperationConfig } from "@editor/hooks/tools/extractImages/useExtractImagesOperation";
import { removePagesOperationConfig } from "@editor/hooks/tools/removePages/useRemovePagesOperation";
import { removeBlanksOperationConfig } from "@editor/hooks/tools/removeBlanks/useRemoveBlanksOperation";
import { removeAnnotationsOperationConfig } from "@editor/hooks/tools/removeAnnotations/useRemoveAnnotationsOperation";
import { removeImageOperationConfig } from "@editor/hooks/tools/removeImage/useRemoveImageOperation";
import { removePasswordOperationConfig } from "@editor/hooks/tools/removePassword/useRemovePasswordOperation";
import { removeCertificateSignOperationConfig } from "@editor/hooks/tools/removeCertificateSign/useRemoveCertificateSignOperation";
import { autoRenameOperationConfig } from "@editor/hooks/tools/autoRename/useAutoRenameOperation";
import { adjustContrastOperationConfig } from "@editor/hooks/tools/adjustContrast/useAdjustContrastOperation";
import { repairOperationConfig } from "@editor/hooks/tools/repair/useRepairOperation";
import { scannerImageSplitOperationConfig } from "@editor/hooks/tools/scannerImageSplit/useScannerImageSplitOperation";
import { overlayPdfsOperationConfig } from "@editor/hooks/tools/overlayPdfs/useOverlayPdfsOperation";
import { replaceColorOperationConfig } from "@editor/hooks/tools/replaceColor/useReplaceColorOperation";
import { classifyOperationConfig } from "@editor/hooks/tools/classify/useClassifyOperation";
import { compressOperationConfig } from "@editor/hooks/tools/compress/useCompressOperation";
import { convertOperationConfig } from "@editor/hooks/tools/convert/useConvertOperation";
import { ocrOperationConfig } from "@editor/hooks/tools/ocr/useOCROperation";
import { redactOperationConfig } from "@editor/hooks/tools/redact/useRedactOperation";

/** Operation configs load after first paint; startup only needs the tool metadata. */
export const TOOL_OPERATION_CONFIGS: ToolOperationConfigMap = {
  addAttachments: asRegistryConfig(addAttachmentsOperationConfig),
  addImage: asRegistryConfig(signOperationConfig),
  addPageNumbers: asRegistryConfig(addPageNumbersOperationConfig),
  addPassword: asRegistryConfig(addPasswordOperationConfig),
  addStamp: asRegistryConfig(addStampOperationConfig),
  addText: asRegistryConfig(signOperationConfig),
  adjustContrast: asRegistryConfig(adjustContrastOperationConfig),
  annotate: asRegistryConfig(signOperationConfig),
  archivePdf: asRegistryConfig(archivePdfOperationConfig),
  autoFormDetection: asRegistryConfig(autoFormDetectionOperationConfig),
  autoRename: asRegistryConfig(autoRenameOperationConfig),
  autoRotate: asRegistryConfig(autoRotateOperationConfig),
  bookletImposition: asRegistryConfig(bookletImpositionOperationConfig),
  certSign: asRegistryConfig(certSignOperationConfig),
  changeMetadata: asRegistryConfig(changeMetadataOperationConfig),
  changePermissions: asRegistryConfig(changePermissionsOperationConfig),
  classify: asRegistryConfig(classifyOperationConfig),
  compress: asRegistryConfig(compressOperationConfig),
  convert: asRegistryConfig(convertOperationConfig),
  createPortfolio: asRegistryConfig(createPortfolioOperationConfig),
  crop: asRegistryConfig(cropOperationConfig),
  editTableOfContents: asRegistryConfig(editTableOfContentsOperationConfig),
  extractImages: asRegistryConfig(extractImagesOperationConfig),
  extractPages: asRegistryConfig(extractPagesOperationConfig),
  flatten: asRegistryConfig(flattenOperationConfig),
  merge: asRegistryConfig(mergeOperationConfig),
  ocr: asRegistryConfig(ocrOperationConfig),
  overlayPdfs: asRegistryConfig(overlayPdfsOperationConfig),
  pageLayout: asRegistryConfig(pageLayoutOperationConfig),
  pdfToSinglePage: asRegistryConfig(singleLargePageOperationConfig),
  redact: asRegistryConfig(redactOperationConfig),
  removeAnnotations: asRegistryConfig(removeAnnotationsOperationConfig),
  removeBlanks: asRegistryConfig(removeBlanksOperationConfig),
  removeCertSign: asRegistryConfig(removeCertificateSignOperationConfig),
  removeImage: asRegistryConfig(removeImageOperationConfig),
  removePages: asRegistryConfig(removePagesOperationConfig),
  removePassword: asRegistryConfig(removePasswordOperationConfig),
  reorganizePages: asRegistryConfig(reorganizePagesOperationConfig),
  repair: asRegistryConfig(repairOperationConfig),
  replaceColor: asRegistryConfig(replaceColorOperationConfig),
  rotate: asRegistryConfig(rotateOperationConfig),
  sanitize: asRegistryConfig(sanitizeOperationConfig),
  scalePages: asRegistryConfig(adjustPageScaleOperationConfig),
  scannerImageSplit: asRegistryConfig(scannerImageSplitOperationConfig),
  sign: asRegistryConfig(signOperationConfig),
  split: asRegistryConfig(splitOperationConfig),
  timestampPdf: asRegistryConfig(timestampPdfOperationConfig),
  unlockPDFForms: asRegistryConfig(unlockPdfFormsOperationConfig),
  watermark: asRegistryConfig(addWatermarkOperationConfig),
};
