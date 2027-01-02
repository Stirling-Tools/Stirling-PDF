/** The first image file a paste carries, if any. */
export function pastedImageFile(data: DataTransfer | null): File | undefined {
  return Array.from(data?.files ?? []).find((file) =>
    file.type.startsWith("image/"),
  );
}
