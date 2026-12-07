import { describe, expect, test } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { expectConsole } from "@editor/tests/failOnConsole";
import {
  ToolCategoryId,
  SubcategoryId,
  type ToolRegistry,
  type ToolRegistryEntry,
} from "@editor/data/toolsTaxonomy";
import { type ToolId } from "@editor/types/toolId";
import {
  asRegistryConfig,
  ToolType,
} from "@editor/hooks/tools/shared/toolOperationTypes";
import { objectToFormData } from "@editor/hooks/tools/shared/toolApiMapping";
import {
  activeFileFields,
  defaultToolParams,
  deserializeToolStep,
  extractStepFiles,
  getExecutableTools,
  paramsOverDefaults,
  resolveToolDefaults,
  serializeToolStep,
  stepNeedsConfiguring,
  toolApiStep,
  toolParamsNeedConfiguring,
  type WorkingToolStep,
} from "@editor/hooks/tools/shared/toolAutomation";
import { compressOperationConfig } from "@editor/hooks/tools/compress/useCompressOperation";
import { defaultParameters as compressDefaults } from "@editor/hooks/tools/compress/useCompressParameters";
import { splitOperationConfig } from "@editor/hooks/tools/split/useSplitOperation";
import { SPLIT_METHODS } from "@editor/constants/splitConstants";
import { redactOperationConfig } from "@editor/hooks/tools/redact/useRedactOperation";
import { autoRotateOperationConfig } from "@editor/hooks/tools/autoRotate/useAutoRotateOperation";
import { defaultParameters as autoRotateDefaults } from "@editor/hooks/tools/autoRotate/useAutoRotateParameters";
import { addPasswordOperationConfig } from "@editor/hooks/tools/addPassword/useAddPasswordOperation";
import { changePermissionsOperationConfig } from "@editor/hooks/tools/changePermissions/useChangePermissionsOperation";
import { convertOperationConfig } from "@editor/hooks/tools/convert/useConvertOperation";
import { defaultParameters as convertDefaults } from "@editor/hooks/tools/convert/useConvertParameters";
import { archivePdfOperationConfig } from "@editor/hooks/tools/archivePdf/useArchivePdfOperation";
import { defaultParameters as archivePdfDefaults } from "@editor/hooks/tools/archivePdf/useArchivePdfParameters";
import { overlayPdfsOperationConfig } from "@editor/hooks/tools/overlayPdfs/useOverlayPdfsOperation";
import { defaultParameters as overlayDefaults } from "@editor/hooks/tools/overlayPdfs/useOverlayPdfsParameters";
import { certSignOperationConfig } from "@editor/hooks/tools/certSign/useCertSignOperation";
import { defaultParameters as certSignDefaults } from "@editor/hooks/tools/certSign/useCertSignParameters";

function entry(over: Partial<ToolRegistryEntry>): ToolRegistryEntry {
  return {
    icon: null,
    name: "",
    component: null,
    description: "",
    categoryId: ToolCategoryId.RECOMMENDED_TOOLS,
    subcategoryId: SubcategoryId.GENERAL,
    automationSettings: null,
    ...over,
  };
}

const NoopSettings = () => null;

// A migrated, param-less config (mappers present, no settings UI) -> "noSettings".
const repairConfig = asRegistryConfig({
  toolType: ToolType.singleFile,
  operationType: "repair",
  endpoint: "/api/v1/misc/repair",
  defaultParameters: {},
  buildFormData: () => new FormData(),
  toApiParams: () => ({}),
  fromApiParams: () => ({}),
});

// A config with no mappers (not migrated) -> "unsupported".
const changeMetadataConfig = asRegistryConfig({
  toolType: ToolType.singleFile,
  operationType: "changeMetadata",
  endpoint: "/api/v1/misc/update-metadata",
  defaultParameters: {},
  buildFormData: () => new FormData(),
});

const registry: Partial<ToolRegistry> = {
  compress: entry({
    name: "Compress",
    automationSettings: NoopSettings,
    operationConfig: asRegistryConfig(compressOperationConfig),
  }),
  repair: entry({ name: "Repair", operationConfig: repairConfig }),
  changeMetadata: entry({
    name: "Change metadata",
    automationSettings: NoopSettings,
    operationConfig: changeMetadataConfig,
  }),
  // Excluded: automation explicitly off.
  sign: entry({
    name: "Sign",
    supportsAutomate: false,
    operationConfig: repairConfig,
  }),
  // Excluded: no operationConfig at all.
  extractPages: entry({ name: "Extract pages" }),
};

