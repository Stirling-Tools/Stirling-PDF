package stirling.software.proprietary.service;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

import org.springframework.stereotype.Component;

import stirling.software.proprietary.model.api.ai.create.AiDocument;

/**
 * Renders an {@link AiDocument} to HTML. Hand-built (the template was a single fixed Jinja
 * document); user-supplied strings are HTML-escaped exactly as the template's autoescape did.
 */
@Component
public class AiDocumentHtmlRenderer {

    private static final Pattern SAFE_COLOR = Pattern.compile("^#[0-9a-fA-F]{6}$");

    private static final String HEAD =
"""
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<style>
  :root {
    --color-bg: #ffffff;
    --color-primary: #1e3a5f;
    --color-subtitle: #475569;
    --color-ref: #6b7280;
    --color-label: #374151;
    --color-body: #1a1a1a;
    --color-border-light: #e2e8f0;
    --color-border-heading: #cbd5e1;
    --font-body: "Helvetica Neue", Arial, sans-serif;
    --font-size-base: 10pt;
  }

  @page {
    size: A4;
    margin: 20mm;
  }

  * { box-sizing: border-box; margin: 0; padding: 0; }

  body {
    font-family: var(--font-body);
    font-size: var(--font-size-base);
    line-height: 1.5;
    color: var(--color-body);
    background: var(--color-bg);
  }
  .doc-header {
    margin-bottom: 20pt;
    padding-bottom: 10pt;
    border-bottom: 2pt solid var(--color-primary);
  }
  .doc-title {
    font-size: 20pt;
    font-weight: 700;
    color: var(--color-primary);
    line-height: 1.2;
  }
  .doc-subtitle {
    font-size: 11pt;
    color: var(--color-subtitle);
    margin-top: 3pt;
  }
  .doc-reference {
    font-size: 9pt;
    color: var(--color-ref);
    margin-top: 4pt;
  }
  section {
    margin-bottom: 16pt;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  section.line-items-section {
    page-break-inside: auto;
    break-inside: auto;
  }
  section h2 {
    font-size: 11pt;
    font-weight: 700;
    color: var(--color-primary);
    border-bottom: 0.5pt solid var(--color-border-heading);
    padding-bottom: 3pt;
    margin-bottom: 8pt;
  }
  .text-body p {
    margin-bottom: 6pt;
  }
  .text-body p:last-child {
    margin-bottom: 0;
  }
  .kv-table {
    width: 100%;
    border-collapse: collapse;
  }
  .kv-table td {
    padding: 3pt 0;
    vertical-align: top;
  }
  .kv-table td.kv-label {
    font-weight: 600;
    color: var(--color-label);
    width: 36%;
    padding-right: 10pt;
  }
  .kv-table td.kv-value {
    color: var(--color-body);
  }
  .line-items-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 9.5pt;
  }
  .line-items-table thead tr {
    background-color: var(--color-primary);
    color: #ffffff;
  }
  .line-items-table thead th {
    padding: 5pt 8pt;
    text-align: left;
    font-weight: 600;
  }
  .line-items-table thead th:not(:first-child) {
    text-align: right;
  }
  .line-items-table tbody td {
    padding: 4pt 8pt;
    border-bottom: 0.5pt solid var(--color-border-light);
    vertical-align: top;
  }
  .line-items-table tbody td:not(:first-child) {
    text-align: right;
  }
  .line-items-table tbody tr:last-child td {
    border-bottom: none;
  }
  .line-items-table tbody tr {
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .line-items-table tr.total-row td {
    padding: 5pt 8pt;
    font-weight: 700;
    border-top: 1pt solid var(--color-primary);
  }
  .line-items-table tr.total-row td:not(:first-child) {
    text-align: right;
  }
  .bullet-list {
    padding-left: 14pt;
  }
  .bullet-list li {
    margin-bottom: 3pt;
  }
  .bullet-list li:last-child {
    margin-bottom: 0;
  }
  .signature-grid {
    width: 100%;
    margin-top: 8pt;
  }
  .signatory {
    display: inline-block;
    width: 44%;
    margin-right: 5%;
    margin-bottom: 8pt;
    vertical-align: top;
  }
  .sig-line {
    border-bottom: 1pt solid var(--color-label);
    height: 28pt;
    margin-bottom: 4pt;
  }
  .sig-name {
    font-size: 9pt;
    color: var(--color-label);
  }
</style>
    """;

    public String render(AiDocument doc) {
        StringBuilder html = new StringBuilder(HEAD);
        appendStyleOverrides(html, doc.getStyle());
        html.append("</head>\n<body>\n\n<div class=\"doc-header\">\n");
        html.append("  <div class=\"doc-title\">")
                .append(escape(doc.getTitle()))
                .append("</div>\n");
        if (truthy(doc.getSubtitle())) {
            html.append("  <div class=\"doc-subtitle\">")
                    .append(escape(doc.getSubtitle()))
                    .append("</div>\n");
        }
        if (truthy(doc.getReferenceNumber())) {
            html.append("  <div class=\"doc-reference\">")
                    .append(escape(doc.getReferenceNumber()))
                    .append("</div>\n");
        }
        html.append("</div>\n");
        if (doc.getSections() != null) {
            for (AiDocument.Section section : doc.getSections()) {
                if (section != null && section.getType() != null) {
                    appendSection(html, section);
                }
            }
        }
        html.append("\n</body>\n</html>\n");
        return html.toString();
    }

