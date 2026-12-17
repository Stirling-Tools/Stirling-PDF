import { lazy, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "@editor/ui/Icon";
import {
  type ProprietaryToolRegistry,
  SubcategoryId,
  ToolCategoryId,
} from "@editor/data/toolsTaxonomy";
import { asRegistryConfig } from "@editor/hooks/tools/shared/toolOperationTypes";
import { getSynonyms } from "@editor/utils/toolSynonyms";
import { classifyRustOperationConfig } from "@editor/hooks/tools/classifyRust/useClassifyRustOperation";

/** The proprietary build's tools, merged into the core registry. */
export function useProprietaryToolRegistry(): ProprietaryToolRegistry {
  const { t } = useTranslation();

  return useMemo(() => {
    const tools: Partial<ProprietaryToolRegistry> = {
      classifyRust: {
        icon: <Icon name="tag" size="1.5rem" />,
        name: t("home.classifyRust.title", "Classify (Rust)"),
        component: lazy(() => import("@editor/tools/ClassifyRust")),
        description: t(
          "home.classifyRust.desc",
          "Label what kind of document each PDF is with the rule-based Rust classifier, compared in your browser and on the server with the current TypeScript heuristic",
        ),
        categoryId: ToolCategoryId.ADVANCED_TOOLS,
        subcategoryId: SubcategoryId.AUTOMATION,
        maxFiles: -1,
        endpoints: ["classify-rust"],
        operationConfig: asRegistryConfig(classifyRustOperationConfig),
        automationSettings: null,
        synonyms: getSynonyms(t, "classifyRust"),
      },
    };
    // "ai-workflow" is a proprietary id with no registry entry.
    return tools as ProprietaryToolRegistry;
  }, [t]);
}
