import { createStampTool } from "@editor/tools/stamp/createStampTool";

const Sign = createStampTool({
  toolId: "sign",
  translationScope: "sign",
  allowedSignatureSources: ["canvas", "image", "text", "saved"],
  defaultSignatureSource: "canvas",
  defaultSignatureType: "canvas",
  enableApplyAction: true,
  enableSharedSigning: true,
  settingsPanel: "wallet",
  certificateTab: true,
  panelSize: "lg",
});

export default Sign;
