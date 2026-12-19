import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Menu } from "@mantine/core";
import { Button } from "@editor/ui/Button";
import { Icon } from "@editor/ui/Icon";
import { RichMenuItem } from "@editor/components/createPdf/CreatePdfMenuItems";
import AutomationEntry from "@editor/components/tools/automate/AutomationEntry";
import AutomatePanelHeader from "@editor/components/tools/automate/AutomatePanelHeader";
import AutomationImportModal from "@editor/components/tools/automate/AutomationImportModal";
import { Banner } from "@editor/ui/Banner";
import type { AutomationAction } from "@editor/components/tools/automate/AutomationActionsMenu";
import { useSuggestedAutomations } from "@editor/hooks/tools/automate/useSuggestedAutomations";
import { useServerAutomations } from "@editor/hooks/tools/automate/useServerAutomations";
import { useActivityAutomations } from "@editor/hooks/tools/automate/useActivityAutomations";
import { useActivityChainText } from "@editor/hooks/useToolWorkflowSuggestions";
import {
  AutomationConfig,
  SuggestedAutomation,
} from "@editor/types/automation";
import { iconMap } from "@editor/components/tools/automate/iconMap";
import { iconKeyForSuggestedAutomation } from "@editor/components/tools/automate/suggestedAutomationIcon";
import { ToolRegistry } from "@editor/data/toolsTaxonomy";
import { ActivityChain } from "@editor/utils/activityChains";
import type { ImportableAutomation } from "@editor/hooks/tools/automate/useSavedAutomations";
import classes from "@editor/components/tools/automate/Automate.module.css";

interface AutomationSelectionProps {
  savedAutomations: AutomationConfig[];
  onCreateNew: () => void;
  onOpenSaved: (automation: AutomationConfig) => void;
  onOpenSuggested: (automation: AutomationConfig) => void;
  /** Row-menu actions for a saved automation. */
  savedActions: (automation: AutomationConfig) => AutomationAction[];
  /** Row-menu actions for a suggestion. */
  suggestedActions: (automation: AutomationConfig) => AutomationAction[];
  onCreateFromActivity: (automation: AutomationConfig) => void;
  onImportAutomation: (
    automation: ImportableAutomation,
  ) => Promise<AutomationConfig>;
  onImportError?: (message: string) => void;
  onImportSuccess?: (message: string) => void;
  toolRegistry: Partial<ToolRegistry>;
}

/** Suggested automations carry an icon name; the run and save paths store an iconMap key. */
function suggestedAsConfig(automation: SuggestedAutomation): AutomationConfig {
  return { ...automation, icon: iconKeyForSuggestedAutomation(automation.id) };
}