// Separate registry so these don't change the getExecutableTools expectations above.
const dynamicRegistry: Partial<ToolRegistry> = {
  split: entry({
    name: "Split",
    automationSettings: NoopSettings,
    operationConfig: asRegistryConfig(splitOperationConfig),
  }),
  redact: entry({
    name: "Redact",
    automationSettings: NoopSettings,
    operationConfig: asRegistryConfig(redactOperationConfig),
  }),
  autoRotate: entry({
    name: "Auto Rotate",
    automationSettings: NoopSettings,
    operationConfig: asRegistryConfig(autoRotateOperationConfig),
  }),
};

describe("getExecutableTools", () => {
  test("custom frontend processors need a backend mapping even when they declare an endpoint", () => {
    const config = asRegistryConfig({
      toolType: ToolType.custom,
      operationType: "extractPages",
      endpoint: "/api/v1/general/rearrange-pages",
      customProcessor: async () => ({ files: [] }),
    });
    const customRegistry: Partial<ToolRegistry> = {
      extractPages: entry({ name: "Extract pages", operationConfig: config }),
    };

    expect(getExecutableTools(customRegistry)).toEqual([]);

    expect(
      getExecutableTools({
        extractPages: entry({
          name: "Extract pages",
          operationConfig: {
            ...config,
            toApiParams: () => ({ pageNumbers: "1" }),
          },
        }),
      }).map((tool) => tool.toolId),
    ).toEqual(["extractPages"]);
  });

  test("lists automatable tools with a resolvable endpoint, classified by support", () => {
    const tools = getExecutableTools(registry);
    expect(tools.map((t) => t.toolId)).toEqual([
      "changeMetadata",
      "compress",
      "repair",
    ]);
    expect(Object.fromEntries(tools.map((t) => [t.toolId, t.support]))).toEqual(
      {
        compress: "editable",
        repair: "noSettings",
        changeMetadata: "unsupported",
      },
    );
  });
});

