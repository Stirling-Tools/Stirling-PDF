import { BackendModule, ReadCallback } from "i18next";
import { parse } from "smol-toml";

type TranslationTree = { [key: string]: unknown };

const PLURAL_OTHER_SUFFIX = "_other";

/**
 * Adds every plural form the language needs but the file lacks (Arabic's
 * zero/two/few/many, Russian's few/many), copied from the same key's `_other`.
 * Without them i18next falls back to English for those counts; the language's
 * own plural reads better even where its grammar wants a different form.
 * Forms the file does have are never touched. Mutates `tree`.
 */
export function fillMissingPluralForms(
  tree: TranslationTree,
  language: string,
): void {
  let categories: string[];
  try {
    categories = new Intl.PluralRules(language).resolvedOptions()
      .pluralCategories;
  } catch {
    return;
  }
  fillTree(tree, categories);
}

function fillTree(tree: TranslationTree, categories: string[]): void {
  for (const [key, value] of Object.entries(tree)) {
    if (value !== null && typeof value === "object") {
      fillTree(value as TranslationTree, categories);
    } else if (typeof value === "string" && key.endsWith(PLURAL_OTHER_SUFFIX)) {
      const base = key.slice(0, -PLURAL_OTHER_SUFFIX.length);
      for (const category of categories) {
        tree[`${base}_${category}`] ??= value;
      }
    }
  }
}

/**
 * i18next backend that loads TOML translation files over HTTP. Shared by the
 * editor and portal so both apps consume the same locale format and the same
 * Crowdin-managed `public/locales/{lng}/{ns}.toml` layout.
 */
export interface TomlBackendOptions {
  loadPath: string | ((lngs: string[], namespaces: string[]) => string);
}

class TomlBackend implements BackendModule<TomlBackendOptions> {
  static type = "backend" as const;
  type = "backend" as const;

  constructor(services?: unknown, options?: TomlBackendOptions) {
    this.init(services, options);
  }

  init(_services?: unknown, options?: TomlBackendOptions): void {
    this.options = options;
  }

  read(language: string, namespace: string, callback: ReadCallback): void {
    const loadPath = this.options?.loadPath;

    if (!loadPath) {
      callback(new Error("loadPath is not configured"), null);
      return;
    }

    const url =
      typeof loadPath === "function"
        ? loadPath([language], [namespace])
        : loadPath.replace("{{lng}}", language).replace("{{ns}}", namespace);

    fetch(url)
      .then((response) => {
        if (!response.ok) {
          throw new Error(
            `Failed to load translation file: ${url} (${response.status})`,
          );
        }
        return response.text();
      })
      .then((tomlContent) => {
        const parsed = parse(tomlContent);
        fillMissingPluralForms(parsed, language);
        callback(null, parsed);
      })
      .catch((error) => {
        callback(error, null);
      });
  }

  private options?: TomlBackendOptions;
}

export default TomlBackend;
