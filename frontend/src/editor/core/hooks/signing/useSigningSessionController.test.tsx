// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useSigningSessionController } from "@editor/hooks/signing/useSigningSessionController";
import type {
  SignRequestSummary,
  SessionDetail,
  SessionSummary,
  SigningParticipantPreview,
} from "@editor/types/signingSession";

import { hasUnseenSigningActivity } from "@editor/services/signingSeenStore";
import { expectConsole } from "@editor/tests/failOnConsole";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  setOverlay: vi.fn(),
  refetch: vi.fn(),
  alert: vi.fn(),
  accountId: "alice" as string | number,
  signRequests: [] as SignRequestSummary[],
  mySessions: [] as SessionSummary[],
}));
vi.mock("@editor/auth/UseSession", () => ({
  useAuth: () => ({ user: { id: mocks.accountId } }),
}));
vi.mock("@editor/services/apiClient", () => ({
  default: { get: mocks.get, post: mocks.post },
}));
vi.mock("@editor/components/toast", () => ({ alert: mocks.alert }));
vi.mock("@editor/services/fileStorage", () => ({ fileStorage: {} }));
vi.mock("@editor/contexts/FileContext", () => ({
  useFileActions: () => ({ actions: {} }),
}));
vi.mock("@editor/hooks/tools/shared/useViewScopedFiles", () => ({
  useViewScopedFiles: () => [],
}));
vi.mock("@editor/contexts/SigningOverlayContext", () => ({
  useSigningOverlay: () => ({ setOverlay: mocks.setOverlay }),
}));
vi.mock("@editor/hooks/signing/useSigningSessions", () => ({
  useSigningSessions: () => ({
    signRequests: mocks.signRequests,
    mySessions: mocks.mySessions,
    loading: false,
    refetch: mocks.refetch,
  }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const request: SignRequestSummary = {
  sessionId: "one",
  documentName: "Test.pdf",
  ownerUsername: "Alice",
  createdAt: "2026-09-24",
  dueDate: "",
  myStatus: "PENDING",
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.accountId = "alice";
  mocks.signRequests = [];
  mocks.mySessions = [];
});

it("acknowledges a final document only after the participant can open it", async () => {
  const completed = {
    ...request,
    myStatus: "SIGNED" as const,
    finalized: true,
    closed: true,
  };
  mocks.get.mockImplementation(async (url: string) => ({
    data: url.endsWith("/document") ? new Blob(["pdf"]) : completed,
  }));
  const { result } = renderHook(() => useSigningSessionController(true));
  expect(
    hasUnseenSigningActivity("alice", { ...completed, kind: "request" }),
  ).toBe(true);
  await act(async () => {
    await result.current.openSignRequest(completed);
  });
  expect(result.current.requestData?.canSign).toBe(false);
  expect(
    hasUnseenSigningActivity("alice", { ...completed, kind: "request" }),
  ).toBe(false);
});

it("acknowledges owner activity visible in their signing preview without reading unseen decisions", async () => {
  const peer = {
    id: 2,
    status: "SIGNED" as const,
    lastUpdated: "2026-10-01T10:00:00",
  };
  const ownerSession: SessionSummary = {
    ...request,
    participantCount: 3,
    signedCount: 1,
    finalized: false,
    participants: [peer],
  };
  mocks.mySessions = [ownerSession];
  let preview: SigningParticipantPreview[] = [{ ...peer, name: "Bob" }];
  mocks.get.mockImplementation(async (url: string) => ({
    data: url.endsWith("/document")
      ? new Blob(["pdf"])
      : { ...request, canSign: true, participants: preview },
  }));
  const { result, rerender } = renderHook(() =>
    useSigningSessionController(true),
  );
  await act(async () => {
    await result.current.openSignRequest(request);
  });
  expect(
    hasUnseenSigningActivity("alice", {
      ...ownerSession,
      kind: "session",
      ownRequest: request,
    }),
  ).toBe(false);

  const decline = {
    id: 3,
    status: "DECLINED" as const,
    lastUpdated: "2026-10-01T11:00:00",
  };
  const changed = { ...ownerSession, participants: [peer, decline] };
  mocks.mySessions = [changed];
  rerender();
  await act(async () => {
    await result.current.requestData!.onRefresh();
  });
  expect(
    hasUnseenSigningActivity("alice", { ...changed, kind: "session" }),
  ).toBe(true);
  preview = [...preview, { ...decline, name: "Carol" }];
  await act(async () => {
    await result.current.requestData!.onRefresh();
  });
  expect(
    hasUnseenSigningActivity("alice", { ...changed, kind: "session" }),
  ).toBe(false);
});

it("keeps a submitted owner signature read when the list catches up after the preview", async () => {
  const participant = {
    id: 1,
    name: "Alice",
    status: "PENDING" as const,
    lastUpdated: "2026-10-01T10:00:00",
  };
  const ownerSession: SessionSummary = {
    ...request,
    participantCount: 1,
    signedCount: 0,
    finalized: false,
    participants: [participant],
  };
  mocks.mySessions = [ownerSession];
  let signed = false;
  mocks.post.mockImplementation(async () => {
    signed = true;
  });
  mocks.get.mockImplementation(async (url: string) => ({
    data: url.endsWith("/document")
      ? new Blob(["pdf"])
      : {
          ...request,
          canSign: !signed,
          myStatus: signed ? "SIGNED" : "PENDING",
          participants: [
            { ...participant, status: signed ? "SIGNED" : "PENDING" },
          ],
        },
  }));
  const { result, rerender } = renderHook(() =>
    useSigningSessionController(true),
  );
  await act(async () => {
    await result.current.openSignRequest(request);
  });
  await act(async () => {
    await result.current.requestData!.onSign(new FormData());
  });
  const updatedSession: SessionSummary = {
    ...ownerSession,
    signedCount: 1,
    participants: [
      { ...participant, status: "SIGNED", lastUpdated: "2026-10-01T11:00:00" },
    ],
  };
  mocks.mySessions = [updatedSession];
  rerender();
  expect(
    hasUnseenSigningActivity("alice", { ...updatedSession, kind: "session" }),
  ).toBe(false);

  act(() => result.current.backToList());
  const unseenDecision: SessionSummary = {
    ...updatedSession,
    participants: [
      ...updatedSession.participants!,
      { id: 2, status: "DECLINED", lastUpdated: "2026-10-01T12:00:00" },
    ],
  };
  mocks.mySessions = [unseenDecision];
  rerender();
  expect(
    hasUnseenSigningActivity("alice", { ...unseenDecision, kind: "session" }),
  ).toBe(true);
});

it.each(["1", 1])(
  "lets an owner with account ID %s open their signing request and return to management after submitting",
  async (accountId) => {
    mocks.accountId = accountId;
    const session: SessionDetail = {
      ...request,
      ownerEmail: "",
      message: "",
      updatedAt: request.createdAt,
      finalized: false,
      participants: [
        {
          id: 10,
          userId: 1,
          name: "Alice",
          email: "Alice",
          status: "PENDING",
          lastUpdated: request.createdAt,
        },
      ],
    };
    const summary = { ...session, participantCount: 1, signedCount: 0 };
    mocks.signRequests = [request];
    mocks.mySessions = [summary];
    mocks.get.mockImplementation(async (url: string) => ({
      data:
        url.endsWith("/pdf") || url.endsWith("/document")
          ? new Blob(["pdf"])
          : url.includes("/sign-requests/")
            ? {
                ...request,
                myStatus: session.participants[0].status,
                canSign: session.participants[0].status !== "SIGNED",
              }
            : session,
    }));
    mocks.post.mockImplementation(async () => {
      session.participants[0].status = "SIGNED";
      mocks.signRequests = [{ ...request, myStatus: "SIGNED" }];
    });
    const { result } = renderHook(() => useSigningSessionController(true));
    await act(async () => {
      await result.current.openSession(summary);
    });
    expect(result.current.detailData?.onOpenMyRequest).toBeTypeOf("function");
    await act(async () => {
      result.current.detailData!.onOpenMyRequest!();
    });
    expect(result.current.view).toBe("request");
    expect(result.current.requestData?.canSign).toBe(true);
    expect(result.current.requestData?.onManageSession).toBeTypeOf("function");
    await act(async () => {
      await result.current.requestData!.onSign(new FormData());
    });
    await act(async () => {
      result.current.requestData!.onManageSession!();
    });
    expect(result.current.view).toBe("detail");
    expect(result.current.detailData?.session.participants[0].status).toBe(
      "SIGNED",
    );
    expect(result.current.detailData?.onOpenMyRequest).toBeUndefined();
  },
);

it("does not reopen a request after the user returns to the session list", async () => {
  let complete!: (value: { data: Blob }) => void;
  mocks.get.mockImplementation((url: string) =>
    url.endsWith("/document")
      ? new Promise((resolve) => {
          complete = resolve;
        })
      : Promise.resolve({ data: { ...request, canSign: true } }),
  );
  const { result } = renderHook(() => useSigningSessionController(true));
  let opening!: Promise<void>;
  act(() => {
    opening = result.current.openSignRequest(request);
  });
  act(() => result.current.backToList());
  await act(async () => {
    complete({ data: new Blob(["pdf"]) });
    await opening;
  });
  expect(result.current.view).toBe("list");
  expect(result.current.requestData).toBeNull();
  expect(
    hasUnseenSigningActivity("alice", { ...request, kind: "request" }),
  ).toBe(true);
  expect(mocks.setOverlay).toHaveBeenLastCalledWith(null);
});

it("releases pending document loads when the workspace unmounts", async () => {
  let complete!: (value: { data: Blob }) => void;
  mocks.get.mockImplementation((url: string) =>
    url.endsWith("/document")
      ? new Promise((resolve) => {
          complete = resolve;
        })
      : Promise.resolve({ data: { ...request, canSign: true } }),
  );
  const { result, unmount } = renderHook(() =>
    useSigningSessionController(true),
  );
  const opening = result.current.openSignRequest(request);
  unmount();
  await act(async () => {
    complete({ data: new Blob(["pdf"]) });
    await opening;
  });
  expect(mocks.setOverlay).toHaveBeenCalledTimes(1);
  expect(mocks.setOverlay).toHaveBeenLastCalledWith(null);
});

it("acknowledges a request only after its detail and PDF have opened", async () => {
  mocks.get.mockImplementation((url: string) =>
    Promise.resolve({
      data: url.endsWith("/document")
        ? new Blob(["pdf"])
        : { ...request, canSign: true },
    }),
  );
  const { result } = renderHook(() => useSigningSessionController(true));
  expect(
    hasUnseenSigningActivity("alice", { ...request, kind: "request" }),
  ).toBe(true);
  await act(async () => {
    await result.current.openSignRequest(request);
  });
  expect(result.current.view).toBe("request");
  expect(result.current.requestData?.onManageSession).toBeUndefined();
  expect(
    hasUnseenSigningActivity("alice", { ...request, kind: "request" }),
  ).toBe(false);
});

const EXPIRED_REASON =
  'Access denied or sign request not found: 403 FORBIDDEN "Participant access expired"';

it.each([
  ["raw text", EXPIRED_REASON],
  [
    "a ProblemDetail",
    { title: "Forbidden", status: 403, detail: EXPIRED_REASON },
  ],
])(
  "acknowledges an expired invitation sent as %s even when the empty document error arrives first",
  async (_form, expiredBody) => {
    expectConsole.error(/Failed to load sign request/);
    let failDetail!: (reason: unknown) => void;
    mocks.get.mockImplementation((url: string) =>
      url.endsWith("/document")
        ? Promise.reject({
            isAxiosError: true,
            response: { status: 403, data: new Blob() },
          })
        : new Promise((_, reject) => {
            failDetail = reject;
          }),
    );
    const { result } = renderHook(() => useSigningSessionController(true));
    let opening!: Promise<void>;
    act(() => {
      opening = result.current.openSignRequest(request);
    });
    await act(async () => {
      failDetail({
        isAxiosError: true,
        response: { status: 403, data: expiredBody },
      });
      await opening;
    });
    expect(result.current.view).toBe("list");
    expect(result.current.requestData).toBeNull();
    expect(
      hasUnseenSigningActivity("alice", { ...request, kind: "request" }),
    ).toBe(false);
    expect(mocks.alert).toHaveBeenLastCalledWith(
      expect.objectContaining({ body: "signRequest.accessExpired" }),
    );
    expect(mocks.refetch).toHaveBeenCalledOnce();
    expect(mocks.get).toHaveBeenCalledWith(
      expect.stringContaining("/document"),
      {
        responseType: "blob",
        suppressErrorToast: true,
      },
    );
  },
);

it.each([
  { isAxiosError: true, response: { status: 500, data: "Server unavailable" } },
  { isAxiosError: true, response: { status: 403, data: "Access denied" } },
  new Error("Network unavailable"),
])(
  "retains unread activity when loading fails without confirmed expiry: %j",
  async (error) => {
    expectConsole.error(/Failed to load sign request/);
    mocks.get.mockRejectedValue(error);
    const { result } = renderHook(() => useSigningSessionController(true));
    await act(async () => {
      await result.current.openSignRequest(request);
    });
    expect(
      hasUnseenSigningActivity("alice", { ...request, kind: "request" }),
    ).toBe(true);
    expect(mocks.alert).toHaveBeenLastCalledWith(
      expect.objectContaining({ body: "signRequest.fetchFailed" }),
    );
  },
);

it("does not acknowledge a late expiry response after leaving the request", async () => {
  let failDetail!: (reason: unknown) => void;
  mocks.get.mockImplementation((url: string) =>
    url.endsWith("/document")
      ? Promise.resolve({ data: new Blob(["pdf"]) })
      : new Promise((_, reject) => {
          failDetail = reject;
        }),
  );
  const { result } = renderHook(() => useSigningSessionController(true));
  let opening!: Promise<void>;
  act(() => {
    opening = result.current.openSignRequest(request);
  });
  act(() => result.current.backToList());
  await act(async () => {
    failDetail({
      isAxiosError: true,
      response: { status: 403, data: "Participant access expired" },
    });
    await opening;
  });
  expect(
    hasUnseenSigningActivity("alice", { ...request, kind: "request" }),
  ).toBe(true);
  expect(mocks.alert).not.toHaveBeenCalled();
});

it("does not acknowledge participant updates from a refresh after leaving the session", async () => {
  const detail: SessionDetail = {
    sessionId: "owner",
    documentName: "Test.pdf",
    ownerEmail: "alice@example.test",
    message: "",
    dueDate: "",
    createdAt: "2026-10-01",
    updatedAt: "2026-10-01",
    finalized: false,
    participants: [
      {
        id: 1,
        userId: 2,
        email: "bob@example.test",
        name: "Bob",
        status: "PENDING",
        lastUpdated: "2026-10-01",
      },
    ],
  };
  const summary: SessionSummary = {
    ...detail,
    participantCount: 1,
    signedCount: 0,
  };
  mocks.get.mockImplementation((url: string) =>
    Promise.resolve({
      data: url.endsWith("/pdf") ? new Blob(["pdf"]) : detail,
    }),
  );
  const { result } = renderHook(() => useSigningSessionController(true));
  await act(async () => {
    await result.current.openSession(summary);
  });
  let finish!: (value: { data: SessionDetail }) => void;
  mocks.get.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  let refreshing!: Promise<void>;
  act(() => {
    refreshing = result.current.detailData!.onRefresh();
  });
  act(() => result.current.backToList());
  const changed: SessionDetail = {
    ...detail,
    participants: [
      {
        ...detail.participants[0],
        status: "DECLINED",
        lastUpdated: "2026-10-02",
      },
    ],
  };
  await act(async () => {
    finish({ data: changed });
    await refreshing;
  });
  expect(result.current.view).toBe("list");
  expect(
    hasUnseenSigningActivity("alice", {
      ...summary,
      participants: changed.participants,
      kind: "session",
    }),
  ).toBe(true);
});

it("keeps the participant in the preview after signing and refreshes submitted marks", async () => {
  let signed = false;
  const peer = { id: 2, name: "Bob", status: "SIGNED", wetSignatures: [] };
  mocks.post.mockImplementation(async () => {
    signed = true;
  });
  mocks.get.mockImplementation(async (url: string) => ({
    data: url.endsWith("/document")
      ? new Blob(["original"])
      : {
          ...request,
          myStatus: signed ? "SIGNED" : "VIEWED",
          canSign: !signed,
          participants: [peer],
        },
  }));
  const { result } = renderHook(() => useSigningSessionController(true));
  await act(async () => {
    await result.current.openSignRequest(request);
  });
  const original = result.current.requestData!.pdfFile;
  await act(async () => {
    await result.current.requestData!.onSign(new FormData());
  });
  expect(result.current.view).toBe("request");
  expect(result.current.requestData?.canSign).toBe(false);
  expect(result.current.requestData?.signRequest.myStatus).toBe("SIGNED");
  expect(result.current.requestData?.signRequest.participants).toEqual([peer]);
  expect(result.current.requestData?.pdfFile).toBe(original);
});

it("refreshes participant progress without replacing the document or draft, then loads the finalized PDF", async () => {
  let finalized = false;
  let participants: { id: number; name: string; status: string }[] = [];
  mocks.get.mockImplementation(async (url: string) => ({
    data: url.endsWith("/document")
      ? new Blob([finalized ? "final" : "original"])
      : { ...request, finalized, canSign: !finalized, participants },
  }));
  const { result } = renderHook(() => useSigningSessionController(true));
  await act(async () => {
    await result.current.openSignRequest(request);
  });
  const original = result.current.requestData!.pdfFile;
  participants = [{ id: 2, name: "Bob", status: "SIGNED" }];
  mocks.setOverlay.mockClear();
  await act(async () => {
    await result.current.requestData!.onRefresh();
  });
  expect(result.current.requestData?.signRequest.participants).toEqual(
    participants,
  );
  expect(result.current.requestData?.pdfFile).toBe(original);
  expect(mocks.setOverlay).not.toHaveBeenCalled();
  finalized = true;
  await act(async () => {
    await result.current.requestData!.onRefresh();
  });
  expect(result.current.requestData?.canSign).toBe(false);
  expect(result.current.requestData?.signRequest.finalized).toBe(true);
  expect(result.current.requestData?.pdfFile).not.toBe(original);
  expect(result.current.requestData?.pdfFile.size).toBe(5);
});

it("discards a participant refresh that completes after leaving the request", async () => {
  mocks.get.mockImplementation(async (url: string) => ({
    data: url.endsWith("/document")
      ? new Blob(["original"])
      : { ...request, canSign: true },
  }));
  const { result } = renderHook(() => useSigningSessionController(true));
  await act(async () => {
    await result.current.openSignRequest(request);
  });
  let resolve!: (value: unknown) => void;
  mocks.get.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  let refresh!: Promise<void>;
  act(() => {
    refresh = result.current.requestData!.onRefresh();
  });
  act(() => result.current.backToList());
  await act(async () => {
    resolve({ data: { ...request, myStatus: "SIGNED" } });
    await refresh;
  });
  expect(result.current.requestData).toBeNull();
  expect(result.current.view).toBe("list");
  expect(mocks.setOverlay).toHaveBeenLastCalledWith(null);
});

const ownedSession = (
  sessionId: string,
  overrides: Partial<SessionDetail> = {},
): SessionDetail => ({
  sessionId,
  documentName: `${sessionId}.pdf`,
  ownerEmail: "alice@example.test",
  message: "",
  dueDate: "",
  createdAt: "2026-09-24",
  updatedAt: "2026-09-24",
  finalized: false,
  participants: [],
  awaitingDeviceSignatures: [],
  ...overrides,
});

const summaryOf = (session: SessionDetail): SessionSummary => ({
  ...request,
  sessionId: session.sessionId,
  documentName: session.documentName,
  participantCount: 0,
  signedCount: 0,
  finalized: session.finalized,
  participants: [],
});

// jsdom's File has no text().
const textOf = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });

/** The document the overlay would show after every update so far. */
async function shownText(): Promise<string | null> {
  let overlay: { file: File | null } | null = null;
  for (const [update] of mocks.setOverlay.mock.calls) {
    overlay = typeof update === "function" ? update(overlay) : update;
  }
  return overlay?.file ? textOf(overlay.file) : null;
}

it("shows the owner each document a session awaiting devices produces, downloading it once", async () => {
  let session = ownedSession("one");
  mocks.get.mockImplementation(async (url: string) => {
    if (url.endsWith("/signed-pdf")) return { data: "final" };
    if (url.endsWith("/pdf")) {
      return {
        data: session.awaitingDeviceSignatures?.length ? "marked" : "original",
      };
    }
    return { data: session };
  });
  const { result } = renderHook(() => useSigningSessionController(true));
  await act(async () => {
    await result.current.openSession(summaryOf(session));
  });
  expect(await shownText()).toBe("original");

  mocks.post.mockImplementation(async () => {
    session = ownedSession("one", { awaitingDeviceSignatures: [2] });
    return { data: "marked", headers: { "x-awaiting-device-signatures": "1" } };
  });
  await act(async () => {
    await result.current.detailData!.onFinalize();
  });
  expect(await shownText()).toBe("marked");

  const before = mocks.get.mock.calls.length;
  await act(async () => {
    await result.current.detailData!.onRefresh();
  });
  expect(mocks.get.mock.calls.length).toBe(before + 1);

  session = ownedSession("one", { finalized: true });
  await act(async () => {
    await result.current.detailData!.onRefresh();
  });
  expect(await shownText()).toBe("final");
  expect(await textOf(result.current.detailData!.pdfFile!)).toBe("final");
});

it("keeps another session's preview when a slow finalize starts waiting for devices", async () => {
  const sessions: Record<string, SessionDetail> = {
    one: ownedSession("one"),
    two: ownedSession("two"),
  };
  mocks.get.mockImplementation(async (url: string) => {
    const id = url.split("/sessions/")[1].split("/")[0];
    return { data: url.endsWith("/pdf") ? `${id} pdf` : sessions[id] };
  });
  let finish: (value: unknown) => void = () => {};
  mocks.post.mockImplementation(
    () => new Promise((resolve) => (finish = resolve)),
  );
  const { result } = renderHook(() => useSigningSessionController(true));
  await act(async () => {
    await result.current.openSession(summaryOf(sessions.one));
  });
  let finalizing: Promise<void> = Promise.resolve();
  act(() => {
    finalizing = result.current.detailData!.onFinalize();
  });
  await act(async () => {
    await result.current.openSession(summaryOf(sessions.two));
  });
  sessions.one = ownedSession("one", { awaitingDeviceSignatures: [2] });
  await act(async () => {
    finish({
      data: "marked",
      headers: { "x-awaiting-device-signatures": "1" },
    });
    await finalizing;
  });
  expect(await shownText()).toBe("two pdf");
});

it("shows a participant the marked document once the request waits for devices", async () => {
  let detail: object = { ...request, canSign: false };
  mocks.get.mockImplementation(async (url: string) => ({
    data: url.endsWith("/document")
      ? "awaitingDevices" in detail
        ? "marked"
        : "original"
      : detail,
  }));
  const { result } = renderHook(() => useSigningSessionController(true));
  await act(async () => {
    await result.current.openSignRequest(request);
  });
  detail = { ...detail, awaitingDevices: true };
  await act(async () => {
    await result.current.requestData!.onRefresh();
  });
  expect(await textOf(result.current.requestData!.pdfFile)).toBe("marked");
});

it("shows a waiting participant the document again after another device signs", async () => {
  const people = (peer: "PENDING" | null) => [
    { id: 2, name: "Bob", status: "SIGNED", deviceSignature: "PENDING" },
    { id: 3, name: "Carol", status: "SIGNED", deviceSignature: peer },
  ];
  let detail: object = {
    ...request,
    awaitingDevices: true,
    participants: people("PENDING"),
  };
  let document = "marked";
  mocks.get.mockImplementation(async (url: string) => ({
    data: url.endsWith("/document") ? document : detail,
  }));
  const { result } = renderHook(() => useSigningSessionController(true));
  await act(async () => {
    await result.current.openSignRequest(request);
  });
  document = "carol signed";
  detail = { ...detail, participants: people(null) };
  await act(async () => {
    await result.current.requestData!.onRefresh();
  });
  expect(await textOf(result.current.requestData!.pdfFile)).toBe(
    "carol signed",
  );
});

it("keeps the newer document when an older owner refresh finishes last", async () => {
  let session = ownedSession("one");
  let pdf: () => Promise<string> = async () => "original";
  mocks.get.mockImplementation(async (url: string) => ({
    data: url.endsWith("/pdf") ? await pdf() : session,
  }));
  const { result } = renderHook(() => useSigningSessionController(true));
  await act(async () => {
    await result.current.openSession(summaryOf(session));
  });
  let finishOld: (value: string) => void = () => {};
  session = ownedSession("one", { awaitingDeviceSignatures: [2, 3] });
  pdf = () => new Promise((resolve) => (finishOld = resolve));
  let old: Promise<void> = Promise.resolve();
  await act(async () => {
    old = result.current.detailData!.onRefresh();
  });
  session = ownedSession("one", { awaitingDeviceSignatures: [3] });
  pdf = async () => "newer";
  await act(async () => {
    await result.current.detailData!.onRefresh();
  });
  await act(async () => {
    finishOld("older");
    await old;
  });
  expect(await shownText()).toBe("newer");
});

it("downloads a session's signed PDF after another finalized session was shown", async () => {
  const sessions: Record<string, SessionDetail> = {
    one: ownedSession("one", { finalized: true }),
    two: ownedSession("two"),
  };
  mocks.get.mockImplementation(async (url: string) => {
    const [id, file] = url.split("/sessions/")[1].split("/");
    return { data: file ? `${id} ${file}` : sessions[id] };
  });
  const { result } = renderHook(() => useSigningSessionController(true));
  await act(async () => {
    await result.current.openSession(summaryOf(sessions.one));
  });
  await act(async () => {
    await result.current.openSession(summaryOf(sessions.two));
  });
  sessions.two = ownedSession("two", { finalized: true });
  await act(async () => {
    await result.current.detailData!.onRefresh();
  });
  expect(await shownText()).toBe("two signed-pdf");
});

it("refreshes a request whose document was read before it was finalized", async () => {
  let document = "marked";
  mocks.get.mockImplementation(async (url: string) => ({
    data: url.endsWith("/document")
      ? document
      : { ...request, finalized: true },
  }));
  const { result } = renderHook(() => useSigningSessionController(true));
  await act(async () => {
    await result.current.openSignRequest(request);
  });
  document = "final";
  await act(async () => {
    await result.current.requestData!.onRefresh();
  });
  expect(await textOf(result.current.requestData!.pdfFile)).toBe("final");
});