describe("serialize/deserialize round-trip", () => {
  test("compress maps UI params to the backend body and back", () => {
    const step: WorkingToolStep = {
      toolId: "compress" as ToolId,
      operation: "/api/v1/misc/compress-pdf",
      params: {
        ...compressDefaults,
        compressionLevel: 7,
        compressionMethod: "filesize",
        fileSizeValue: "2",
        fileSizeUnit: "MB",
      },
      support: "editable",
    };

    const api = serializeToolStep(step, registry);
    expect(api.operation).toBe("/api/v1/misc/compress-pdf");
    expect(api.parameters).toMatchObject({
      optimizeLevel: 7,
      expectedOutputSize: "2MB",
    });

    const back = deserializeToolStep(api, registry);
    expect(back.toolId).toBe("compress");
    expect(back.params).toMatchObject({
      compressionLevel: 7,
      compressionMethod: "filesize",
      fileSizeValue: "2",
      fileSizeUnit: "MB",
    });
  });

  test("a stored step missing fields falls back to defaults, not undefined", () => {
    // Mappers echo absent stored fields as explicit undefined; settings UIs
    // then crash on things like keyLength.toString(). Defaults must win.
    const back = deserializeToolStep(
      { operation: "/api/v1/misc/compress-pdf", parameters: {} },
      registry,
    );
    expect(back.params.compressionLevel).toBe(
      compressDefaults.compressionLevel,
    );
    expect(
      Object.values(back.params).every((value) => value !== undefined),
    ).toBe(true);
  });

  test("an unknown endpoint is preserved as an unmapped step", () => {
    const step = deserializeToolStep(
      { operation: "/api/v1/unknown/thing", parameters: { keep: true } },
      registry,
    );
    expect(step.toolId).toBeNull();
    expect(step.support).toBe("unknown");
    expect(serializeToolStep(step, registry)).toEqual({
      operation: "/api/v1/unknown/thing",
      parameters: { keep: true },
    });
  });

  test("auto rotate carries its detection settings into the backend step", () => {
    // A custom-processor tool: the browser applies the rotations, but a backend
    // pipeline still has to receive the detection settings, which only happens
    // because the config declares mappers.
    const step: WorkingToolStep = {
      toolId: "autoRotate" as ToolId,
      operation: "/api/v1/misc/auto-rotate-pdf",
      params: {
        ...autoRotateDefaults,
        detectionMode: "osd",
        confidenceThreshold: 20,
        inferUndetected: false,
      },
      support: "editable",
    };

    const api = serializeToolStep(step, dynamicRegistry);
    expect(api.operation).toBe("/api/v1/misc/auto-rotate-pdf");
    expect(api.parameters).toEqual({
      detectionMode: "osd",
      confidenceThreshold: 20,
      inferUndetected: false,
    });

    const back = deserializeToolStep(api, dynamicRegistry);
    expect(back.toolId).toBe("autoRotate");
    expect(back.support).toBe("editable");
    expect(back.params).toMatchObject({
      detectionMode: "osd",
      confidenceThreshold: 20,
      inferUndetected: false,
    });
  });

  test("a dynamic-endpoint tool (split by chapters) round-trips as an editable step", () => {
    const step: WorkingToolStep = {
      toolId: "split" as ToolId,
      operation: "/api/v1/general/split-pdf-by-chapters",
      params: { method: SPLIT_METHODS.BY_CHAPTERS, bookmarkLevel: "2" },
      support: "editable",
    };

    const api = serializeToolStep(step, dynamicRegistry);
    expect(api.operation).toBe("/api/v1/general/split-pdf-by-chapters");
    expect(api.parameters).toMatchObject({ bookmarkLevel: 2 });

    // No `method` in the stored body, so this only matches via the declared endpoint set.
    const back = deserializeToolStep(api, dynamicRegistry);
    expect(back.toolId).toBe("split");
    expect(back.support).toBe("editable");
    expect(back.operation).toBe("/api/v1/general/split-pdf-by-chapters");
    expect(back.params).toMatchObject({ method: SPLIT_METHODS.BY_CHAPTERS });
  });

  test("a dynamic-endpoint tool whose routing field is dropped (redact) stays editable", () => {
    const step: WorkingToolStep = {
      toolId: "redact" as ToolId,
      operation: "/api/v1/security/auto-redact",
      params: { mode: "automatic", wordsToRedact: ["secret"] },
      support: "editable",
    };

    const api = serializeToolStep(step, dynamicRegistry);
    expect(api.operation).toBe("/api/v1/security/auto-redact");
    expect(api.parameters).not.toHaveProperty("mode");

    // No `mode` in the body, so it only matches via the declared set (replay would yield null).
    const back = deserializeToolStep(api, dynamicRegistry);
    expect(back.toolId).toBe("redact");
    expect(back.support).toBe("editable");
    expect(back.operation).toBe("/api/v1/security/auto-redact");
    expect(back.params).toMatchObject({ mode: "automatic" });
  });
});

describe("shared-endpoint disambiguation", () => {
  const addPassword = entry({
    name: "Add Password",
    automationSettings: NoopSettings,
    operationConfig: asRegistryConfig(addPasswordOperationConfig),
  });
  const changePermissions = entry({
    name: "Change Permissions",
    automationSettings: NoopSettings,
    operationConfig: asRegistryConfig(changePermissionsOperationConfig),
  });
  const ADD_PASSWORD = "/api/v1/security/add-password";

  // Permissions only, no encryption fields: this is Change Permissions.
  const permsOnly = {
    operation: ADD_PASSWORD,
    parameters: { preventPrinting: true },
  };
  // Carries keyLength (and a password): this is Add Password, even with a blank owner password.
  const withPassword = {
    operation: ADD_PASSWORD,
    parameters: { password: "s3cret", ownerPassword: "", keyLength: 256 },
  };

  // Both share an endpoint, so the wrong one would win by registry order without a discriminator.
  for (const [label, registry] of [
    ["add-password declared first", { addPassword, changePermissions }],
    ["change-permissions declared first", { changePermissions, addPassword }],
  ] as const) {
    test(`each stored step reloads as its own tool (${label})`, () => {
      expect(deserializeToolStep(permsOnly, registry).toolId).toBe(
        "changePermissions",
      );
      expect(deserializeToolStep(withPassword, registry).toolId).toBe(
        "addPassword",
      );
    });
  }
});

