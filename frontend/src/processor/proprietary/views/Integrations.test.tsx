// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render as baseRender,
  screen,
  waitFor,
} from "@testing-library/react";
import type React from "react";

import { MantineProvider } from "@mantine/core";
import { HttpError } from "@processor/api/http";
import { Integrations } from "@processor/views/Integrations";
import type { IntegrationConfig } from "@processor/api/integrations";

vi.mock("@mantine/hooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mantine/hooks")>()),
  useReducedMotion: () => true,
}));

// Reduced motion also stops transition timers, which env="test" alone still schedules.
const TestProvider = ({ children }: { children: React.ReactNode }) => (
  <MantineProvider env="test" theme={{ respectReducedMotion: true }}>
    {children}
  </MantineProvider>
);

const render = (ui: Parameters<typeof baseRender>[0]) =>
  baseRender(ui, { wrapper: TestProvider });

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { changeLanguage: vi.fn() },
  }),
}));

const fetchIntegrations = vi.fn();
const deleteIntegration = vi.fn();
const capabilities = vi.fn();
vi.mock("@processor/api/integrations", () => ({
  fetchIntegrations: () => fetchIntegrations(),
  fetchIntegrationCapabilities: () => capabilities(),
  fetchS3Connections: () => Promise.resolve([]),
  deleteIntegration: (id: number) => deleteIntegration(id),
  createIntegration: vi.fn(),
  updateIntegration: vi.fn(),
}));

const bucket = (id: number, name: string): IntegrationConfig =>
  ({
    id,
    integrationType: "S3",
    name,
    config: { bucket: `${name}-bucket`, region: "us-east-1" },
    canManage: true,
  }) as unknown as IntegrationConfig;

describe("Integrations view", () => {
  beforeEach(() => {
    fetchIntegrations.mockReset();
    deleteIntegration.mockReset();
    deleteIntegration.mockResolvedValue(undefined);
    capabilities.mockReset();
    capabilities.mockResolvedValue({ customApi: false });
  });

  it("lists the available catalogue with Connect actions when nothing is connected", async () => {
    fetchIntegrations.mockResolvedValue([]);
    render(<Integrations />);
    expect(
      await screen.findByText("portal.connections.types.s3.label"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("portal.connections.types.slack.label"),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText("portal.integrations.connect").length,
    ).toBeGreaterThan(5);
    expect(
      screen.getByText("portal.connections.types.sharepoint.label"),
    ).toBeInTheDocument();
    // Roadmap source connectors are listed greyed, not connectable.
    expect(
      screen.getByText("portal.sources.types.dropbox.label"),
    ).toBeInTheDocument();
  });

  it("groups connections of the same type, instances shown as rows (no expand)", async () => {
    fetchIntegrations.mockResolvedValue([
      bucket(1, "Claims"),
      bucket(2, "Archive"),
    ]);
    render(<Integrations />);

    // Instances are rows directly under the S3 vendor group - no expand click.
    expect(await screen.findByText("Claims")).toBeInTheDocument();
    expect(screen.getByText("Archive")).toBeInTheDocument();
    // Vendor group header shows the instance count and the "add another" action.
    expect(
      screen.getByText("portal.integrations.connectionCount"),
    ).toBeInTheDocument();
    // Each connected vendor group offers a Connect action (to add another).
    expect(
      screen.getAllByText("portal.integrations.connect").length,
    ).toBeGreaterThan(0);
    // The available band remains for the other, unconnected vendors.
    expect(
      screen.getByText(/portal\.integrations\.availableHeading/),
    ).toBeInTheDocument();
  });

  it("deletes an instance directly from its row", async () => {
    fetchIntegrations.mockResolvedValueOnce([bucket(5, "Claims")]);
    fetchIntegrations.mockResolvedValueOnce([]);
    render(<Integrations />);

    fireEvent.click(await screen.findByText("portal.connections.delete"));

    await waitFor(() => expect(deleteIntegration).toHaveBeenCalledWith(5));
  });

  it("surfaces the 409 when deleting a connection still in use", async () => {
    fetchIntegrations.mockResolvedValue([bucket(5, "Claims")]);
    deleteIntegration.mockRejectedValue(
      new HttpError(409, "Conflict", {
        detail: "Integration is in use by: source 'Claims intake'",
      }),
    );
    render(<Integrations />);

    fireEvent.click(await screen.findByText("portal.connections.delete"));

    expect(
      await screen.findByText(
        "Integration is in use by: source 'Claims intake'",
      ),
    ).toBeInTheDocument();
  });

  it("offers Custom API as a button and an available row when the server allows it", async () => {
    capabilities.mockResolvedValue({ customApi: true });
    fetchIntegrations.mockResolvedValue([]);
    render(<Integrations />);
    expect(
      await screen.findByText("portal.integrations.customApi"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("portal.connections.types.api.label"),
    ).toBeInTheDocument();
  });

  it("keeps Custom API out of the catalogue when the server withholds it", async () => {
    fetchIntegrations.mockResolvedValue([]);
    render(<Integrations />);
    await screen.findByText("portal.connections.types.s3.label");
    expect(
      screen.queryByText("portal.connections.types.api.label"),
    ).not.toBeInTheDocument();
  });
});
