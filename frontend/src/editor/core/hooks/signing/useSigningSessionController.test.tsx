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
import {
  getActiveSignRequest,
  setActiveSignRequest,
} from "@editor/hooks/signing/activeSignRequest";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  setOverlay: vi.fn(),
  addFiles: vi.fn(),
  refetch: vi.fn(),
  alert: vi.fn(),
  accountId: "alice" as string | number,
  signRequests: [] as SignRequestSummary[],
  mySessions: [] as SessionSummary[],
}));
const navigate = vi.hoisted(() => vi.fn());
vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useNavigate: () => navigate,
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
  useFileActions: () => ({ actions: { addFiles: mocks.addFiles } }),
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
  setActiveSignRequest(null);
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
      : { ...request, canSign: false, participants: preview },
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
          canSign: false,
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
                canSign: false,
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

it("opens a request the user can sign in the Sign tool, acknowledged once its PDF is in the workspace", async () => {
  mocks.get.mockImplementation((url: string) =>
    Promise.resolve({
      data: url.endsWith("/document")
        ? new Blob(["pdf"])
        : { ...request, canSign: true },
    }),
  );
  mocks.addFiles.mockResolvedValue([{ fileId: "copy" }]);
  const { result } = renderHook(() => useSigningSessionController(true));
  expect(
    hasUnseenSigningActivity("alice", { ...request, kind: "request" }),
  ).toBe(true);
  await act(async () => {
    await result.current.openSignRequest(request);
  });
  expect(mocks.addFiles).toHaveBeenCalledWith(
    [expect.objectContaining({ name: "Test.pdf" })],
    expect.objectContaining({ selectFiles: true }),
  );
  expect(getActiveSignRequest()).toEqual({
    request: expect.objectContaining({ sessionId: "one" }),
    fileId: "copy",
  });
  expect(navigate).toHaveBeenCalledWith("/sign");
  expect(result.current.view).toBe("list");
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
          canSign: false,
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
      : { ...request, finalized, canSign: false, participants },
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
      : { ...request, canSign: false },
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