export default function AutomationSelection({
  savedAutomations,
  onCreateNew,
  onOpenSaved,
  onOpenSuggested,
  savedActions,
  suggestedActions,
  onCreateFromActivity,
  onImportAutomation,
  onImportError,
  onImportSuccess,
  toolRegistry,
}: AutomationSelectionProps) {
  const { t } = useTranslation();
  const builtInAutomations = useSuggestedAutomations();
  const { automations: serverAutomations, loadFailed: serverLoadFailed } =
    useServerAutomations(toolRegistry);
  const serverAutomationIds = new Set(serverAutomations.map((a) => a.id));
  const suggestedAutomations = useMemo(
    () => [...serverAutomations, ...builtInAutomations],
    [serverAutomations, builtInAutomations],
  );
  const addedByAdmin = t(
    "automate.selection.suggested.addedByAdmin",
    "Added by your administrator",
  );
  const describeSuggested = (automation: SuggestedAutomation) =>
    serverAutomationIds.has(automation.id)
      ? [automation.description, addedByAdmin].filter(Boolean).join(" · ")
      : automation.description;
  const existingOperationLists = useMemo(
    () =>
      [...savedAutomations, ...suggestedAutomations].map((automation) =>
        automation.operations.map((op) =>
          typeof op === "string" ? op : op.operation,
        ),
      ),
    [savedAutomations, suggestedAutomations],
  );
  const activityChains = useActivityAutomations(
    toolRegistry,
    existingOperationLists,
  );

  const {
    name: activityChainName,
    ranBy,
    draftName,
  } = useActivityChainText(toolRegistry);

  const activityChainConfig = (chain: ActivityChain): AutomationConfig => {
    const now = new Date().toISOString();
    return {
      id: `activity-${chain.operations.join("-")}`,
      name: draftName(chain),
      icon: "SettingsIcon",
      operations: chain.operations.map((operation) => ({
        operation,
        parameters: {},
      })),
      createdAt: now,
      updatedAt: now,
    };
  };

  const [importModalOpen, setImportModalOpen] = useState(false);
  const newLabel = t("automate.library.newAutomation", "New automation");

  const handleImportSubmit = async (
    automation: ImportableAutomation,
    meta: { format: "automate" | "folderScanning"; unresolved: string[] },
  ) => {
    try {
      await onImportAutomation(automation);
      setImportModalOpen(false);
      if (meta.unresolved.length > 0) {
        onImportSuccess?.(
          t(
            "automate.importPartialSuccess",
            "Imported with {{count}} unmapped operation(s): {{ops}}",
            {
              count: meta.unresolved.length,
              ops: meta.unresolved.join(", "),
            },
          ),
        );
      } else {
        onImportSuccess?.(
          t("automate.importSuccess", "Imported automation: {{name}}", {
            name: automation.name,
          }),
        );
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to import automation";
      console.error("Failed to import automation:", err);
      onImportError?.(message);
    }
  };

  return (
    <>
      <AutomatePanelHeader
        title={t("automate.library.title", "Automations")}
        fixedTitle
        actions={
          <Menu position="bottom-end" withinPortal shadow="md" width={300}>
            <Menu.Target>
              <Button
                size="sm"
                px="sm"
                leftSection={<Icon name="plus" size={14} />}
              >
                {t("automate.library.new", "New")}
              </Button>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Label>{newLabel}</Menu.Label>
              <RichMenuItem
                icon={<Icon name="file-plus" size={16} />}
                label={t("automate.library.fromScratch", "Create from scratch")}
                description={t(
                  "automate.library.fromScratchDescription",
                  "Pick the tools and the order they run in",
                )}
                onClick={onCreateNew}
              />
              <RichMenuItem
                icon={<Icon name="file-up" size={16} />}
                label={t(
                  "automate.library.importAutomation",
                  "Import automation",
                )}
                description={t(
                  "automate.library.importDescription",
                  "Load one exported as JSON",
                )}
                onClick={() => setImportModalOpen(true)}
              />
            </Menu.Dropdown>
          </Menu>
        }
      />

      {savedAutomations.length > 0 && (
        <section className={classes.section}>
          <h3 className={classes.sectionLabel}>
            {t("automate.selection.saved.title", "Saved")}
          </h3>
          {savedAutomations.map((automation) => (
            <AutomationEntry
              key={automation.id}
              title={automation.name}
              badgeIcon={
                (automation.icon && iconMap[automation.icon]) ||
                iconMap.SettingsIcon
              }
              onClick={() => onOpenSaved(automation)}
              actions={savedActions(automation)}
              description={automation.description}
              operations={automation.operations.map((op) =>
                typeof op === "string" ? op : op.operation,
              )}
              toolRegistry={toolRegistry}
            />
          ))}
        </section>
      )}

      {activityChains.length > 0 && (
        <section className={classes.section}>
          <h3 className={classes.sectionLabel}>
            {t("automate.selection.activity.title", "Frequent workflows")}
          </h3>
          {activityChains.map((chain) => (
            <AutomationEntry
              key={chain.operations.join("-")}
              title={activityChainName(chain)}
              badgeIcon="activity"
              onClick={() => onCreateFromActivity(activityChainConfig(chain))}
              description={`${ranBy(chain)} ${t(
                "automate.selection.activity.description",
                "Save it as an automation and run it with one click.",
              )}`}
              operations={chain.operations}
              toolRegistry={toolRegistry}
            />
          ))}
        </section>
      )}

      <section className={classes.section}>
        <h3 className={classes.sectionLabel}>
          {t("automate.selection.suggested.title", "Suggested")}
        </h3>
        {serverLoadFailed && (
          <Banner
            tone="warning"
            description={t(
              "automate.selection.suggested.serverLoadFailed",
              "Couldn't load your server's automations.",
            )}
          />
        )}
        {suggestedAutomations.map((automation) => {
          const config = suggestedAsConfig(automation);
          return (
            <AutomationEntry
              key={automation.id}
              title={automation.name}
              badgeIcon={automation.icon}
              onClick={() => onOpenSuggested(config)}
              actions={suggestedActions(config)}
              description={describeSuggested(automation)}
              operations={automation.operations.map((op) => op.operation)}
              toolRegistry={toolRegistry}
            />
          );
        })}
      </section>

      <AutomationImportModal
        opened={importModalOpen}
        toolRegistry={toolRegistry}
        onCancel={() => setImportModalOpen(false)}
        onImport={handleImportSubmit}
      />
    </>
  );
}