describe("convert (format-routed custom tool)", () => {
  const convertRegistry: Partial<ToolRegistry> = {
    convert: entry({
      name: "Convert",
      automationSettings: NoopSettings,
      operationConfig: asRegistryConfig(convertOperationConfig),
    }),
  };

  test("is offered as an editable step despite an unresolved default endpoint", () => {
    const tools = getExecutableTools(convertRegistry);
    expect(tools.map((t) => t.toolId)).toEqual(["convert"]);
    expect(tools[0].support).toBe("editable");
    // Its from/to are unset by default, so a representative endpoint stands in for the picker.
    expect(tools[0].endpoint).toBe("/api/v1/convert/file/pdf");
    expect(tools[0].endpoints).toContain("/api/v1/convert/pdf/word");
  });

  test("round-trips a PDF -> Word step, carrying from/to and the output format", () => {
    const step: WorkingToolStep = {
      toolId: "convert" as ToolId,
      operation: "/api/v1/convert/file/pdf",
      params: { ...convertDefaults, fromExtension: "pdf", toExtension: "docx" },
      support: "editable",
    };

    const api = serializeToolStep(step, convertRegistry);
    expect(api.operation).toBe("/api/v1/convert/pdf/word");
    expect(api.parameters).toMatchObject({
      fromExtension: "pdf",
      toExtension: "docx",
      outputFormat: "docx",
    });

    const back = deserializeToolStep(api, convertRegistry);
    expect(back.toolId).toBe("convert");
    expect(back.support).toBe("editable");
    expect(back.operation).toBe("/api/v1/convert/pdf/word");
    expect(back.params).toMatchObject({
      fromExtension: "pdf",
      toExtension: "docx",
    });
  });

  test("round-trips a PDF -> image step, restoring the image options", () => {
    const step: WorkingToolStep = {
      toolId: "convert" as ToolId,
      operation: "/api/v1/convert/file/pdf",
      params: {
        ...convertDefaults,
        fromExtension: "pdf",
        toExtension: "png",
        imageOptions: { ...convertDefaults.imageOptions, dpi: 600 },
      },
      support: "editable",
    };

    const api = serializeToolStep(step, convertRegistry);
    expect(api.operation).toBe("/api/v1/convert/pdf/img");
    expect(api.parameters).toMatchObject({ imageFormat: "png", dpi: "600" });

    const back = deserializeToolStep(api, convertRegistry);
    expect(back.operation).toBe("/api/v1/convert/pdf/img");
    expect(back.params).toMatchObject({
      toExtension: "png",
      imageOptions: { dpi: 600 },
    });
  });

  test("round-trips an image -> PDF step, restoring the from-image options", () => {
    const step: WorkingToolStep = {
      toolId: "convert" as ToolId,
      operation: "/api/v1/convert/file/pdf",
      params: {
        ...convertDefaults,
        fromExtension: "png",
        toExtension: "pdf",
        imageOptions: {
          ...convertDefaults.imageOptions,
          fitOption: "fillPage",
          autoRotate: false,
        },
      },
      support: "editable",
    };

    const api = serializeToolStep(step, convertRegistry);
    expect(api.operation).toBe("/api/v1/convert/img/pdf");
    expect(api.parameters).toMatchObject({
      fitOption: "fillPage",
      autoRotate: "false",
    });

    const back = deserializeToolStep(api, convertRegistry);
    expect(back.params).toMatchObject({
      imageOptions: { fitOption: "fillPage", autoRotate: false },
    });
  });

  test("round-trips a PDF -> PDF/UA step, restoring every accessibility option", () => {
    const step: WorkingToolStep = {
      toolId: "convert" as ToolId,
      operation: "/api/v1/convert/file/pdf",
      params: {
        ...convertDefaults,
        fromExtension: "pdf",
        toExtension: "pdfua",
        pdfUaOptions: {
          profile: "ua2",
          language: "fr-FR",
          overrideLanguage: true,
          title: "Rapport annuel",
          embedFonts: false,
          altText: "0:12=Graphique des revenus",
        },
      },
      support: "editable",
    };

    const api = serializeToolStep(step, convertRegistry);
    expect(api.operation).toBe("/api/v1/convert/pdf/ua");
    expect(api.parameters).toMatchObject({
      profile: "ua2",
      language: "fr-FR",
      overrideLanguage: "true",
      title: "Rapport annuel",
      embedFonts: "false",
      altText: "0:12=Graphique des revenus",
    });

    const back = deserializeToolStep(api, convertRegistry);
    expect(back.operation).toBe("/api/v1/convert/pdf/ua");
    expect(back.params).toMatchObject({
      toExtension: "pdfua",
      pdfUaOptions: {
        profile: "ua2",
        language: "fr-FR",
        overrideLanguage: true,
        title: "Rapport annuel",
        embedFonts: false,
        altText: "0:12=Graphique des revenus",
      },
    });
  });

  test("routes PDF/X through the shared PDF/A endpoint and recovers the PDF/X target", () => {
    const step: WorkingToolStep = {
      toolId: "convert" as ToolId,
      operation: "/api/v1/convert/file/pdf",
      params: { ...convertDefaults, fromExtension: "pdf", toExtension: "pdfx" },
      support: "editable",
    };

    const api = serializeToolStep(step, convertRegistry);
    // PDF/X has no endpoint of its own; it rides the PDF/A endpoint, distinguished by the bookkeeping.
    expect(api.operation).toBe("/api/v1/convert/pdf/pdfa");
    expect(api.parameters).toMatchObject({ toExtension: "pdfx" });

    const back = deserializeToolStep(api, convertRegistry);
    expect(back.operation).toBe("/api/v1/convert/pdf/pdfa");
    expect(back.params).toMatchObject({
      toExtension: "pdfx",
      pdfxOptions: { outputFormat: "pdfx" },
    });
  });
});

