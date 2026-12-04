"""Turns a request to act in the app ("open the sign tool", "load all my invoices") into UI actions.

The model chooses which tool to open, or what kind of library files to load. Python resolves
those criteria to the exact files, so "all my invoices" is every invoice, never the model's guess
at a list, and checks every tool id against the tools the frontend offered.
"""

from __future__ import annotations

import logging
from collections import Counter
from typing import Annotated, Literal

from pydantic import Field
from pydantic_ai import Agent, ModelRetry
from pydantic_ai.output import NativeOutput
from pydantic_ai.tools import RunContext

from stirling.contracts import (
    LibraryFile,
    LoadFilesAction,
    OpenToolAction,
    OrchestratorRequest,
    UiAction,
    UiActionsResponse,
    UiActionType,
    WorkbenchState,
    format_conversation_history,
)
from stirling.models import ApiModel
from stirling.services import AppRuntime, language_directive

logger = logging.getLogger(__name__)

_MAX_LIBRARY_LINES = 300


class FileCriteria(ApiModel):
    """Which library files to load. A file must meet every criterion that is set."""

    type: Literal[UiActionType.LOAD_FILES] = UiActionType.LOAD_FILES
    labels: list[str] = Field(
        default_factory=list,
        description="Classification labels exactly as listed; a file with any of them matches.",
    )
    categories: list[str] = Field(
        default_factory=list,
        description="Library categories exactly as listed (groups of labels); a file in any of them matches.",
    )
    name_contains: str | None = Field(default=None, description="Text the file name must contain.")
    added_since: str | None = Field(default=None, description="ISO 8601 date: only files added on or after it.")


PlannedAction = Annotated[OpenToolAction | FileCriteria, Field(discriminator="type")]


class _NavigationPlan(ApiModel):
    message: str = Field(description="One or two sentences telling the user what you are doing.")
    actions: list[PlannedAction] = Field(default_factory=list)


