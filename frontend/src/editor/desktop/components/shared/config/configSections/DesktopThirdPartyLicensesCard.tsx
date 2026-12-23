import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, TextInput } from "@mantine/core";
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
import "@editor/components/shared/config/configSections/DesktopThirdPartyLicensesCard.css";

interface RustLicensesResponse {
  dependencies?: Dependency[];
}

function DesktopThirdPartyLicensesSection() {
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
      column.entity({
        key: "moduleName",
        header: t("settings.licenses.module", "Module"),
        primary: (dependency) => dependency.moduleName || "-",
        sortable: true,
      }),
      column.mono({
        key: "moduleVersion",
        header: t("settings.licenses.version", "Version"),
        get: (dependency) => dependency.moduleVersion || "-",
        sortable: true,
      }),
      column.text({
        key: "moduleLicense",
        header: t("settings.licenses.license", "License"),
        get: (dependency) =>
          resolveLicenseDisplay(dependency.moduleLicense, dependency.moduleName)
            .short,
        sortable: true,
      }),
      column.links({
        key: "links",
        header: t("settings.licenses.links", "Links"),
        get: (dependency) => {
          const moduleUrl = resolveModuleUrl(dependency);
          const licenseUrl = resolveModuleLicenseUrl(dependency);
          const links = [];
          if (licenseUrl) {
            links.push({
              label: t("settings.licenses.license", "License"),
              href: licenseUrl,
              ariaLabel: `${dependency.moduleName || "-"} ${t("settings.licenses.license", "License")}`,
            });
          }
          if (moduleUrl) {
            links.push({
              label: t("settings.licenses.project", "Project"),
              href: moduleUrl,
              ariaLabel: `${dependency.moduleName || "-"} ${t("settings.licenses.project", "Project")}`,
            });
          }
          return links;
        },
      }),
    ],
    [t],
  );

  const clearSearch = () => setQuery("");
  const emptyLabel = query.trim()
    ? t("settings.licenses.noMatch", "No matching dependencies.")
    : t("settings.licenses.empty", "No dependencies found.");

  return (
    <div className="desktop-licenses__table">
      <DataTable
        columns={columns}
        rows={filteredDependencies}
        rowKey={(dependency) => dependency.rowId}
        variant="compact"
        defaultSort={{ key: "moduleName", direction: "asc" }}
        empty={emptyLabel}
        caption={t(
          "settings.licenses.desktopListDescription",
          "Rust and Cargo dependencies bundled with the desktop app.",
        )}
        toolbar={
          <div className="desktop-licenses__toolbar">
            <TextInput
              className="desktop-licenses__search"
              size="sm"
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
                    aria-label={t(
                      "settings.licenses.clearSearch",
                      "Clear search",
                    )}
                    onClick={clearSearch}
                  >
                    <Icon name="x" size="1rem" />
                  </ActionIcon>
                ) : null
              }
            />
            <Text size="xs" c="dimmed" className="desktop-licenses__count">
              {t("settings.licenses.showingCount", "{{count}} dependencies", {
                count: filteredDependencies.length,
              })}
            </Text>
          </div>
        }
      />
    </div>
  );
}

export default function DesktopThirdPartyLicensesCard() {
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
      <DesktopThirdPartyLicensesSection />
    </SettingsCard>
  );
}
