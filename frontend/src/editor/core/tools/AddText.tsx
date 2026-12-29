import { createStampTool } from "@editor/tools/stamp/createStampTool";

// AddText is text-only annotation (no drawing, no images, no save-to-library)
const AddText = createStampTool({
  toolId: "addText",
  translationScope: "addText",
  allowedSignatureSources: ["text"],
  defaultSignatureSource: "text",
  defaultSignatureType: "text",
  enableApplyAction: true,
  updatesPlacedText: true,
});

export default AddText;
