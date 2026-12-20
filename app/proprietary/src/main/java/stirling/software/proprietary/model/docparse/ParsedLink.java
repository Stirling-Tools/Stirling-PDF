package stirling.software.proprietary.model.docparse;

/** One inline Markdown link preserved from a parsed block. */
public record ParsedLink(String text, String url) {}
