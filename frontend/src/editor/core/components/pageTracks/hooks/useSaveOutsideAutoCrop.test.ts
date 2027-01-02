// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ alert: vi.fn() }));
vi.mock("@editor/components/toast", () => ({ alert: toast.alert }));

import { useSaveOutsideAutoCrop } from "@editor/components/pageTracks/hooks/useAutoCropPages";

describe("useSaveOutsideAutoCrop", () => {
  it("refuses to save while an auto crop runs", async () => {
    const save = vi.fn(async () => "saved");
    const { result } = renderHook(() => useSaveOutsideAutoCrop(true, save));

    expect(await result.current()).toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(toast.alert).toHaveBeenCalledWith(
      expect.objectContaining({ title: "pageTracks.autoCrop.saveWaitTitle" }),
    );
  });

  it("saves as usual once no auto crop runs", async () => {
    const save = vi.fn(async (ids?: string[]) => ids?.length ?? 0);
    const { result } = renderHook(() => useSaveOutsideAutoCrop(false, save));

    expect(await result.current(["a", "b"])).toBe(2);
    expect(save).toHaveBeenCalledWith(["a", "b"]);
  });
});