    private static void appendStyleOverrides(StringBuilder html, AiDocument.Style style) {
        if (style == null) {
            return;
        }
        String primary = safeColor(style.getPrimaryColor());
        String background = safeColor(style.getBackgroundColor());
        String body = safeColor(style.getBodyTextColor());
        if (primary == null && background == null && body == null) {
            return;
        }
        html.append("<style>\n  :root {\n");
        if (primary != null) {
            html.append("    --color-primary: ").append(primary).append(";\n");
        }
        if (background != null) {
            html.append("    --color-bg: ").append(background).append(";\n");
        }
        if (body != null) {
            html.append("    --color-body: ").append(body).append(";\n");
            html.append("    --color-label: ").append(body).append(";\n");
        }
        html.append("  }\n</style>\n");
    }

    private static void appendSection(StringBuilder html, AiDocument.Section section) {
        switch (section.getType()) {
            case "text" -> {
                html.append("<section>\n");
                appendHeading(html, section);
                html.append("<div class=\"text-body\">\n");
                for (String paragraph : paragraphs(section.getBody())) {
                    html.append("<p>").append(escape(paragraph)).append("</p>\n");
                }
                html.append("</div>\n</section>\n");
            }
            case "key_value" -> {
                html.append("<section>\n");
                appendHeading(html, section);
                html.append("<table class=\"kv-table\">\n    <tbody>\n");
                if (section.getPairs() != null) {
                    for (List<String> pair : section.getPairs()) {
                        html.append("      <tr>\n");
                        html.append("        <td class=\"kv-label\">")
                                .append(escape(pair.isEmpty() ? "" : pair.get(0)))
                                .append("</td>\n");
                        html.append("        <td class=\"kv-value\">")
                                .append(escape(pair.size() < 2 ? "" : pair.get(1)))
                                .append("</td>\n");
                        html.append("      </tr>\n");
                    }
                }
                html.append("    </tbody>\n  </table>\n</section>\n");
            }
            case "line_items" -> {
                html.append("<section class=\"line-items-section\">\n");
                appendHeading(html, section);
                html.append("<table class=\"line-items-table\">\n    <thead>\n      <tr>\n");
                for (String column : orEmpty(section.getColumns())) {
                    html.append("        <th>").append(escape(column)).append("</th>\n");
                }
                html.append("      </tr>\n    </thead>\n    <tbody>\n");
                for (List<String> row : orEmptyRows(section.getRows())) {
                    html.append("      <tr>\n");
                    for (String cell : row) {
                        html.append("        <td>").append(escape(cell)).append("</td>\n");
                    }
                    html.append("      </tr>\n");
                }
                List<String> totalRow = section.getTotalRow();
                if (totalRow != null && !totalRow.isEmpty()) {
                    html.append("      <tr class=\"total-row\">\n");
                    for (String cell : totalRow) {
                        html.append("        <td>").append(escape(cell)).append("</td>\n");
                    }
                    html.append("      </tr>\n");
                }
                html.append("    </tbody>\n  </table>\n</section>\n");
            }
            case "bullet_list" -> {
                html.append("<section>\n");
                appendHeading(html, section);
                html.append("<ul class=\"bullet-list\">\n");
                for (String item : orEmpty(section.getItems())) {
                    html.append("  <li>").append(escape(item)).append("</li>\n");
                }
                html.append("</ul>\n</section>\n");
            }
            case "signature" -> {
                html.append("<section>\n");
                appendHeading(html, section);
                html.append("<div class=\"signature-grid\">\n");
                for (String signatory : orEmpty(section.getSignatories())) {
                    html.append("  <div class=\"signatory\">\n");
                    html.append("    <div class=\"sig-line\"></div>\n");
                    html.append("    <div class=\"sig-name\">")
                            .append(escape(signatory))
                            .append("</div>\n");
                    html.append("  </div>\n");
                }
                html.append("</div>\n</section>\n");
            }
            default -> {}
        }
    }

    private static void appendHeading(StringBuilder html, AiDocument.Section section) {
        if (truthy(section.getHeading())) {
            html.append("  <h2>").append(escape(section.getHeading())).append("</h2>\n");
        }
    }

    private static boolean truthy(String value) {
        return value != null && !value.isEmpty();
    }

    // Same entity set Jinja's autoescape produced for the old template (& < > " ').
    private static String escape(String value) {
        if (value == null) {
            return "";
        }
        StringBuilder out = new StringBuilder(value.length());
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '&' -> out.append("&amp;");
                case '<' -> out.append("&lt;");
                case '>' -> out.append("&gt;");
                case '"' -> out.append("&#34;");
                case '\'' -> out.append("&#39;");
                default -> out.append(c);
            }
        }
        return out.toString();
    }

    private static List<String> paragraphs(String body) {
        String text = body == null ? "" : body;
        List<String> out = new ArrayList<>();
        for (String paragraph : text.split("\n\n")) {
            out.add(paragraph.replace("\n", " "));
        }
        return out;
    }

    private static List<List<String>> orEmptyRows(List<List<String>> rows) {
        return rows == null ? List.of() : rows;
    }

    private static List<String> orEmpty(List<String> values) {
        return values == null ? List.of() : values;
    }

    private static String safeColor(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return SAFE_COLOR.matcher(trimmed).matches() ? trimmed : null;
    }
}
