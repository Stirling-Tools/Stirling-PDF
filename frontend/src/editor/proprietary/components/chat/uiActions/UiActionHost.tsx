import { useTranslation } from "react-i18next";
import type { MutableRefObject } from "react";
import { useAllFiles, useFileSelection } from "@editor/contexts/FileContext";
import {
  useNavigationActions,
  useNavigationState,
} from "@editor/contexts/NavigationContext";
import { useToolWorkflow } from "@editor/contexts/ToolWorkflowContext";
import { useViewer } from "@editor/contexts/ViewerContext";
import { isValidToolId, type ToolId } from "@editor/types/toolId";
import type { FileId } from "@editor/types/file";
import { offerToolSettings } from "@editor/hooks/tools/shared/toolParameterPresets";
import {
  aiPresence,
  findVisible,
} from "@editor/components/chat/uiActions/aiPresence";
import { AiPresenceLayer } from "@editor/components/chat/uiActions/AiPresenceLayer";
import { toolSettingsFromApi } from "@editor/components/chat/uiActions/toolSettingsFromApi";
import type {
  UiAction,
  UiActionReport,
  WorkbenchDescription,
} from "@editor/components/chat/uiActions/uiActionTypes";

/** How the chat reaches app state it does not own, without re-rendering on every change. */
export interface UiActionBridge {
  describeWorkbench: () => WorkbenchDescription;
  /** Runs the actions in order, stopping at the first that fails. */
  run: (actions: UiAction[]) => Promise<UiActionReport[]>;
  runStep: (action: UiAction) => Promise<string>;
}

const KNOWN_ACTIONS = new Set<string>([
  "open_view",
  "open_tool",
  "open_hand_over_tool",
  "select_files",
  "go_to_page",
]);

const VIEW_SWITCH_SETTLE_MS = 350;
const SETTINGS_CLAIM_MS = 1500;

