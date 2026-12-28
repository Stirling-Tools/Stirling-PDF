import type JSZip from "jszip";
import { decodeText } from "@editor/components/viewer/nonpdf/readTextFile";
import { imageMimeType } from "@editor/components/viewer/nonpdf/imagePages";
import { detectFileExtension } from "@editor/utils/fileUtils";

const ASSET_MIME_TYPES: Record<string, string> = {
  css: "text/css",
  js: "text/javascript",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
};

/** The entry a relative reference points at; null for anything outside the package. */
export function resolveEntryPath(
  from: string,
  reference: string,
): string | null {
  if (/^([a-z][a-z\d+.-]*:|\/\/|#)/i.test(reference) || !reference) return null;
  const base = "https://package.invalid/";
  try {
    const url = new URL(reference, base + encodeURI(from));
    return url.href.startsWith(base)
      ? decodeURIComponent(url.pathname.slice(1))
      : null;
  } catch {
    return null;
  }
}

/**
 * A page from a ZIP with its images, styles, scripts and fonts embedded as data
 * URLs. The preview frame has an opaque origin, so it cannot load blob URLs
 * made by the app.
 */
export async function inlineHtmlAssets(
  zip: JSZip,
  path: string,
): Promise<string> {
  const toDataUrl = async (from: string, reference: string) => {
    const target = resolveEntryPath(from, reference);
    const entry = target ? zip.file(target) : null;
    if (!target || !entry) return null;
    const type =
      imageMimeType(target) ??
      ASSET_MIME_TYPES[detectFileExtension(target)] ??
      "application/octet-stream";
    return `data:${type};base64,${await entry.async("base64")}`;
  };

  const inlineCss = async (css: string, from: string) => {
    let result = "";
    let end = 0;
    for (const match of css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) {
      const dataUrl = await toDataUrl(from, match[2]);
      result += css.slice(end, match.index);
      result += dataUrl ? `url("${dataUrl}")` : match[0];
      end = match.index + match[0].length;
    }
    return result + css.slice(end);
  };

  const source = zip.file(path);
  if (!source) throw new Error(`${path} is not in the archive`);
  const page = new DOMParser().parseFromString(
    decodeText(await source.async("uint8array")),
    "text/html",
  );

  for (const link of page.querySelectorAll('link[rel~="stylesheet"][href]')) {
    const target = resolveEntryPath(path, link.getAttribute("href") ?? "");
    const entry = target ? zip.file(target) : null;
    if (!target || !entry) continue;
    const style = page.createElement("style");
    const css = decodeText(await entry.async("uint8array"));
    style.textContent = await inlineCss(css, target);
    link.replaceWith(style);
  }
  for (const style of page.querySelectorAll("style")) {
    style.textContent = await inlineCss(style.textContent ?? "", path);
  }
  for (const element of page.querySelectorAll("img[src], script[src]")) {
    const dataUrl = await toDataUrl(path, element.getAttribute("src") ?? "");
    if (dataUrl) element.setAttribute("src", dataUrl);
  }
  return `<!DOCTYPE html>${page.documentElement.outerHTML}`;
}
