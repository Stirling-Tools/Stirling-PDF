import { beforeEach, expect, it, vi } from "vitest";
import { reportCompanySsoRequired } from "@editor/services/companySsoRequired";

const state = vi.hoisted(() => ({ getConfig: vi.fn(), clear: vi.fn() }));
vi.mock("@editor/services/connectionModeService", () => ({
  connectionModeService: { getCurrentConfig: state.getConfig },
}));
vi.mock("@editor/services/authService", () => ({
  authService: { localClearAuth: state.clear },
}));

const refusal = { code: "COMPANY_SSO_REQUIRED" };
beforeEach(() => vi.resetAllMocks());

it("signs a locked device out when the server refuses its company session", async () => {
  state.getConfig.mockResolvedValue({ company_sso_connection: "company" });
  reportCompanySsoRequired(403, refusal);
  await vi.waitFor(() => expect(state.clear).toHaveBeenCalledOnce());
});

it("leaves other devices and other refusals alone", async () => {
  state.getConfig.mockResolvedValue({ company_sso_connection: null });
  reportCompanySsoRequired(403, refusal);
  reportCompanySsoRequired(403, { code: "OTHER" });
  reportCompanySsoRequired(401, refusal);
  await Promise.resolve();
  expect(state.getConfig).toHaveBeenCalledOnce();
  expect(state.clear).not.toHaveBeenCalled();
});
