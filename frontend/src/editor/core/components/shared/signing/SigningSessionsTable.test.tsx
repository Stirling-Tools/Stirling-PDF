// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { SigningSessionsTable } from "@editor/components/shared/signing/SigningSessionsTable";
import {
  collectSigningItems,
  type SigningItem,
} from "@editor/utils/signingItems";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string, values?: Record<string, unknown>) =>
      (fallback ?? key).replace(/{{(\w+)}}/g, (_, name) =>
        String(values?.[name] ?? name),
      ),
  }),
}));

const items: SigningItem[] = [
  {
    kind: "session",
    sessionId: "shared",
    documentName: "Budget.pdf",
    createdAt: "2026-01-31T10:00:00Z",
    participantCount: 2,
    signedCount: 1,
    finalized: false,
  },
  {
    kind: "request",
    sessionId: "another-budget",
    documentName: "Budget.pdf",
    ownerUsername: "alice",
    createdAt: "2026-01-31T10:00:00Z",
    dueDate: "2020-05-01",
    myStatus: "SIGNED",
  },
  {
    kind: "request",
    sessionId: "review",
    documentName: "Agreement.pdf",
    ownerUsername: "bob",
    createdAt: "2026-02-01T10:00:00Z",
    dueDate: "2020-04-30",
    myStatus: "VIEWED",
  },
  {
    kind: "request",
    sessionId: "future",
    documentName: "Plan.pdf",
    ownerUsername: "bob",
    createdAt: "2026-01-30T10:00:00Z",
    dueDate: "2099-12-01",
    myStatus: "PENDING",
  },
  {
    kind: "session",
    sessionId: "ready",
    documentName: "Ready.pdf",
    createdAt: "2026-01-29T10:00:00Z",
    participantCount: 2,
    signedCount: 2,
    finalized: false,
  },
  {
    kind: "request",
    sessionId: "done",
    documentName: "Completed.pdf",
    ownerUsername: "alice",
    createdAt: "2026-02-02T10:00:00Z",
    dueDate: "2020-04-30",
    myStatus: "SIGNED",
    finalized: true,
  },
  {
    kind: "request",
    sessionId: "declined",
    documentName: "Declined.pdf",
    ownerUsername: "alice",
    createdAt: "2026-01-28T10:00:00Z",
    dueDate: "",
    myStatus: "DECLINED",
  },
];

function show(
  loading = false,
  rows: (SigningItem & { unread?: boolean })[] = items,
) {
  const onOpen = vi.fn();
  const onRefresh = vi.fn();
  const onCreate = vi.fn();
  const table = (rows: (SigningItem & { unread?: boolean })[]) => (
    <MantineProvider>
      <SigningSessionsTable
        items={rows}
        loading={loading}
        onOpen={onOpen}
        onRefresh={onRefresh}
        onCreate={onCreate}
      />
    </MantineProvider>
  );
  const view = render(table(rows));
  return {
    user: userEvent.setup(),
    onOpen,
    onRefresh,
    onCreate,
    updateItems: (rows: (SigningItem & { unread?: boolean })[]) =>
      view.rerender(table(rows)),
  };
}

it("filters unread sessions and completed documents while keeping read sessions in Active", async () => {
  const rows = items.map((item) => ({
    ...item,
    unread: ["ready", "future", "done"].includes(item.sessionId),
  }));
  const { user, updateItems } = show(false, rows);
  await user.click(screen.getByRole("radio", { name: "Unread" }));
  expect(documents()).toEqual(["Completed.pdf", "Plan.pdf", "Ready.pdf"]);
  await pick(user, "Due date", "Upcoming");
  expect(documents()).toEqual(["Plan.pdf"]);
  await user.click(screen.getByRole("button", { name: "Clear filters" }));
  updateItems(rows.map((item) => ({ ...item, unread: false })));
  expect(screen.getAllByText("You're all caught up")).toHaveLength(2);
  await user.click(screen.getByRole("radio", { name: "Active" }));
  expect(documents()).toContain("Ready.pdf");
  expect(documents()).toContain("Plan.pdf");
});

it("moves expired access from Active and Unread into Completed when refreshed", async () => {
  const request = items[3];
  if (request.kind !== "request") throw new Error("Expected a request fixture");
  const { user, updateItems } = show(false, [{ ...request, unread: true }]);
  expect(documents()).toEqual(["Plan.pdf"]);
  updateItems([{ ...request, accessExpired: true, unread: false }]);
  expect(documents()).toEqual([]);
  await user.click(screen.getByRole("radio", { name: "Unread" }));
  expect(documents()).toEqual([]);
  await user.click(screen.getByRole("radio", { name: "Completed" }));
  expect(documents()).toEqual(["Plan.pdf"]);
  expect(screen.getByText("Expired")).toBeInTheDocument();
  await pick(user, "Status", "Expired");
  expect(documents()).toEqual(["Plan.pdf"]);
});