describe("archive PDF (shares the PDF/A endpoint with convert)", () => {
  const PDFA = "/api/v1/convert/pdf/pdfa";
  const sharedRegistry: Partial<ToolRegistry> = {
    convert: entry({
      name: "Convert",
      automationSettings: NoopSettings,
      operationConfig: asRegistryConfig(convertOperationConfig),
    }),
    archivePdf: entry({
      name: "Prepare for Archive (PDF/A)",
      automationSettings: NoopSettings,
      operationConfig: asRegistryConfig(archivePdfOperationConfig),
    }),
  };

  test("round-trips its own step and keeps its strict setting", () => {
    const step: WorkingToolStep = {
      toolId: "archivePdf" as ToolId,
      operation: PDFA,
      params: { ...archivePdfDefaults, outputFormat: "pdfa-3a" },
      support: "editable",
    };
    const api = serializeToolStep(step, sharedRegistry);
    expect(api).toEqual({
      operation: PDFA,
      parameters: { outputFormat: "pdfa-3a", strict: true },
    });

    const back = deserializeToolStep(api, sharedRegistry);
    expect(back.toolId).toBe("archivePdf");
    expect(back.params).toEqual({ outputFormat: "pdfa-3a", strict: true });
  });

  test("reopens a non-strict PDF/A step saved from convert as non-strict", () => {
    const back = deserializeToolStep(
      {
        operation: PDFA,
        parameters: {
          fromExtension: "pdf",
          toExtension: "pdfa",
          outputFormat: "pdfa-1",
          strict: "false",
        },
      },
      sharedRegistry,
    );
    expect(back.toolId).toBe("archivePdf");
    expect(back.params).toEqual({ outputFormat: "pdfa-1", strict: false });
    expect(serializeToolStep(back, sharedRegistry).parameters).toEqual({
      outputFormat: "pdfa-1",
      strict: false,
    });
  });

  test("reads the backend's shorthand profile names", () => {
    const back = deserializeToolStep(
      { operation: PDFA, parameters: { outputFormat: "pdfa-3" } },
      sharedRegistry,
    );
    expect(back.params).toMatchObject({ outputFormat: "pdfa-3b" });
  });

  test("leaves PDF/X steps with convert", () => {
    const back = deserializeToolStep(
      {
        operation: PDFA,
        parameters: {
          fromExtension: "pdf",
          toExtension: "pdfx",
          outputFormat: "pdfx-3",
        },
      },
      sharedRegistry,
    );
    expect(back.toolId).toBe("convert");
    expect(back.params).toMatchObject({ toExtension: "pdfx" });
  });
});

