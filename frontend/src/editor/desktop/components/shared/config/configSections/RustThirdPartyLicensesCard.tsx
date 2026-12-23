import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Paper, Stack, Text, TextInput } from "@mantine/core";
import { SettingsCard } from "@editor/components/shared/config/SettingsCard";
import { DataTable, column, type DataTableColumn } from "@editor/ui/DataTable";
import { ActionIcon } from "@editor/ui/ActionIcon";
import { Icon } from "@editor/ui/Icon";
import {
  dedupeDependencies,
  matchesLicenseQuery,
  resolveLicenseDisplay,
  resolveModuleLicenseUrl,
  resolveModuleUrl,
} from "@editor/components/shared/config/configSections/licenseDisplay";
import type { DependencyRow } from "@editor/components/shared/config/configSections/licenseDisplay";
import type { Dependency } from "@editor/components/shared/config/configSections/ThirdPartyLicensesSection";
import rustLicenses from "../../../../../../assets/3rdPartyRustLicenses.json"; // oxlint-disable-line no-restricted-imports -- asset lives outside @editor alias root
import "@editor/components/shared/config/configSections/RustThirdPartyLicensesCard.css";

interface RustLicensesResponse {
  dependencies?: Dependency[];
}

function RustThirdPartyLicensesSection() {
  const { t } = useTranslation();
  const dependencies = useMemo(
    () =>
      dedupeDependencies(
        (rustLicenses as RustLicensesResponse).dependencies ?? [],
      ),
    [],
  );
  const [query, setQuery] = useState("");

  const filteredDependencies = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return dependencies;
    return dependencies.filter((dependency) =>
      matchesLicenseQuery(dependency, needle),
    );
  }, [dependencies, query]);

  const columns = useMemo<DataTableColumn<DependencyRow>[]>(
    () => [
      column.text({
        key: "module",
        header: t("settings.licenses.module", "Module"),
        get: (dependency) => dependency.moduleName || "-",
        sortable: true,
      }),
      column.muted({
        key: "version",
        header: t("settings.licenses.version", "Version"),
        get: (dependency) => dependency.moduleVersion,
        placeholder: "-",
        sortable: true,
      }),
      column.text({
        key: "license",
        header: t("settings.licenses.license", "License"),
        get: (dependency) =>
          resolveLicenseDisplay(dependency.moduleLicense, dependency.moduleName)
            .short,
        sortBy: (dependency) =>
          resolveLicenseDisplay(dependency.moduleLicense, dependency.moduleName)
            .short,
        sortable: true,
      }),
      column.links({
        key: "links",
        get: (dependency) => {
          const links = [];
          const projectUrl = resolveModuleUrl(dependency);
          if (projectUrl) {
            links.push({
              label: t("settings.licenses.project", "Project"),
              ariaLabel: t(
                "settings.licenses.projectFor",
                "Project for {{module}}",
                { module: dependency.moduleName || "-" },
              ),
              href: projectUrl,
            });
          }
          const licenseUrl = resolveModuleLicenseUrl(dependency);
          if (licenseUrl && licenseUrl !== projectUrl) {
            links.push({
              label: t("settings.licenses.license", "License"),
              href: licenseUrl,
            });
          }
          return links;
        },
      }),
    ],
    [t],
  );

  const emptyLabel = query.trim()
    ? t("settings.licenses.noMatch", "No matching dependencies.")
    : t("settings.licenses.empty", "No dependencies found.");

  return (
    <Paper withBorder p="md" radius="md">
      <Stack gap="md">
        <div>
          <Text fw={600} size="sm">
            {t("settings.licenses.listTitle", "Bundled dependencies")}
          </Text>
          <Text size="xs" c="dimmed" mt={4}>
            {t(
              "settings.licenses.desktopListDescription",
              "Rust and Cargo dependencies bundled with the desktop app.",
            )}
          </Text>
          <Text size="xs" c="dimmed" mt={4}>
            {t("settings.licenses.showingCount", "{{count}} dependencies", {
              count: filteredDependencies.length,
            })}
          </Text>
        </div>
        <TextInput
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          placeholder={t(
            "settings.licenses.searchPlaceholder",
            "Search dependencies",
          )}
          aria-label={t(
            "settings.licenses.searchPlaceholder",
            "Search dependencies",
          )}
          rightSectionPointerEvents="all"
          rightSection={
            query.trim().length > 0 ? (
              <ActionIcon
                variant="quiet"
                size="sm"
                aria-label={t("settings.licenses.clearSearch", "Clear search")}
                onClick={() => setQuery("")}
              >
                <Icon name="x" size="1rem" />
              </ActionIcon>
            ) : null
          }
        />
        <div className="desktop-licenses__table">
          <DataTable
            columns={columns}
            rows={filteredDependencies}
            rowKey={(dependency) => dependency.rowId}
            defaultSort={{ key: "module", direction: "asc" }}
            empty={emptyLabel}
          />
        </div>
      </Stack>
    </Paper>
  );
}

export default function RustThirdPartyLicensesCard() {
  const { t } = useTranslation();
  return (
    <SettingsCard
      id="desktopThirdPartyLicenses"
      title={t("settings.licenses.desktopLabel", "Desktop Licenses")}
      description={t(
        "settings.licenses.desktopDescription",
        "Licenses for Rust/Cargo dependencies bundled with the desktop app.",
      )}
      defaultCollapsed
      lazy
    >
      <RustThirdPartyLicensesSection />
    </SettingsCard>
  );
}
