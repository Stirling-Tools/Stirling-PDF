"""What the user has on screen and in their file library, and the actions the agent can take.

The engine never runs these actions. They travel back through Java untouched and the
frontend runs them against its own state, so every id in here is a frontend id.
"""

from __future__ import annotations

from enum import StrEnum
from typing import Annotated, Literal

from pydantic import Field

from stirling.models import ApiModel

from .common import WorkflowOutcome


class WorkbenchFile(ApiModel):
    id: str = Field(min_length=1)
    name: str
    selected: bool = False


class LibraryFile(ApiModel):
    """A file in the user's stored library, open in the workbench or not."""

    id: str = Field(min_length=1)
    name: str
    labels: list[str] = Field(default_factory=list, description="Classification label names, e.g. 'Invoice'.")
    categories: list[str] = Field(
        default_factory=list,
        description="Library categories the labels fall into, as the sidebar groups them, e.g. 'Correspondence'.",
    )
    added: str | None = Field(default=None, description="When it was added, as an ISO 8601 date.")
    in_workbench: bool = False


class AppTool(ApiModel):
    id: str = Field(min_length=1)
    name: str


class WorkbenchState(ApiModel):
    """The screen and library when the user sent the message. Holds no document content."""

    view: str | None = None
    tool: str | None = None
    files: list[WorkbenchFile] = Field(default_factory=list)
    library: list[LibraryFile] = Field(default_factory=list)
    tools: list[AppTool] = Field(default_factory=list)


class UiActionType(StrEnum):
    OPEN_TOOL = "open_tool"
    LOAD_FILES = "load_files"


class OpenToolAction(ApiModel):
    type: Literal[UiActionType.OPEN_TOOL] = UiActionType.OPEN_TOOL
    tool: str = Field(description="Frontend tool id, one of WorkbenchState.tools.")


class LoadFilesAction(ApiModel):
    """Add library files to the workbench. Ids are resolved in Python from the agent's criteria."""

    type: Literal[UiActionType.LOAD_FILES] = UiActionType.LOAD_FILES
    file_ids: list[str] = Field(min_length=1)


UiAction = Annotated[OpenToolAction | LoadFilesAction, Field(discriminator="type")]


class UiActionsResponse(ApiModel):
    """Actions for the frontend to run in order, and what the agent tells the user.

    No actions means there was nothing to do (no library file matched, say), and ``message``
    says so. The frontend stops at the first action it cannot run and skips types it does not know.
    """

    outcome: Literal[WorkflowOutcome.UI_ACTIONS] = WorkflowOutcome.UI_ACTIONS
    message: str
    actions: list[UiAction] = Field(default_factory=list)
