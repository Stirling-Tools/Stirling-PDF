export function supportedFormatsToDialogFilter(supportedFormats: string[]) {
  const base = [
    ...new Set(
      supportedFormats
        .map((format) => format.replace(/^\./, "").toLowerCase())
        .filter(Boolean),
    ),
  ];
  if (!base.length) return undefined;
  const extensions = new Set<string>();
  for (const extension of base) {
    extensions.add(extension);
    extensions.add(extension.toUpperCase());
  }
  extensions.add("zip");
  return [
    { name: "Documents", extensions: [...extensions] },
    { name: "All files", extensions: ["*"] },
  ];
}

export function getDocumentFileDialogFilter() {
  return [
    {
      name: "Documents",
      extensions: [
        "pdf",
        "jpg",
        "jpeg",
        "png",
        "gif",
        "tiff",
        "bmp",
        "svg",
        "html",
        "zip",
      ],
    },
  ];
}
