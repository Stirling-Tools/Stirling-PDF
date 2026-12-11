import { useTranslation } from "react-i18next";
import type { MutableRefObject } from "react";
import {
  useAllFiles,
  useFileActions,
  useFileSelection,
} from "@editor/contexts/FileContext";
import {
  useNavigationActions,
  useNavigationState,
} from "@editor/contexts/NavigationContext";
import { useToolWorkflow } from "@editor/contexts/ToolWorkflowContext";
import { useLabelName } from "@editor/data/labelDisplay";
import { fileStorage } from "@editor/services/fileStorage";
import { getSidebarCategories } from "@editor/services/fileSidebarCategories";
import { isValidToolId } from "@editor/types/toolId";
import type { StirlingFileStub } from "@editor/types/fileContext";
import {
  aiPresence,
  findVisible,
  waitForVisible,
} from "@editor/components/chat/uiActions/aiPresence";
import { AiPresenceLayer } from "@editor/components/chat/uiActions/AiPresenceLayer";
import type {
  UiAction,
  UiActionReport,
  WorkbenchDescription,
} from "@editor/components/chat/uiActions/uiActionTypes";

type StepListener = (label: string) => void;

/** How the chat reaches app state it does not own, without re-rendering on every change. */
export interface UiActionBridge {
  describeWorkbench: () => Promise<WorkbenchDescription>;
  /**
   * Runs the actions in order, stopping at the first that fails. `onStep` hears each step as
   * it starts, in words for the user, so the chat can say what is happening.
   */
  run: (actions: UiAction[], onStep: StepListener) => Promise<UiActionReport[]>;
  runStep: (action: UiAction, onStep: StepListener) => Promise<string>;
}

const KNOWN_ACTIONS = new Set<string>(["open_tool", "load_files"]);
/** Files the cursor visits in the sidebar before loading; more would drag on. */
const FILES_TO_VISIT = 3;

function isoDate(epochMs: number | undefined): string | undefined {
  return epochMs ? new Date(epochMs).toISOString().slice(0, 10) : undefined;
}

class ActionFailed extends Error {}

/**
 * Lives inside the chat provider and keeps `bridge` pointing at fresh app state each render,
 * so the chat can describe the screen and library and run the AI's actions through the same
 * contexts a click would use. Also draws the assistant's presence layer.
 */
export function UiActionHost({
  bridge,
}: {
  bridge: MutableRefObject<UiActionBridge | null>;
}) {
  const { t } = useTranslation();
  const labelName = useLabelName();
  const { fileStubs, fileIds } = useAllFiles();
  const { actions: fileActions } = useFileActions();
  const { selectedFileIds } = useFileSelection();
  const { workbench, selectedTool } = useNavigationState();
  const { actions: navigation } = useNavigationActions();
  const { handleToolSelect, toolRegistry } = useToolWorkflow();

  const openTool = async (
    toolId: string,
    onStep: StepListener,
  ): Promise<string> => {
    const entry = isValidToolId(toolId) ? toolRegistry[toolId] : undefined;
    if (!entry || !isValidToolId(toolId)) {
      throw new ActionFailed(
        t("chat.uiActions.noTool", "That tool isn't available here"),
      );
    }
    const opening = t("chat.uiActions.opening", "Opening {{name}}", {
      name: entry.name,
    });
    onStep(opening);
    await aiPresence.reach(
      findVisible(`[data-tour="tool-button-${toolId}"]`),
      opening,
    );
    handleToolSelect(toolId);
    await aiPresence.reach(
      await waitForVisible('[data-tour="tool-panel"] .sui-panelhdr__label'),
      t("chat.uiActions.overToYou", "Over to you"),
    );
    return t("chat.uiActions.opened", "Opened {{name}}", { name: entry.name });
  };

  const loadFiles = async (
    ids: string[],
    onStep: StepListener,
  ): Promise<string> => {
    const wanted = new Set(ids);
    const stubs = (await fileStorage.getLeafStirlingFileStubs()).filter(
      (stub) => wanted.has(stub.id),
    );
    if (stubs.length === 0) {
      throw new ActionFailed(
        t(
          "chat.uiActions.missingFile",
          "Those files are no longer in your library",
        ),
      );
    }
    const toAdd = stubs.filter((stub) => !fileIds.includes(stub.id));
    for (const [index, stub] of toAdd.slice(0, FILES_TO_VISIT).entries()) {
      const gathering = t(
        "chat.uiActions.gathering",
        "Gathering {{name}} ({{index}} of {{count}})",
        { name: stub.name, index: index + 1, count: toAdd.length },
      );
      onStep(gathering);
      await aiPresence.reach(
        findVisible(`[data-library-file-id="${stub.id}"]`),
        gathering,
        { quick: true },
      );
    }
    if (toAdd.length > 0) {
      onStep(
        t(
          "chat.uiActions.loading",
          "Loading {{count}} file(s) into the workbench",
          { count: toAdd.length },
        ),
      );
      if (fileIds.length > 0 && workbench === "viewer") {
        navigation.setWorkbench("fileEditor");
      }
      await fileActions.addStirlingFileStubs(toAdd, { selectFiles: true });
      navigation.setWorkbench(
        fileIds.length + toAdd.length > 1 ? "fileEditor" : "viewer",
      );
    }
    const loaded = t("chat.uiActions.loaded", "Loaded {{count}} file(s)", {
      count: stubs.length,
    });
    await aiPresence.reach(
      await waitForVisible('[data-tour="workbench"]'),
      loaded,
    );
    return loaded;
  };

  const runOne = async (
    action: UiAction,
    onStep: StepListener,
  ): Promise<string> => {
    switch (action.type) {
      case "open_tool":
        return openTool(action.tool, onStep);
      case "load_files":
        return loadFiles(action.fileIds, onStep);
    }
  };

  // The same visible categories, under the same names, that group the library sidebar.
  const categoriesOf = (stub: StirlingFileStub): string[] => {
    const labelIds = new Set(stub.classificationLabels ?? []);
    return getSidebarCategories()
      .filter(
        (category) =>
          !category.hidden && category.labelKeys.some((id) => labelIds.has(id)),
      )
      .map((category) =>
        t(`classification.families.${category.id}`, category.name),
      );
  };

  const describeLibraryFile = (stub: StirlingFileStub) => ({
    id: stub.id,
    name: stub.name,
    labels: (stub.classificationLabels ?? []).map(labelName),
    categories: categoriesOf(stub),
    added: isoDate(stub.createdAt ?? stub.lastModified),
    inWorkbench: fileIds.includes(stub.id),
  });

  bridge.current = {
    describeWorkbench: async () => ({
      view: workbench,
      tool: selectedTool,
      files: fileStubs.map((stub) => ({
        id: stub.id,
        name: stub.name,
        selected: selectedFileIds.includes(stub.id),
      })),
      library: (await fileStorage.getLeafStirlingFileStubs()).map(
        describeLibraryFile,
      ),
      tools: Object.entries(toolRegistry).flatMap(([id, entry]) =>
        entry ? [{ id, name: entry.name }] : [],
      ),
    }),
    runStep: runOne,
    run: async (actions, onStep) => {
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
          reports.push({ label: await step(action, onStep), status: "done" });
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
      // The cursor fades on its own; the chat need not wait for it.
      void aiPresence.rest();
      return reports;
    },
  };

  return <AiPresenceLayer />;
}
