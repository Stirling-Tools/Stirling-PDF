"""Turns a request to act in the app ("open compress", "show me page 3") into UI actions.

Two model calls: a fast planner picks the actions, then each opened backend tool gets its
settings from the operation's own parameter model, the same way the edit agent fills a step.
Python checks every id the planner names against the workbench before anything is returned.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Annotated, Literal

from pydantic import Field, JsonValue, SecretStr
from pydantic_ai import Agent, ModelRetry
from pydantic_ai.output import NativeOutput
from pydantic_ai.tools import RunContext

from stirling.contracts import (
    GoToPageAction,
    HandOverTool,
    OpenHandOverToolAction,
    OpenToolAction,
    OpenViewAction,
    OrchestratorRequest,
    SelectFilesAction,
    UiAction,
    UiActionsResponse,
    UiActionType,
    WorkbenchState,
    WorkbenchView,
    format_conversation_history,
)
from stirling.models import OPERATIONS, ApiModel, ParamToolModel, ToolEndpoint
from stirling.services import AppRuntime, language_directive

logger = logging.getLogger(__name__)


class _PlannedOpenTool(ApiModel):
    type: Literal[UiActionType.OPEN_TOOL] = UiActionType.OPEN_TOOL
    operation: ToolEndpoint
    file_ids: list[str] = Field(default_factory=list)


_PlannedAction = Annotated[
    OpenViewAction | _PlannedOpenTool | OpenHandOverToolAction | SelectFilesAction | GoToPageAction,
    Field(discriminator="type"),
]


class _NavigationPlan(ApiModel):
    message: str = Field(description="One or two sentences telling the user what you are doing on screen.")
    actions: list[_PlannedAction] = Field(min_length=1)


_PLANNER_PROMPT = (
    "You drive the Stirling PDF app for the user. Turn the request into a short list of UI actions "
    "that the app runs in order. You never change documents yourself: you open the right screen or "
    "tool, on the right file, and the user presses Run.\n"
    "Actions:\n"
    "- open_view: switch the main view. viewer = read a PDF, pageEditor = see and rearrange pages, "
    "fileEditor = all open files as cards, myFiles = the stored file library.\n"
    "- open_tool: open a server tool by its operation, on the given files. Every setting in its "
    "panel (levels, sizes, on/off checkboxes) is then filled in from the request and your message, "
    "so only pick the operation. To change the settings of the tool already open, open_tool it again.\n"
    "- open_hand_over_tool: open a tool the user has to finish by hand (signing, drawing, typing "
    "into the page, comparing).\n"
    "- select_files: select files in the workbench.\n"
    "- go_to_page: show a page of a file in the viewer.\n"
    "Rules:\n"
    "- Use only file ids from the workbench list. 'This file' means the selected files, or the file "
    "in the viewer when none are selected.\n"
    "- Prefer one well-chosen action over several. Open a tool rather than describing where it is.\n"
    "- You cannot press Run or process a document. When asked to run, apply or process something, "
    "set it up and say plainly that the user presses Run. Never say you are running it.\n"
    "- The message says what you opened, what you aimed the settings at (e.g. 'maximum compression, "
    "every option on'), and what the user should check or do next. Do not name individual settings: "
    "the app lists the ones it actually set."
)

_PARAMETERS_PROMPT = (
    "Fill in the settings for the tool the user is about to run. They see each setting as a control "
    "in the tool's panel: a true/false field is a checkbox. Set what the request asks for or clearly "
    "implies, and everything the assistant told the user it would set. 'Tick all the boxes' or "
    "'turn everything on' sets every true/false field to true. 'Maximum' or 'strongest' sets each "
    "setting to its strongest value and turns on every option that strengthens the effect. Leave "
    "everything else at its default. Never invent passwords."
)


class AppNavigatorAgent:
    def __init__(self, runtime: AppRuntime) -> None:
        self.runtime = runtime
        self.planner = Agent(
            model=runtime.fast_model,
            output_type=NativeOutput(_NavigationPlan),
            deps_type=OrchestratorRequest,
            system_prompt=_PLANNER_PROMPT,
            model_settings=runtime.fast_model_settings,
            retries=2,
        )
        self.planner.output_validator(_check_plan)
        self.parameters = Agent(
            model=runtime.smart_model,
            system_prompt=_PARAMETERS_PROMPT,
            model_settings=runtime.smart_model_settings,
        )

    async def orchestrate(self, request: OrchestratorRequest) -> UiActionsResponse:
        plan = (await self.planner.run(self._build_plan_prompt(request), deps=request)).output
        logger.info("[app-navigator] planned %s", [action.type.value for action in plan.actions])
        logger.debug("[app-navigator] plan %s", plan.model_dump_json(by_alias=True))
        actions = await asyncio.gather(*(self._finish(action, request, plan.message) for action in plan.actions))
        return UiActionsResponse(message=plan.message, actions=list(actions))

    async def _finish(self, action: _PlannedAction, request: OrchestratorRequest, message: str) -> UiAction:
        if not isinstance(action, _PlannedOpenTool):
            return action
        parameters = await self._choose_parameters(action.operation, request, promised=message)
        return OpenToolAction(
            operation=action.operation,
            file_ids=action.file_ids,
            parameters=_chosen_settings(parameters),
        )

    async def _choose_parameters(
        self, operation: ToolEndpoint, request: OrchestratorRequest, promised: str
    ) -> ParamToolModel:
        # The planner's message is what the user reads, so the settings must deliver what it names.
        result = await self.parameters.run(
            f"Tool: {operation.name}\n"
            f"Conversation history:\n{format_conversation_history(request.conversation_history)}\n"
            f"User message: {request.user_message}\n"
            f"The assistant told the user: {promised}\n"
            f"Checkboxes in this tool: {', '.join(_checkbox_fields(operation)) or 'none'}",
            output_type=NativeOutput(OPERATIONS[operation]),
        )
        return result.output

    def _build_plan_prompt(self, request: OrchestratorRequest) -> str:
        return (
            f"Conversation history:\n{format_conversation_history(request.conversation_history)}\n"
            f"User message: {request.user_message}\n\n"
            f"On screen:\n{describe_workbench(request.workbench)}\n\n"
            f"Views: {', '.join(view.value for view in WorkbenchView)}\n"
            f"Hand-over tools: {', '.join(tool.value for tool in HandOverTool)}\n"
            f"Server tools (operation: what it does):\n{_describe_operations(_available_operations(request))}\n"
            f"\n{language_directive()}"
        )


def describe_workbench(workbench: WorkbenchState | None) -> str:
    """The screen as a few prompt lines; shared with the router so both read it the same way."""
    if workbench is None or (not workbench.files and workbench.view is None):
        return "- nothing is known about the screen"
    lines = [f"- view: {workbench.view or 'unknown'}", f"- open tool: {workbench.tool or 'none'}"]
    if workbench.viewer_file_id:
        lines.append(f"- viewer shows file {workbench.viewer_file_id}, page {workbench.viewer_page or 1}")
    if not workbench.files:
        lines.append("- no files are open")
    for file in workbench.files:
        pages = f", {file.page_count} pages" if file.page_count else ""
        selected = ", selected" if file.selected else ""
        lines.append(f"- file id={file.id} name={file.name!r}{pages}{selected}")
    return "\n".join(lines)


def _available_operations(request: OrchestratorRequest) -> list[ToolEndpoint]:
    return list(request.enabled_endpoints) or list(OPERATIONS)


def _describe_operations(operations: list[ToolEndpoint]) -> str:
    lines: list[str] = []
    for operation in operations:
        description = (OPERATIONS[operation].model_json_schema().get("description") or "").strip()
        first_sentence = description.split(". ")[0]
        lines.append(f"- {operation.value}: {first_sentence}" if first_sentence else f"- {operation.value}")
    return "\n".join(lines)


def _checkbox_fields(operation: ToolEndpoint) -> list[str]:
    model = OPERATIONS[operation]
    return [
        field.alias or name for name, field in model.model_fields.items() if field.annotation in (bool, bool | None)
    ]


def _chosen_settings(parameters: ParamToolModel) -> dict[str, JsonValue]:
    secret_fields = {name for name, value in parameters if isinstance(value, SecretStr)}
    return parameters.model_dump(mode="json", by_alias=True, exclude_unset=True, exclude=secret_fields)


def _check_plan(ctx: RunContext[OrchestratorRequest], plan: _NavigationPlan) -> _NavigationPlan:
    problems = plan_problems(ctx.deps, plan.actions)
    if problems:
        raise ModelRetry("Fix these and answer again: " + "; ".join(problems))
    return plan


def plan_problems(request: OrchestratorRequest, actions: list[_PlannedAction]) -> list[str]:
    """Every file, page or tool an action names that the user does not have, as model feedback."""
    files = {file.id: file for file in (request.workbench.files if request.workbench else [])}
    available = set(_available_operations(request))
    problems: list[str] = []
    for index, action in enumerate(actions, start=1):
        named_files: list[str] = []
        match action:
            case _PlannedOpenTool():
                named_files = action.file_ids
                if action.operation not in available:
                    problems.append(f"action {index}: {action.operation.value} is not available")
            case OpenHandOverToolAction() | SelectFilesAction():
                named_files = action.file_ids
            case GoToPageAction():
                named_files = [action.file_id]
                page_count = files[action.file_id].page_count if action.file_id in files else None
                if page_count is not None and action.page > page_count:
                    problems.append(f"action {index}: page {action.page} is past the end ({page_count} pages)")
            case OpenViewAction():
                pass
        problems.extend(
            f"action {index}: no open file has id {file_id}" for file_id in named_files if file_id not in files
        )
    return problems
