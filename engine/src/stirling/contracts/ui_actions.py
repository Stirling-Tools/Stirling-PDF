"""What the user has on screen, and the actions the agent can take in the app.

The engine never runs these actions. They travel back through Java untouched and the
frontend runs them against its own state, so every id in here is a frontend id.
"""

from __future__ import annotations

from enum import StrEnum
from typing import Annotated, Literal

from pydantic import Field, JsonValue

from stirling.models import ApiModel, ToolEndpoint

from .common import WorkflowOutcome


class WorkbenchView(StrEnum):
    """Views the agent may switch to. Values match the frontend's ``WorkbenchType``."""

    VIEWER = "viewer"
    PAGE_EDITOR = "pageEditor"
    FILE_EDITOR = "fileEditor"
    MY_FILES = "myFiles"


class HandOverTool(StrEnum):
    """Browser-only tools the agent can open but the user has to finish.

    Values are the frontend's tool ids.
    """

    SIGN = "sign"
    ADD_TEXT = "addText"
    ADD_IMAGE = "addImage"
    ANNOTATE = "annotate"
    FORM_FILL = "formFill"
    COMPARE = "compare"
    TEXT_EDITOR = "pdfTextEditor"
    PAGE_EDITOR_TOOL = "multiTool"


class WorkbenchFile(ApiModel):
    id: str = Field(min_length=1)
    name: str
    selected: bool = False
    page_count: int | None = None


class WorkbenchState(ApiModel):
    """A description of the screen when the user sent the message. Holds no document content."""

    view: str | None = None
    tool: str | None = None
    files: list[WorkbenchFile] = Field(default_factory=list)
    viewer_file_id: str | None = None
    viewer_page: int | None = None


class UiActionType(StrEnum):
    OPEN_VIEW = "open_view"
    OPEN_TOOL = "open_tool"
    OPEN_HAND_OVER_TOOL = "open_hand_over_tool"
    SELECT_FILES = "select_files"
    GO_TO_PAGE = "go_to_page"


class OpenViewAction(ApiModel):
    type: Literal[UiActionType.OPEN_VIEW] = UiActionType.OPEN_VIEW
    view: WorkbenchView


class OpenToolAction(ApiModel):
    """Open a backend-backed tool on the given files with its settings filled in.

    ``parameters`` holds only the settings the agent chose, already validated against the
    operation's parameter model and keyed by that model's camelCase names. Secret fields are
    never included: the user types passwords themselves.
    """

    type: Literal[UiActionType.OPEN_TOOL] = UiActionType.OPEN_TOOL
    operation: ToolEndpoint
    file_ids: list[str] = Field(default_factory=list)
    parameters: dict[str, JsonValue] = Field(default_factory=dict)


class OpenHandOverToolAction(ApiModel):
    type: Literal[UiActionType.OPEN_HAND_OVER_TOOL] = UiActionType.OPEN_HAND_OVER_TOOL
    tool: HandOverTool
    file_ids: list[str] = Field(default_factory=list)


class SelectFilesAction(ApiModel):
    type: Literal[UiActionType.SELECT_FILES] = UiActionType.SELECT_FILES
    file_ids: list[str] = Field(min_length=1)


class GoToPageAction(ApiModel):
    type: Literal[UiActionType.GO_TO_PAGE] = UiActionType.GO_TO_PAGE
    file_id: str
    page: int = Field(ge=1)


UiAction = Annotated[
    OpenViewAction | OpenToolAction | OpenHandOverToolAction | SelectFilesAction | GoToPageAction,
    Field(discriminator="type"),
]


class UiActionsResponse(ApiModel):
    """Actions for the frontend to run in order, and a sentence telling the user what they do.

    The frontend stops at the first action it cannot run, and skips types it does not know.
    """

    outcome: Literal[WorkflowOutcome.UI_ACTIONS] = WorkflowOutcome.UI_ACTIONS
    message: str
    actions: list[UiAction] = Field(min_length=1)