describe("supporting files", () => {
  const fileRegistry: Partial<ToolRegistry> = {
    overlayPdfs: entry({
      name: "Overlay",
      automationSettings: NoopSettings,
      operationConfig: asRegistryConfig(overlayPdfsOperationConfig),
    }),
    certSign: entry({
      name: "Cert sign",
      automationSettings: NoopSettings,
      operationConfig: asRegistryConfig(certSignOperationConfig),
    }),
  };

  const overlayStep = (
    params: Record<string, unknown>,
    fileParameters?: Record<string, string>,
  ): WorkingToolStep => ({
    toolId: "overlayPdfs" as ToolId,
    operation: "/api/v1/general/overlay-pdfs",
    params: { ...overlayDefaults, ...params },
    support: "editable",
    fileParameters,
  });

  const certStep = (
    params: Record<string, unknown>,
    fileParameters?: Record<string, string>,
  ): WorkingToolStep => ({
    toolId: "certSign" as ToolId,
    operation: "/api/v1/security/cert-sign",
    params: { ...certSignDefaults, signMode: "MANUAL", ...params },
    support: "editable",
    fileParameters,
  });

  test("extractStepFiles groups fresh picks by their backend file field", () => {
    const a = new File(["1"], "a.pdf", { type: "application/pdf" });
    const b = new File(["2"], "b.pdf", { type: "application/pdf" });
    expect(
      extractStepFiles(overlayStep({ overlayFiles: [a, b] }), fileRegistry),
    ).toEqual({ overlayFiles: [a, b] });
  });

  test("extractStepFiles respects a tool's file selection (certSign by certType)", () => {
    const p12 = new File(["k"], "key.p12");
    expect(
      extractStepFiles(
        certStep({ certType: "PKCS12", p12File: p12 }),
        fileRegistry,
      ),
    ).toEqual({ p12File: [p12] });
  });

  test("serialize/deserialize round-trips fileParameters", () => {
    const step = certStep({ certType: "PKCS12" }, { p12File: "asset:abc" });
    const api = serializeToolStep(step, fileRegistry);
    expect(api.fileParameters).toEqual({ p12File: "asset:abc" });
    expect(deserializeToolStep(api, fileRegistry).fileParameters).toEqual({
      p12File: "asset:abc",
    });
  });

  test("stepNeedsConfiguring: a stored binding satisfies the file requirement", () => {
    expect(
      stepNeedsConfiguring(
        certStep({ certType: "PKCS12" }, { p12File: "asset:abc" }),
        fileRegistry,
      ),
    ).toBe(false);
    // Without the binding the keystore is still owed.
    expect(
      stepNeedsConfiguring(certStep({ certType: "PKCS12" }), fileRegistry),
    ).toBe(true);
  });

  test("activeFileFields drops a stored binding the tool no longer emits", () => {
    // Still PKCS12: the p12File binding is what the tool sends.
    expect(
      activeFileFields(
        certStep({ certType: "PKCS12" }, { p12File: "asset:abc" }),
        fileRegistry,
      ),
    ).toEqual(["p12File"]);
    // Switched to PEM: certSign wants privateKeyFile/certFile, so the p12File binding is stale.
    expect(
      activeFileFields(
        certStep({ certType: "PEM" }, { p12File: "asset:abc" }),
        fileRegistry,
      ),
    ).toEqual([]);
  });

  test("activeFileFields is null (not empty) when the tool can't be probed", () => {
    // A buildFormData that throws can't be probed; returning null (vs []) tells callers to keep the
    // step's stored bindings rather than drop them and let the server GC the assets.
    const config = asRegistryConfig<{ signingCert?: File }>({
      toolType: ToolType.singleFile,
      operationType: "certSign",
      endpoint: "/api/v1/security/cert-sign",
      defaultParameters: {},
      buildFormData: () => {
        throw new Error("cannot build");
      },
    });
    const registry: Partial<ToolRegistry> = {
      certSign: entry({ name: "Boom", operationConfig: config }),
    };
    const step: WorkingToolStep = {
      toolId: "certSign" as ToolId,
      operation: "/api/v1/security/cert-sign",
      params: {},
      support: "editable",
      fileParameters: { certFile: "asset:x" },
    };
    expect(activeFileFields(step, registry)).toBeNull();
  });

  test("the overlay sentinel is sized to the binding's asset count", () => {
    // Two ids -> two files, matching two counts, so FixedRepeat validation passes.
    const step = overlayStep(
      { overlayMode: "FixedRepeatOverlay", counts: [1, 2] },
      { overlayFiles: "asset:one,two" },
    );
    expect(activeFileFields(step, fileRegistry)).toEqual(["overlayFiles"]);
    expect(stepNeedsConfiguring(step, fileRegistry)).toBe(false);
  });

  test("a rename override binds a backend field to a differently-named param", () => {
    // The cert-sign endpoint's `certFile` is held by a frontend param named `signingCert`.
    const config = asRegistryConfig<{ signingCert?: File }>({
      toolType: ToolType.singleFile,
      operationType: "certSign",
      endpoint: "/api/v1/security/cert-sign",
      defaultParameters: {},
      validateParams: (p) => p.signingCert !== undefined,
      // Sends the File under the backend field `certFile`, like real tools do via objectToFormData
      // (which sends a param's File or File[] under a named field, iterating arrays).
      buildFormData: (p, file) =>
        objectToFormData({}, { fileInput: file, certFile: p.signingCert }),
      fileParamOverrides: [{ field: "certFile", param: "signingCert" }],
    });
    const registry: Partial<ToolRegistry> = {
      certSign: entry({ name: "Sign", operationConfig: config }),
    };
    const step = (
      fileParameters?: Record<string, string>,
    ): WorkingToolStep => ({
      toolId: "certSign" as ToolId,
      operation: "/api/v1/security/cert-sign",
      params: {},
      support: "editable",
      fileParameters,
    });
    // The stored binding is keyed by the backend field, but satisfies the frontend param on reload.
    expect(stepNeedsConfiguring(step({ certFile: "asset:x" }), registry)).toBe(
      false,
    );
    expect(stepNeedsConfiguring(step(), registry)).toBe(true);
    expect(activeFileFields(step({ certFile: "asset:x" }), registry)).toEqual([
      "certFile",
    ]);
  });
});