_PLANNER_PROMPT = (
    "You help the user get around the Stirling PDF app. You can do two things:\n"
    "- open_tool: open a tool by its id from the tool list, for the user to use.\n"
    "- load_files: load files from the user's library into the workbench, chosen by criteria: "
    "library categories or classification labels (exactly as listed), text in the file name, and "
    "how recently they were added. The app loads every file that meets them. A category is a group "
    "of labels, as the library sidebar shows them: 'my correspondence' is the Correspondence "
    "category, 'my invoices' the Invoice label.\n"
    "Rules:\n"
    "- Never choose files one by one: describe them with criteria.\n"
    "- If nothing in the library matches, return no actions and say so.\n"
    "- You cannot change settings, run tools or change documents. If asked to, open the tool and say "
    "the user sets it up and runs it.\n"
    "- The message says what you opened or loaded."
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

    async def orchestrate(self, request: OrchestratorRequest) -> UiActionsResponse:
        plan = (await self.planner.run(self._build_plan_prompt(request), deps=request)).output
        return resolve_plan(request, plan.message, plan.actions)

    def _build_plan_prompt(self, request: OrchestratorRequest) -> str:
        workbench = request.workbench or WorkbenchState()
        tools = "\n".join(f"- {tool.id}: {tool.name}" for tool in workbench.tools) or "- none"
        return (
            f"Conversation history:\n{format_conversation_history(request.conversation_history)}\n"
            f"User message: {request.user_message}\n\n"
            f"On screen:\n{describe_workbench(request.workbench)}\n\n"
            f"{navigation_context(request.workbench)}\n"
            f"Library:\n{_describe_library(workbench.library)}\n\n"
            f"Tools (id: name):\n{tools}\n"
            f"\n{language_directive()}"
        )


def resolve_plan(request: OrchestratorRequest, message: str, actions: list[PlannedAction]) -> UiActionsResponse:
    """Turn checked actions into the response, resolving file criteria to the exact library files."""
    logger.info("[app-navigator] planned %s", [action.type.value for action in actions])
    library = request.workbench.library if request.workbench else []
    resolved: list[UiAction] = [
        LoadFilesAction(file_ids=[file.id for file in matching_files(library, action)])
        if isinstance(action, FileCriteria)
        else action
        for action in actions
    ]
    return UiActionsResponse(message=message, actions=resolved)


def navigation_context(workbench: WorkbenchState | None) -> str:
    """The tool ids and library labels a request may name, as compact prompt lines."""
    if workbench is None:
        return "- the app sent no tools or library"
    tools = ", ".join(f"{tool.id} ({tool.name})" for tool in workbench.tools) or "none"
    categories = ", ".join(_known_categories(workbench.library)) or "none"
    labels = ", ".join(_known_labels(workbench.library)) or "none"
    return (
        f"- tools that can be opened: {tools}\n"
        f"- library categories: {categories}\n"
        f"- classification labels in the library: {labels}"
    )


def describe_workbench(workbench: WorkbenchState | None) -> str:
    """The screen as a few prompt lines; shared with the router so both read it the same way."""
    if workbench is None:
        return "- nothing is known about the screen"
    lines = [f"- view: {workbench.view or 'unknown'}", f"- open tool: {workbench.tool or 'none'}"]
    open_files = ", ".join(repr(file.name) for file in workbench.files) or "none"
    lines.append(f"- files open: {open_files}")
    category_counts = Counter(category for file in workbench.library for category in file.categories)
    summary = ", ".join(f"{count} {name}" for name, count in category_counts.most_common()) or "uncategorised"
    lines.append(f"- library: {len(workbench.library)} files ({summary})")
    return "\n".join(lines)


def matching_files(library: list[LibraryFile], criteria: FileCriteria) -> list[LibraryFile]:
    """Every library file meeting all the criteria that are set. Names match case-blind.

    Labels and categories together form one criterion: a file matches it with any wanted label or
    any wanted category, so 'invoices and correspondence' means either.
    """
    wanted_labels = {label.casefold() for label in criteria.labels}
    wanted_categories = {category.casefold() for category in criteria.categories}
    name_part = criteria.name_contains.casefold() if criteria.name_contains else None
    return [
        file
        for file in library
        if (
            not (wanted_labels or wanted_categories)
            or wanted_labels & {label.casefold() for label in file.labels}
            or wanted_categories & {category.casefold() for category in file.categories}
        )
        and (name_part is None or name_part in file.name.casefold())
        and (criteria.added_since is None or (file.added is not None and file.added >= criteria.added_since))
    ]


def plan_problems(request: OrchestratorRequest, actions: list[PlannedAction]) -> list[str]:
    """What in the plan names a tool, label or file the user does not have, as model feedback."""
    workbench = request.workbench or WorkbenchState()
    tool_ids = {tool.id for tool in workbench.tools}
    known_labels = {label.casefold() for label in _known_labels(workbench.library)}
    known_categories = {category.casefold() for category in _known_categories(workbench.library)}
    problems: list[str] = []
    for index, action in enumerate(actions, start=1):
        match action:
            case OpenToolAction():
                if action.tool not in tool_ids:
                    problems.append(f"action {index}: there is no tool with id {action.tool!r}")
            case FileCriteria():
                if not (action.labels or action.categories or action.name_contains or action.added_since):
                    problems.append(f"action {index}: give at least one criterion")
                unknown = [label for label in action.labels if label.casefold() not in known_labels] + [
                    category for category in action.categories if category.casefold() not in known_categories
                ]
                if unknown:
                    problems.append(
                        f"action {index}: no file has the label or category {', '.join(unknown)};"
                        " use the names exactly as listed"
                    )
                elif not matching_files(workbench.library, action):
                    problems.append(f"action {index}: no library file matches; drop it and tell the user")
    return problems


def check_plan(request: OrchestratorRequest, actions: list[PlannedAction]) -> None:
    """Raise for the model to retry when the plan names something the user does not have."""
    problems = plan_problems(request, actions)
    if problems:
        raise ModelRetry("Fix these and answer again: " + "; ".join(problems))


def _check_plan(ctx: RunContext[OrchestratorRequest], plan: _NavigationPlan) -> _NavigationPlan:
    check_plan(ctx.deps, plan.actions)
    return plan


def _known_labels(library: list[LibraryFile]) -> list[str]:
    return sorted({label for file in library for label in file.labels})


def _known_categories(library: list[LibraryFile]) -> list[str]:
    return sorted({category for file in library for category in file.categories})


def _describe_library(library: list[LibraryFile]) -> str:
    if not library:
        return "- empty"
    lines = [
        f"- {file.name!r}"
        f" categories={', '.join(file.categories) or 'none'}"
        f" labels={', '.join(file.labels) or 'none'}"
        f" added={file.added or 'unknown'}"
        f"{' (open)' if file.in_workbench else ''}"
        for file in library[:_MAX_LIBRARY_LINES]
    ]
    if len(library) > _MAX_LIBRARY_LINES:
        lines.append(f"- … and {len(library) - _MAX_LIBRARY_LINES} more")
    return "\n".join(lines)
