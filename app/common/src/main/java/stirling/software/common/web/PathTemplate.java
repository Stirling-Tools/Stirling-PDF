package stirling.software.common.web;

import java.util.Comparator;
import java.util.regex.Pattern;

/**
 * A JAX-RS style path template ({@code /a/{id}}, {@code /a/{rest: .*}}) or Ant-style wildcard
 * ({@code *}, {@code **}), compiled to a regex.
 */
public final class PathTemplate {

    /** Fewer variables and wildcards first, then longer literal text first. */
    public static final Comparator<PathTemplate> SPECIFICITY_COMPARATOR =
            Comparator.comparingInt((PathTemplate t) -> t.wildcards)
                    .thenComparingInt(t -> t.variables)
                    .thenComparing(
                            Comparator.comparingInt((PathTemplate t) -> t.literalLength)
                                    .reversed());

    private final String template;
    private final Pattern regex;
    private final int variables;
    private final int wildcards;
    private final int literalLength;

    private PathTemplate(String template) {
        this.template = template;
        StringBuilder out = new StringBuilder("^");
        int vars = 0;
        int wild = 0;
        int literal = 0;
        for (int i = 0; i < template.length(); ) {
            char c = template.charAt(i);
            if (c == '{') {
                int depth = 1;
                int j = i + 1;
                while (j < template.length() && depth > 0) {
                    char d = template.charAt(j);
                    if (d == '{') depth++;
                    else if (d == '}') depth--;
                    j++;
                }
                String body = template.substring(i + 1, j - 1);
                int colon = body.indexOf(':');
                if (colon >= 0) {
                    out.append('(').append(body.substring(colon + 1).trim()).append(')');
                } else if (body.startsWith("*")) {
                    out.append("(.*)");
                    wild++;
                } else {
                    out.append("([^/]+)");
                }
                vars++;
                i = j;
            } else if (c == '*') {
                if (i + 1 < template.length() && template.charAt(i + 1) == '*') {
                    out.append(".*");
                    i += 2;
                } else {
                    out.append("[^/]*");
                    i++;
                }
                wild++;
            } else {
                out.append(Pattern.quote(String.valueOf(c)));
                literal++;
                i++;
            }
        }
        this.regex = Pattern.compile(out.append('$').toString());
        this.variables = vars;
        this.wildcards = wild;
        this.literalLength = literal;
    }

    public static PathTemplate parse(String template) {
        return new PathTemplate(template);
    }

    public static boolean hasPattern(String path) {
        return path.indexOf('{') >= 0 || path.indexOf('*') >= 0 || path.indexOf('?') >= 0;
    }

    public boolean matches(String path) {
        return regex.matcher(path).matches();
    }

    public String getTemplate() {
        return template;
    }

    @Override
    public String toString() {
        return template;
    }
}
