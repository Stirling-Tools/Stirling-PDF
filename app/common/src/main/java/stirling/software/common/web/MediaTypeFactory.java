package stirling.software.common.web;

import java.net.URLConnection;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;

/** Media type for a file name, from its extension. */
public final class MediaTypeFactory {

    private static final Map<String, String> EXTRA =
            Map.ofEntries(
                    Map.entry("pdf", "application/pdf"),
                    Map.entry("json", "application/json"),
                    Map.entry("js", "text/javascript"),
                    Map.entry("mjs", "text/javascript"),
                    Map.entry("css", "text/css"),
                    Map.entry("svg", "image/svg+xml"),
                    Map.entry("webp", "image/webp"),
                    Map.entry("avif", "image/avif"),
                    Map.entry("woff", "font/woff"),
                    Map.entry("woff2", "font/woff2"),
                    Map.entry("ttf", "font/ttf"),
                    Map.entry("otf", "font/otf"),
                    Map.entry("wasm", "application/wasm"),
                    Map.entry("md", "text/markdown"),
                    Map.entry("csv", "text/csv"),
                    Map.entry("zip", "application/zip"),
                    Map.entry(
                            "docx",
                            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
                    Map.entry(
                            "xlsx",
                            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
                    Map.entry(
                            "pptx",
                            "application/vnd.openxmlformats-officedocument.presentationml.presentation"),
                    Map.entry("doc", "application/msword"),
                    Map.entry("xls", "application/vnd.ms-excel"),
                    Map.entry("ppt", "application/vnd.ms-powerpoint"),
                    Map.entry("odt", "application/vnd.oasis.opendocument.text"),
                    Map.entry("ods", "application/vnd.oasis.opendocument.spreadsheet"),
                    Map.entry("odp", "application/vnd.oasis.opendocument.presentation"),
                    Map.entry("epub", "application/epub+zip"),
                    Map.entry("eml", "message/rfc822"),
                    Map.entry("html", "text/html"),
                    Map.entry("htm", "text/html"),
                    Map.entry("txt", "text/plain"),
                    Map.entry("xml", "application/xml"),
                    Map.entry("png", "image/png"),
                    Map.entry("jpg", "image/jpeg"),
                    Map.entry("jpeg", "image/jpeg"),
                    Map.entry("gif", "image/gif"),
                    Map.entry("tif", "image/tiff"),
                    Map.entry("tiff", "image/tiff"),
                    Map.entry("bmp", "image/bmp"),
                    Map.entry("ico", "image/vnd.microsoft.icon"),
                    Map.entry("jxl", "image/jxl"),
                    Map.entry("heic", "image/heic"),
                    Map.entry("webmanifest", "application/manifest+json"));

    private MediaTypeFactory() {}

    public static Optional<MediaType> getMediaType(String filename) {
        if (filename == null) {
            return Optional.empty();
        }
        int dot = filename.lastIndexOf('.');
        String ext = dot < 0 ? "" : filename.substring(dot + 1).toLowerCase(Locale.ROOT);
        String type = EXTRA.get(ext);
        if (type == null) {
            type = URLConnection.guessContentTypeFromName(filename);
        }
        return type == null ? Optional.empty() : Optional.of(MediaType.parseMediaType(type));
    }

    public static Optional<MediaType> getMediaType(stirling.software.common.io.Resource resource) {
        return resource == null ? Optional.empty() : getMediaType(resource.getFilename());
    }
}