it("shows completion progress for owners without implying aggregate progress for participants", () => {
  show(false, [
    ...items,
    {
      kind: "session",
      sessionId: "empty",
      documentName: "Empty.pdf",
      createdAt: "2026-01-01",
      participantCount: 0,
      signedCount: 0,
      finalized: false,
    },
  ]);
  const partial = screen.getByRole("button", {
    name: /Budget.pdf Waiting for others/,
  });
  expect(
    within(partial).getByRole("progressbar", { name: "1 of 2 signed" }),
  ).toHaveAttribute("aria-valuenow", "50");
  expect(within(partial).getByText("Waiting for others")).toBeInTheDocument();
  const ready = screen.getByRole("button", {
    name: /Ready.pdf.*Ready to finalize/,
  });
  expect(
    within(ready).getByRole("progressbar", { name: "2 of 2 signed" }),
  ).toHaveAttribute("aria-valuenow", "100");
  expect(
    within(
      screen.getByRole("button", { name: /Budget.pdf alice/ }),
    ).queryByRole("progressbar"),
  ).not.toBeInTheDocument();
  expect(
    within(screen.getByRole("button", { name: /Empty.pdf/ })).queryByRole(
      "progressbar",
    ),
  ).not.toBeInTheDocument();
});

function rowNames(table: HTMLElement) {
  return within(table)
    .queryAllByRole("button")
    .filter((element) => element.tagName === "TR")
    .map((row) => within(row).getAllByRole("cell")[0].textContent);
}

/** Every listed document across both tables, alphabetically. */
function documents() {
  return screen.queryAllByRole("table").flatMap(rowNames).sort();
}

/** The table under one heading, in its displayed order. */
function group(name: string) {
  return within(screen.getByRole("region", { name: new RegExp(name) }));
}

async function pick(
  user: ReturnType<typeof userEvent.setup>,
  facet: string,
  option: string,
) {
  await user.click(
    screen.getByRole("button", { name: facet, expanded: false }),
  );
  await user.click(
    screen.getByRole("menuitemcheckbox", { name: new RegExp(option) }),
  );
  await user.keyboard("{Escape}");
}

it("sorts each table by document name and actual timestamps", async () => {
  const { user } = show();
  const received = () => rowNames(group("Sent to you").getByRole("table"));
  expect(received()).toEqual(["Agreement.pdf", "Budget.pdf", "Plan.pdf"]);
  expect(rowNames(group("Sent by you").getByRole("table"))).toEqual([
    "Budget.pdf",
    "Ready.pdf",
  ]);
  const header = (name: string) =>
    group("Sent to you").getByRole("columnheader", { name });
  await user.click(within(header("Document")).getByRole("button"));
  expect(header("Document")).toHaveAttribute("aria-sort", "ascending");
  expect(received()).toEqual(["Agreement.pdf", "Budget.pdf", "Plan.pdf"]);
  await user.click(within(header("Document")).getByRole("button"));
  expect(received()).toEqual(["Plan.pdf", "Budget.pdf", "Agreement.pdf"]);
});

it("combines owner, status and due-date facets with search, and clears filters", async () => {
  const { user } = show();
  await pick(user, "Owner", "bob");
  await pick(user, "Status", "Needs your signature");
  await pick(user, "Due date", "Overdue");
  expect(documents()).toEqual(["Agreement.pdf"]);
  await user.type(
    screen.getByRole("textbox", { name: "Search documents or people" }),
    "missing",
  );
  expect(
    screen.getAllByText("No sessions match your search or filter."),
  ).toHaveLength(2);
  await user.clear(
    screen.getByRole("textbox", { name: "Search documents or people" }),
  );
  await user.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(documents()).toHaveLength(5);
});

it("keeps different workflows with the same filename distinct and opens them with mouse or keyboard", async () => {
  const { user, onOpen } = show();
  await user.click(
    screen.getByRole("button", { name: /Budget.pdf Waiting for others/ }),
  );
  expect(onOpen).toHaveBeenLastCalledWith(items[0]);
  fireEvent.keyDown(screen.getByRole("button", { name: /Budget.pdf alice/ }), {
    key: "Enter",
  });
  expect(onOpen).toHaveBeenLastCalledWith(items[1]);
});

