import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  Anchor,
  Group,
  Loader,
  Modal,
  Paper,
  ScrollArea,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { column, DataTable, type DataTableColumn } from "@editor/ui";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Icon } from "@editor/ui/Icon";
import { isAxiosError } from "axios";
import apiClient from "@editor/services/apiClient";
import frontendLicenses from "../../../../../../assets/3rdPartyLicenses.json"; // oxlint-disable-line no-restricted-imports -- asset lives outside @editor alias root
import {
  dedupeDependencies,
  matchesLicenseQuery,
  resolveAboutLinks,
  resolveLicenseDisplay,
  resolveModuleLicenseUrl,
  resolveModuleProjectUrl,
} from "@editor/components/shared/config/configSections/licenseDisplay";
import type {
  DependencyRow,
  LicenseAboutLink,
} from "@editor/components/shared/config/configSections/licenseDisplay";

export interface Dependency {
  moduleName?: string;
  moduleUrl?: string;
  moduleVersion?: string;
  moduleLicense?: string;
  moduleLicenseText?: string;
  moduleLicenseUrl?: string;
}

interface LicensesResponse {
  dependencies?: Dependency[];
}

interface LicensesSectionBodyProps {
  dependencies: Dependency[];
}

const SPDX_LICENSE_PAGE = "https://spdx.org/licenses";

function AboutLink({
  spdxId,
  short,
  text,
}: {
  spdxId: string;
  short: string;
  text?: string;
}) {
  const { t } = useTranslation();
  return (
    <Anchor
      href={`${SPDX_LICENSE_PAGE}/${spdxId}.html`}
      target="_blank"
      rel="noopener noreferrer"
      size="xs"
      c="dimmed"
      title={t("settings.licenses.licenseAboutTitle", "About {{short}}", {
        short,
      })}
    >
      {text ?? t("settings.licenses.licenseAbout", "About")}
    </Anchor>
  );
}

function AboutLinks({ links }: { links: LicenseAboutLink[] }) {
  const { t } = useTranslation();
  if (links.length === 0) {
    return null;
  }
  if (links.length === 1) {
    return <AboutLink spdxId={links[0].spdxId} short={links[0].short} />;
  }
  return (
    <>
      {links.map((link, index) => (
        <span key={link.spdxId}>
          {index > 0 ? (
            <Text size="xs" c="dimmed" span>
              {" - "}
            </Text>
          ) : null}
          <AboutLink
            spdxId={link.spdxId}
            short={link.short}
            text={t(
              "settings.licenses.licenseAboutCompound",
              "About {{short}}",
              { short: link.short },
            )}
          />
        </span>
      ))}
    </>
  );
}

function LicenseModal({
  dependency,
  onClose,
}: {
  dependency: DependencyRow | null;
  onClose: () => void;
}) {
  const selectedDisplay = dependency
    ? resolveLicenseDisplay(dependency.moduleLicense, dependency.moduleName)
    : null;
  const selectedLinks = selectedDisplay
    ? resolveAboutLinks(selectedDisplay)
    : [];
  return (
    <Modal
      opened={dependency !== null}
      onClose={onClose}
      title={dependency?.moduleName || "-"}
      size="lg"
    >
      <ScrollArea.Autosize mah="min(420px, 70vh)">
        <Text size="sm" c="dimmed">
          {dependency?.moduleLicense || "-"}
        </Text>
        <Text size="sm" mt="xs" style={{ whiteSpace: "pre-wrap" }}>
          {dependency?.moduleLicenseText}
        </Text>
        {selectedLinks.length > 0 ? (
          <div style={{ marginTop: 8 }}>
            <AboutLinks links={selectedLinks} />
          </div>
        ) : null}
      </ScrollArea.Autosize>
    </Modal>
  );
}

