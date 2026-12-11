import { afterEach, describe, expect, test, vi } from "vitest";
import type { AutomationConfig } from "@editor/types/automation";
import {
  offerAutomationToBuilder,
  receiveAutomationsForBuilder,
} from "@editor/services/automationBuilderHandoff";

function automation(id: string): AutomationConfig {
  return {
    id,
    name: id,
    operations: [],
    createdAt: "",
    updatedAt: "",
  };
}

let unregister = () => {};
afterEach(() => unregister());

describe("automationBuilderHandoff", () => {
  test("holds an offer until a builder host registers, then delivers it once", () => {
    offerAutomationToBuilder(automation("first"));
    const received = vi.fn();
    unregister = receiveAutomationsForBuilder(received);
    unregister();
    unregister = receiveAutomationsForBuilder(received);

    expect(received).toHaveBeenCalledOnce();
    expect(received).toHaveBeenCalledWith(automation("first"));
  });

  test("a newer offer replaces one nobody has claimed", () => {
    offerAutomationToBuilder(automation("old"));
    offerAutomationToBuilder(automation("new"));
    const received = vi.fn();
    unregister = receiveAutomationsForBuilder(received);

    expect(received.mock.calls).toEqual([[automation("new")]]);
  });

  test("delivers straight to a registered host", () => {
    const received = vi.fn();
    unregister = receiveAutomationsForBuilder(received);
    offerAutomationToBuilder(automation("live"));

    expect(received).toHaveBeenCalledWith(automation("live"));
  });

  test("an unregistered host receives nothing more", () => {
    const received = vi.fn();
    receiveAutomationsForBuilder(received)();
    offerAutomationToBuilder(automation("later"));

    expect(received).not.toHaveBeenCalled();
    unregister = receiveAutomationsForBuilder(vi.fn());
  });
});