function settle(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function endpointName(operation: string): string {
  return operation.split("/").filter(Boolean).at(-1) ?? operation;
}

class ActionFailed extends Error {}

/**
 * Lives inside the chat provider and keeps `bridge` pointing at fresh app state each render,
 * so the chat can describe the screen and run the AI's actions through the same contexts a
 * click would use. Also draws the assistant's presence layer.
 */
export function UiActionHost({
  bridge,
  thinking,
}: {
  bridge: MutableRefObject<UiActionBridge | null>;
  thinking: boolean;
}) {
  const { t } = useTranslation();
  const { fileStubs, fileIds } = useAllFiles();
  const { selectedFileIds, setSelectedFiles } = useFileSelection();
  const { workbench, selectedTool } = useNavigationState();
  const { actions: navigation } = useNavigationActions();
  const { handleToolSelect, toolRegistry } = useToolWorkflow();
  const viewer = useViewer();

  const toolName = (toolId: ToolId) => toolRegistry[toolId]?.name ?? toolId;

  const toolForOperation = (operation: string): ToolId | null => {
    const endpoint = endpointName(operation);
    const match = Object.entries(toolRegistry).find(([, entry]) =>
      entry?.endpoints?.includes(endpoint),
    );
    return match && isValidToolId(match[0]) ? match[0] : null;
  };

  const requireFiles = (ids: string[]): FileId[] => {
    const missing = ids.filter((id) => !fileIds.includes(id as FileId));
    if (missing.length > 0) {
      throw new ActionFailed(
        t("chat.uiActions.missingFile", "That file is no longer open"),
      );
    }
    return ids as FileId[];
  };

  const selectIfGiven = async (ids: string[]) => {
    if (ids.length === 0) return;
    const files = requireFiles(ids);
    await aiPresence.reach(
      findVisible(`[data-file-id="${files[0]}"]`),
      t("chat.uiActions.selecting", "Selecting files"),
    );
    setSelectedFiles(files);
    // In the viewer, tools act on the file on show rather than on the selection.
    if (workbench === "viewer" && viewer.activeFileId !== files[0]) {
      viewer.setActiveFileId(files[0]);
      await settle(VIEW_SWITCH_SETTLE_MS);
    }
  };

  const openTool = async (
    toolId: ToolId,
    fileIdsForTool: string[],
    settings: Record<string, unknown>,
    settingsKey: string | null,
  ): Promise<{ name: string; filled: number }> => {
    const handOver = settingsKey === null;
    await selectIfGiven(fileIdsForTool);
    const name = toolName(toolId);
    await aiPresence.reach(
      findVisible(
        `[data-tour="tool-button-${toolId}"]`,
        '[data-tour="tool-panel"]',
      ),
      t("chat.uiActions.opening", "Opening {{name}}", { name }),
    );
    const accepted =
      settingsKey && Object.keys(settings).length > 0
        ? offerToolSettings(settingsKey, settings)
        : Promise.resolve([]);
    handleToolSelect(toolId);
    // A tool that never opens (or keys its settings differently) never claims the offer.
    const filled = await Promise.race([
      accepted,
      settle(SETTINGS_CLAIM_MS).then(() => [] as string[]),
    ]);
    await settle(VIEW_SWITCH_SETTLE_MS);
    const panel = findVisible('[data-tour="tool-panel"]');
    if (filled.length > 0) {
      await aiPresence.reach(
        panel,
        t("chat.uiActions.filling", "Filling in the settings"),
      );
      aiPresence.shine(panel);
    }
    await aiPresence.reach(
      handOver ? panel : findVisible('[data-tour="run-button"]'),
      handOver
        ? t("chat.uiActions.overToYou", "Over to you")
        : t("chat.uiActions.yourTurn", "Your turn: check and press Run"),
    );
    return { name, filled: filled.length };
  };

  const runOne = async (action: UiAction): Promise<string> => {
    switch (action.type) {
      case "open_view": {
        const label = t(`chat.uiActions.views.${action.view}`, action.view);
        await aiPresence.reach(
          findVisible('[data-tour="view-switcher"]'),
          t("chat.uiActions.switching", "Switching to {{label}}", { label }),
        );
        navigation.setWorkbench(action.view);
        await settle(VIEW_SWITCH_SETTLE_MS);
        return t("chat.uiActions.openedView", "Opened {{label}}", { label });
      }
      case "select_files": {
        await selectIfGiven(action.fileIds);
        return t("chat.uiActions.selected", "Selected {{count}} file(s)", {
          count: action.fileIds.length,
        });
      }
      case "open_tool": {
        const toolId = toolForOperation(action.operation);
        if (!toolId) {
          throw new ActionFailed(
            t("chat.uiActions.noTool", "No tool here runs that operation"),
          );
        }
        // Same-named settings go straight across; a mapper covers the ones a tool names differently.
        const settings = {
          ...action.parameters,
          ...toolSettingsFromApi(toolId, action.parameters),
        };
        const { name, filled } = await openTool(
          toolId,
          action.fileIds,
          settings,
          endpointName(action.operation),
        );
        return filled > 0
          ? t(
              "chat.uiActions.openedFilled",
              "Opened {{name}} with {{count}} settings filled in",
              { name, count: filled },
            )
          : t("chat.uiActions.opened", "Opened {{name}}", { name });
      }
      case "open_hand_over_tool": {
        if (!isValidToolId(action.tool)) {
          throw new ActionFailed(
            t("chat.uiActions.noTool", "No tool here runs that operation"),
          );
        }
        const { name } = await openTool(action.tool, action.fileIds, {}, null);
        return t("chat.uiActions.opened", "Opened {{name}}", { name });
      }
      case "go_to_page": {
        const [file] = requireFiles([action.fileId]);
        if (workbench !== "viewer") {
          navigation.setWorkbench("viewer");
          await settle(VIEW_SWITCH_SETTLE_MS);
        }
        await aiPresence.reach(
          findVisible('[data-tour="workbench"]'),
          t("chat.uiActions.turning", "Turning to page {{page}}", {
            page: action.page,
          }),
        );
        if (viewer.activeFileId !== file) {
          viewer.setActiveFileId(file);
          await settle(VIEW_SWITCH_SETTLE_MS);
        }
        viewer.scrollActions.scrollToPage(action.page, "smooth");
        return t("chat.uiActions.showedPage", "Showed page {{page}}", {
          page: action.page,
        });
      }
    }
  };

  bridge.current = {
    describeWorkbench: () => ({
      view: workbench,
      tool: selectedTool,
      files: fileStubs.map((stub) => ({
        id: stub.id,
        name: stub.name,
        selected: selectedFileIds.includes(stub.id),
        pageCount: stub.processedFile?.totalPages,
      })),
      viewerFileId: workbench === "viewer" ? viewer.activeFileId : null,
      viewerPage:
        workbench === "viewer" ? viewer.getScrollState().currentPage : null,
    }),
    runStep: runOne,
    run: async (actions) => {
      const reports: UiActionReport[] = [];
      aiPresence.appear(findVisible("[data-ai-origin]"));
      let stopped = false;
      for (const action of actions) {
        if (stopped || !KNOWN_ACTIONS.has(action.type)) {
          reports.push({ label: action.type, status: "skipped" });
          continue;
        }
        try {
          // Each step reads the bridge again: the previous step changed the state it closes over.
          const step = bridge.current?.runStep ?? runOne;
          reports.push({ label: await step(action), status: "done" });
        } catch (error) {
          stopped = true;
          reports.push({
            label:
              error instanceof ActionFailed
                ? error.message
                : t("chat.uiActions.failed", "Couldn't finish that step"),
            status: "failed",
          });
        }
      }
      await aiPresence.rest();
      return reports;
    },
  };

  return <AiPresenceLayer thinking={thinking} />;
}