describe("tool-id keyed helpers", () => {
  test("defaultToolParams is a fresh copy of the tool's defaults, or empty", () => {
    const params = defaultToolParams("compress", registry);
    expect(params).toEqual(compressDefaults);
    expect(params).not.toBe(compressOperationConfig.defaultParameters);
    expect(defaultToolParams("extractPages", registry)).toEqual({});
  });

  test("toolParamsNeedConfiguring judges params over the tool's defaults", () => {
    expect(toolParamsNeedConfiguring("compress", {}, registry)).toBe(false);
    expect(
      toolParamsNeedConfiguring(
        "compress",
        { compressionMethod: "filesize", fileSizeValue: "" },
        registry,
      ),
    ).toBe(true);
    expect(
      toolParamsNeedConfiguring(
        "compress",
        { compressionMethod: "filesize", fileSizeValue: "2" },
        registry,
      ),
    ).toBe(false);
  });

  test("paramsOverDefaults keeps a default under an undefined field", () => {
    expect(
      paramsOverDefaults("compress", { compressionLevel: undefined }, registry),
    ).toEqual(compressDefaults);
  });

  test("toolParamsNeedConfiguring flags params its validator throws on", () => {
    expect(
      toolParamsNeedConfiguring(
        "compress",
        { compressionMethod: "filesize", fileSizeValue: null },
        registry,
      ),
    ).toBe(true);
  });

  test("toolParamsNeedConfiguring has nothing to judge without a predicate or a tool", () => {
    expect(toolParamsNeedConfiguring("repair", {}, registry)).toBe(false);
    expect(toolParamsNeedConfiguring("merge", {}, registry)).toBe(false);
  });

  test("toolApiStep maps frontend params to the endpoint's backend fields", () => {
    expect(
      toolApiStep("compress", { compressionLevel: 9 }, registry),
    ).toMatchObject({
      operation: "/api/v1/misc/compress-pdf",
      parameters: { optimizeLevel: 9 },
    });
  });

  test("resolveToolDefaults is empty when a tool has no resolver or it fails", async () => {
    const context = {
      appConfig: null,
      language: "en",
      queryClient: new QueryClient(),
    };
    const failing = {
      compress: entry({
        name: "Compress",
        operationConfig: {
          ...asRegistryConfig(compressOperationConfig),
          resolveDefaultParameters: () => Promise.reject(new Error("offline")),
        },
      }),
    };
    await expect(
      resolveToolDefaults("compress", registry, context),
    ).resolves.toEqual({});
    expectConsole.warn(/Could not resolve defaults for compress/);
    await expect(
      resolveToolDefaults("compress", failing, context),
    ).resolves.toEqual({});
  });

  test("toolApiStep is null for a tool with no backend form", () => {
    expect(toolApiStep("changeMetadata", {}, registry)).toBeNull();
    expect(toolApiStep("extractPages", {}, registry)).toBeNull();
  });
});
