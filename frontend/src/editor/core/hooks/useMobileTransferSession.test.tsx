// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useMobileTransferSession } from "@editor/hooks/useMobileTransferSession";

const { post, get, del } = vi.hoisted(() => ({
  post: vi.fn(),
  get: vi.fn(),
  del: vi.fn(),
}));

vi.mock("@editor/services/apiClient", () => ({
  default: { post, get, delete: del },
}));
vi.mock("@editor/contexts/AppConfigContext", () => ({
  useAppConfig: () => ({ config: {} }),
}));

function createReply(port: number) {
  return {
    status: 200,
    data: {
      sessionId: "session",
      createdAt: Date.now(),
      expiresAt: Date.now() + 600_000,
      timeoutMs: 600_000,
      mobileBaseUrl: `http://192.168.1.20:${port}`,
    },
  };
}

function renderSession() {
  const onFileReceived = vi.fn();
  return renderHook(
    ({ active }) =>
      useMobileTransferSession({
        active,
        routePath: "mobile-scanner",
        onFileReceived,
        sessionCreateErrorMessage: "create failed",
        pollingErrorMessage: "polling failed",
      }),
    { initialProps: { active: true } },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue({ status: 200, data: { files: [] } });
  del.mockResolvedValue({ status: 200 });
});

it("keeps the reopened session's address when the first create answers late", async () => {
  let answerFirst!: (reply: unknown) => void;
  post.mockReturnValueOnce(
    new Promise((resolve) => {
      answerFirst = resolve;
    }),
  );
  post.mockResolvedValue(createReply(50002));

  const { result, rerender } = renderSession();
  rerender({ active: false });
  rerender({ active: true });
  await waitFor(() => expect(result.current.mobileUrl).toContain(":50002/"));

  await act(async () => answerFirst(createReply(50001)));

  expect(result.current.mobileUrl).toContain(":50002/");
});

it("ignores a create that fails after the session was closed", async () => {
  let failFirst!: (error: Error) => void;
  post.mockReturnValueOnce(
    new Promise((_, reject) => {
      failFirst = reject;
    }),
  );

  const { result, rerender } = renderSession();
  rerender({ active: false });
  await act(async () => failFirst(new Error("network")));

  expect(result.current.error).toBeNull();
});
