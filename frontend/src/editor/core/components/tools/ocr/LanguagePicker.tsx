import React, {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Text, Loader } from "@mantine/core";
import { useTranslation } from "react-i18next";
import {
  getAutoOcrLanguage,
  getBrowserLanguagesForOcr,
  getOcrDisplayName,
} from "@editor/utils/languageMapping";
import apiClient from "@editor/services/apiClient";
import { formatFileSize } from "@editor/utils/fileUtils";
import { extractErrorMessage } from "@editor/utils/toolErrorHandler";
import { Icon } from "@editor/ui/Icon";
import {
  OCR_LANGUAGES_ENDPOINT,
  OCR_LANGUAGE_CATALOG_ENDPOINT,
  OCR_ENDPOINT_NAME,
  type OcrLanguageCatalog,
  ocrLanguageCatalogQuery,
  ocrLanguagesQuery,
} from "@editor/hooks/tools/ocr/ocrLanguages";
import DropdownListWithFooter, {
  DropdownItem,
} from "@editor/components/shared/DropdownListWithFooter";

export interface LanguageOption {
  value: string;
  label: string;
}

export interface LanguagePickerProps {
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  disabled?: boolean;
  label?: string;
  languagesEndpoint?: string;
  autoFillFromBrowserLanguage?: boolean;
}