it("shows one owned row with personal action and progress through signing and finalization", async () => {
  const owned = items[0];
  const request = items[1];
  if (owned.kind !== "session" || request.kind !== "request")
    throw new Error("Invalid fixture");
  const ownRequest = {
    ...request,
    sessionId: owned.sessionId,
    myStatus: "PENDING" as const,
  };
  const pending = collectSigningItems([ownRequest], [owned]);
  const { user, onOpen, updateItems } = show(false, pending);
  expect(documents()).toEqual(["Budget.pdf"]);
  const row = screen.getByRole("button", {
    name: /Budget.pdf Needs your signature/,
  });
  expect(
    within(row).getByRole("progressbar", { name: "1 of 2 signed" }),
  ).toBeInTheDocument();
  await user.click(row);
  expect(onOpen).toHaveBeenLastCalledWith(pending[0]);
  await pick(user, "Status", "Needs your signature");
  expect(documents()).toEqual(["Budget.pdf"]);
  await user.click(screen.getByRole("button", { name: "Clear filters" }));
  const ready = { ...owned, signedCount: 2 };
  updateItems(
    collectSigningItems([{ ...ownRequest, myStatus: "SIGNED" }], [ready]),
  );
  expect(documents()).toEqual(["Budget.pdf"]);
  expect(
    screen.getByRole("button", { name: /Budget.pdf.*Ready to finalize/ }),
  ).toBeInTheDocument();
  updateItems(
    collectSigningItems(
      [{ ...ownRequest, myStatus: "SIGNED", finalized: true }],
      [{ ...ready, finalized: true }],
    ),
  );
  expect(documents()).toEqual([]);
  await user.click(screen.getByRole("radio", { name: "Completed" }));
  expect(documents()).toEqual(["Budget.pdf"]);
});

it("keeps submitted and ready sessions active, moving finalized and declined entries to Completed", async () => {
  const { user } = show();
  expect(documents()).toContain("Ready.pdf");
  expect(documents()).not.toContain("Declined.pdf");
  await pick(user, "Status", "Signed");
  expect(documents()).toEqual(["Budget.pdf"]);
  await user.click(screen.getByRole("radio", { name: "Completed" }));
  expect(documents()).toEqual(["Completed.pdf", "Declined.pdf"]);
  expect(
    screen.queryByRole("button", { name: "Due date", expanded: false }),
  ).not.toBeInTheDocument();
  await pick(user, "Status", "Declined");
  expect(documents()).toEqual(["Declined.pdf"]);
});
it("retains sorting after zero search results and refreshes without clearing the search", async () => {
  const { user, onRefresh } = show();
  await user.click(
    within(
      group("Sent to you").getByRole("columnheader", { name: "Document" }),
    ).getByRole("button"),
  );
  const search = screen.getByRole("textbox", {
    name: "Search documents or people",
  });
  await user.type(search, "nonexistent");
  await user.clear(search);
  expect(documents()[0]).toBe("Agreement.pdf");
  expect(
    group("Sent to you").getByRole("columnheader", { name: "Document" }),
  ).toHaveAttribute("aria-sort", "ascending");
  await user.type(search, "ALICE");
  await user.click(screen.getByRole("button", { name: "Refresh sessions" }));
  expect(onRefresh).toHaveBeenCalledOnce();
  expect(documents()).toEqual(["Budget.pdf"]);
});

it("distinguishes initial loading from an empty list", () => {
  show(true, []);
  expect(screen.queryByText("No sessions here yet.")).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Refresh sessions" }),
  ).toBeDisabled();
});

it("shows an unread final document without putting it back in Active", async () => {
  const completed = { ...items[5], unread: true };
  const { user, updateItems } = show(false, [completed]);
  expect(documents()).toEqual([]);
  await user.click(screen.getByRole("radio", { name: "Unread" }));
  expect(documents()).toEqual(["Completed.pdf"]);
  updateItems([{ ...completed, unread: false }]);
  expect(documents()).toEqual([]);
  await user.click(screen.getByRole("radio", { name: "Completed" }));
  expect(documents()).toEqual(["Completed.pdf"]);
});

it("exposes unread activity beside the document without changing the ready-to-finalize status", () => {
  show(
    false,
    items.map((item) => ({ ...item, unread: item.sessionId === "ready" })),
  );
  const ready = screen.getByRole("button", {
    name: /Ready.pdf.*New activity.*Ready to finalize/,
  });
  expect(
    within(ready).getByRole("img", { name: /New activity/ }),
  ).toBeInTheDocument();
});