function LicensesSectionBody({ dependencies }: LicensesSectionBodyProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<DependencyRow | null>(null);

  const sortedDependencies = useMemo(
    () =>
      dedupeDependencies(dependencies).sort((a, b) =>
        (a.moduleName || "").localeCompare(b.moduleName || ""),
      ),
    [dependencies],
  );

  const filteredDependencies = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) {
      return sortedDependencies;
    }
    return sortedDependencies.filter((dependency) =>
      matchesLicenseQuery(dependency, needle),
    );
  }, [query, sortedDependencies]);

  const hasLicenseText = useMemo(
    () =>
      filteredDependencies.some((dependency) => dependency.moduleLicenseText),
    [filteredDependencies],
  );

  const columns = useMemo<DataTableColumn<DependencyRow>[]>(
    () => [
      column.text({
        key: "module",
        header: t("settings.licenses.module", "Module"),
        get: (d) => d.moduleName || "-",
        sortable: true,
      }),
      column.muted({
        key: "version",
        header: t("settings.licenses.version", "Version"),
        get: (d) => d.moduleVersion,
        placeholder: "-",
        sortable: true,
      }),
      column.text({
        key: "license",
        header: t("settings.licenses.license", "License"),
        get: (d) => resolveLicenseDisplay(d.moduleLicense, d.moduleName).short,
        sortBy: (d) =>
          resolveLicenseDisplay(d.moduleLicense, d.moduleName).short,
        title: (d) => d.moduleLicense,
        sortable: true,
      }),
      column.links({
        key: "links",
        get: (d) => {
          const linksList: {
            label: string;
            href: string;
            ariaLabel?: string;
          }[] = [];
          const projectUrl = resolveModuleProjectUrl(d);
          if (projectUrl) {
            linksList.push({
              label: t("settings.licenses.project", "Project"),
              ariaLabel: t(
                "settings.licenses.projectFor",
                "Project for {{module}}",
                { module: d.moduleName || "-" },
              ),
              href: projectUrl,
            });
          }
          const licenseUrl = resolveModuleLicenseUrl(d);
          if (licenseUrl && licenseUrl !== projectUrl) {
            linksList.push({
              label: t("settings.licenses.license", "License"),
              href: licenseUrl,
            });
          }
          const display = resolveLicenseDisplay(d.moduleLicense, d.moduleName);
          for (const link of resolveAboutLinks(display)) {
            linksList.push({
              label: t(
                "settings.licenses.licenseAboutCompound",
                "About {{short}}",
                { short: link.short },
              ),
              href: `${SPDX_LICENSE_PAGE}/${link.spdxId}.html`,
            });
          }
          return linksList;
        },
      }),
      ...(hasLicenseText
        ? [
            column.actions<DependencyRow>({
              key: "licenseText",
              get: (d) =>
                d.moduleLicenseText
                  ? [
                      {
                        label: t(
                          "settings.licenses.viewLicense",
                          "View license",
                        ),
                        onClick: () => setSelected(d),
                      },
                    ]
                  : [],
            }),
          ]
        : []),
    ],
    [t, setSelected, hasLicenseText],
  );

  const emptyLabel =
    dependencies.length === 0
      ? t("settings.licenses.empty", "No dependencies found.")
      : t("settings.licenses.noMatch", "No matching dependencies.");

  return (
    <>
      <Stack gap="lg">
        <Paper withBorder p="md" radius="md">
          <Stack gap="md">
            <Group justify="space-between" align="center">
              <div>
                <Text fw={600} size="sm">
                  {t("settings.licenses.listTitle", "Bundled dependencies")}
                </Text>
                <Text size="xs" c="dimmed" mt={4}>
                  {t(
                    "settings.licenses.listDescription",
                    "The list is shown directly in the UI from the release bundle or backend endpoint.",
                  )}
                </Text>
              </div>
            </Group>

            <DataTable
              columns={columns}
              rows={filteredDependencies}
              rowKey={(row) => row.rowId}
              empty={emptyLabel}
              defaultSort={{ key: "module", direction: "asc" }}
              toolbar={
                <Stack gap="xs">
                  <TextInput
                    placeholder={t(
                      "settings.licenses.searchPlaceholder",
                      "Search dependencies",
                    )}
                    aria-label={t(
                      "settings.licenses.searchPlaceholder",
                      "Search dependencies",
                    )}
                    value={query}
                    onChange={(event) => setQuery(event.currentTarget.value)}
                    rightSectionPointerEvents="all"
                    rightSection={
                      query.trim().length > 0 ? (
                        <ActionIcon
                          variant="quiet"
                          size="sm"
                          aria-label={t(
                            "settings.licenses.clearSearch",
                            "Clear search",
                          )}
                          onClick={() => setQuery("")}
                        >
                          <Icon name="x" size="1rem" />
                        </ActionIcon>
                      ) : null
                    }
                  />
                  <Text size="xs" c="dimmed">
                    {t(
                      "settings.licenses.showingCount",
                      "{{count}} dependencies",
                      {
                        count: filteredDependencies.length,
                      },
                    )}
                  </Text>
                </Stack>
              }
            />
          </Stack>
        </Paper>
      </Stack>
      <LicenseModal dependency={selected} onClose={() => setSelected(null)} />
    </>
  );
}

export function BackendThirdPartyLicensesSection() {
  const { t } = useTranslation();
  const [dependencies, setDependencies] = useState<Dependency[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const loadLicenses = async () => {
      try {
        setLoading(true);
        setError(null);
        const response = await apiClient.get<LicensesResponse>(
          "/api/v1/ui-data/licenses",
          { suppressErrorToast: true },
        );
        setDependencies(response.data?.dependencies ?? []);
      } catch (err: unknown) {
        setError(
          isAxiosError(err)
            ? err.response?.data?.message || err.message
            : t(
                "settings.licenses.loadError",
                "Failed to load third-party licenses",
              ),
        );
      } finally {
        setLoading(false);
      }
    };

    void loadLicenses();
  }, [t]);

  if (loading) {
    return (
      <Stack align="center" justify="center" h={200}>
        <Loader size="lg" />
      </Stack>
    );
  }

  if (error) {
    return (
      <Stack gap="lg">
        <Alert color="red" title={t("admin.error", "Error")}>
          {error}
        </Alert>
      </Stack>
    );
  }

  return <LicensesSectionBody dependencies={dependencies} />;
}

export function FrontendThirdPartyLicensesSection() {
  const dependencies =
    (frontendLicenses as LicensesResponse).dependencies ?? [];

  return <LicensesSectionBody dependencies={dependencies} />;
}

export default function ThirdPartyLicensesSection() {
  return <BackendThirdPartyLicensesSection />;
}