const LanguagePicker: React.FC<LanguagePickerProps> = ({
  value,
  onChange,
  placeholder,
  disabled = false,
  label,
  languagesEndpoint = OCR_LANGUAGES_ENDPOINT,
  autoFillFromBrowserLanguage = true,
}) => {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const resolvedPlaceholder = placeholder ?? t("dropdownList.selectLanguages");
  const [installing, setInstalling] = useState<string[]>([]);
  const [installError, setInstallError] = useState<string | null>(null);
  const [hasAutoFilled, setHasAutoFilled] = useState(false);
  // Installs finish after the click that started them; the selection may have moved on.
  const valueRef = useRef(value);
  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  const {
    data: languages,
    isPending: isLoadingLanguages,
    error,
  } = useQuery(ocrLanguagesQuery(languagesEndpoint));
  // Only the app's own OCR backend can add languages.
  const ownBackend = languagesEndpoint === OCR_LANGUAGES_ENDPOINT;
  const { data: catalog } = useQuery({
    ...ocrLanguageCatalogQuery(),
    enabled: ownBackend,
  });

  useEffect(() => {
    if (error) {
      console.error("[LanguagePicker] Fetch failed with error:", error);
    }
  }, [error]);

  const installedLanguages = useMemo(
    () => [...new Set(languages ?? [])],
    [languages],
  );
  const installable = useMemo(
    () => (ownBackend && catalog?.canInstall ? catalog.installable : []),
    [ownBackend, catalog],
  );

  const displayNames = useMemo(
    () =>
      typeof Intl.DisplayNames !== "undefined" && i18n.language
        ? new Intl.DisplayNames([i18n.language], { type: "language" })
        : null,
    [i18n.language],
  );

  const displayName = useCallback(
    (lang: string) => {
      const langKey = `lang.${lang}`;
      const translatedFromKey = t(langKey);
      const hasKeyTranslation = translatedFromKey !== langKey;
      const intlTranslatedName = displayNames
        ? getBrowserLanguagesForOcr(lang)
            .map((code) => displayNames.of(code))
            .find((name): name is string => Boolean(name))
        : null;
      return (
        (hasKeyTranslation ? translatedFromKey : null) ||
        intlTranslatedName ||
        t(`ocr.languages.${lang}`, getOcrDisplayName(lang))
      );
    },
    [displayNames, t],
  );

  const suggested = useMemo(
    () => getAutoOcrLanguage(i18n.language),
    [i18n.language],
  );

  // Every reader of the installed list (Automate included) sees a newly added language.
  const applyCatalog = useCallback(
    (next: OcrLanguageCatalog) => {
      queryClient.setQueryData(ocrLanguageCatalogQuery().queryKey, next);
      queryClient.setQueryData(
        ocrLanguagesQuery(languagesEndpoint).queryKey,
        next.installed,
      );
    },
    [queryClient, languagesEndpoint],
  );

  const install = useCallback(
    async (code: string) => {
      setInstalling((current) => [...current, code]);
      setInstallError(null);
      try {
        const { data } = await apiClient.post<OcrLanguageCatalog>(
          `${OCR_LANGUAGE_CATALOG_ENDPOINT}/${encodeURIComponent(code)}`,
          undefined,
          { timeout: 0, endpointName: OCR_ENDPOINT_NAME },
        );
        applyCatalog(data);
        if (data.installed.includes(code) && !valueRef.current.includes(code)) {
          onChange([...valueRef.current, code]);
        }
      } catch (error) {
        setInstallError(
          t(
            "ocr.languagePicker.installFailed",
            "Couldn't add {{language}}: {{reason}}",
            { language: displayName(code), reason: extractErrorMessage(error) },
          ),
        );
      } finally {
        setInstalling((current) => current.filter((c) => c !== code));
      }
    },
    [applyCatalog, displayName, onChange, t],
  );

  const installedItems: DropdownItem[] = useMemo(
    () =>
      installedLanguages
        .map((lang) => ({ value: lang, name: displayName(lang) }))
        .sort((a, b) => a.name.localeCompare(b.name, i18n.language)),
    [installedLanguages, displayName, i18n.language],
  );

  const sortedInstallable = useMemo(
    () =>
      installable
        .map((language) => ({ language, name: displayName(language.code) }))
        .sort(
          (a, b) =>
            Number(suggested.includes(b.language.code)) -
              Number(suggested.includes(a.language.code)) ||
            a.name.localeCompare(b.name, i18n.language),
        ),
    [installable, displayName, suggested, i18n.language],
  );

  const installableItems: DropdownItem[] = sortedInstallable.map(
    ({ language, name }) => ({
      value: language.code,
      name: t("ocr.languagePicker.installableName", "{{language}} ({{size}})", {
        language: name,
        size: formatFileSize(language.sizeBytes),
      }),
      disabled: installing.includes(language.code),
      leftSection: installing.includes(language.code) ? (
        <Loader size={14} />
      ) : (
        <Icon
          name={language.source === "SYSTEM" ? "hard-drive" : "download"}
          size="1rem"
          title={
            language.source === "SYSTEM"
              ? t(
                  "ocr.languagePicker.fromThisComputer",
                  "Copied from Tesseract on this computer",
                )
              : t("ocr.languagePicker.downloads", "Downloads when picked")
          }
        />
      ),
    }),
  );

  // Only a language the user just picked is installed; anything already in the selection
  // (a saved automation may name languages this machine lacks) is passed through untouched.
  const handleChange = (next: string[]) => {
    const installedSet = new Set(installedLanguages);
    const picked = (code: string) =>
      !value.includes(code) && !installedSet.has(code);
    onChange(next.filter((code) => !picked(code)));
    next
      .filter((code) => picked(code) && !installing.includes(code))
      .forEach((code) => void install(code));
  };

  // Auto-fill OCR language based on browser language when languages are loaded
  useEffect(() => {
    const shouldAutoFillLanguage =
      autoFillFromBrowserLanguage &&
      !isLoadingLanguages &&
      installedLanguages.length > 0 &&
      !hasAutoFilled &&
      value.length === 0;

    if (shouldAutoFillLanguage) {
      const matchingLanguage = getAutoOcrLanguage(i18n.language).find((code) =>
        installedLanguages.includes(code),
      );
      if (matchingLanguage) {
        onChange([matchingLanguage]);
      }
      setHasAutoFilled(true);
    }
  }, [
    autoFillFromBrowserLanguage,
    isLoadingLanguages,
    installedLanguages,
    hasAutoFilled,
    value.length,
    i18n.language,
    onChange,
  ]);

  if (isLoadingLanguages) {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <Loader size="xs" />
        <Text size="sm">
          {t("ocr.languagePicker.loading", "Loading available languages...")}
        </Text>
      </div>
    );
  }

  const footer =
    installableItems.length > 0 ? (
      <Text size="xs" c="dimmed" className="text-center">
        {t(
          "ocr.languagePicker.installHint",
          "Languages showing a size are added when you pick them.",
        )}
      </Text>
    ) : (
      <div className="flex flex-col items-center gap-1 text-center">
        <Text size="xs" c="dimmed" className="text-center">
          {t(
            "ocr.languagePicker.additionalLanguages",
            "Looking for additional languages?",
          )}
        </Text>
        <Text
          size="xs"
          style={{
            color: "var(--c-accent-text)",
            cursor: "pointer",
            textDecoration: "underline",
            textAlign: "center",
          }}
          onClick={() =>
            window.open(
              "https://docs.stirlingpdf.com/Configuration/OCR",
              "_blank",
            )
          }
        >
          {t("ocr.languagePicker.viewSetupGuide", "View setup guide →")}
        </Text>
      </div>
    );

  return (
    <>
      <DropdownListWithFooter
        value={value}
        onChange={(newValue) => handleChange(newValue as string[])}
        items={[...installedItems, ...installableItems]}
        placeholder={resolvedPlaceholder}
        disabled={disabled}
        label={label}
        footer={footer}
        multiSelect={true}
        maxHeight={300}
        searchable={true}
      />
      {installError && (
        <Text role="alert" size="xs" c="var(--c-danger)" mt={4}>
          {installError}
        </Text>
      )}
    </>
  );
};

export default LanguagePicker;
