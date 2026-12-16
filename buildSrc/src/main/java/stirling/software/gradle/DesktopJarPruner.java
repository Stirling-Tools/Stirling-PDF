package stirling.software.gradle;

import java.io.BufferedOutputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/**
 * Writes a desktop (core flavour) Spring Boot jar with unreachable dependency classes and unused
 * resources removed.
 *
 * <p>The desktop jar is the backend-only core build: no proprietary module and no embedded
 * frontend. Class reachability is computed from the application classes, service/factory metadata,
 * and all constant-pool references and reflection-like string literals. Only a reviewed allowlist
 * of dependency jars is pruned. Jars whose lookup is class-name-convention based rather than
 * reference based (XMLBeans generated {@code *Impl} classes, BouncyCastle's {@code $Mappings}
 * providers, JAXB, Spring, logging, and native-backed libraries) are intentionally excluded.
 *
 * <p>Requires {@code DISABLE_ADDITIONAL_FEATURES=true}; the proprietary module references classes
 * (for example Bucket4j distributed state) that the desktop core jar can otherwise dead-strip.
 */
public final class DesktopJarPruner {

    private static final int META_MAX_BYTES = 4_000_000;
    private static final Pattern SIGNATURE_FILE =
            Pattern.compile("^META-INF/[^/]+\\.(SF|RSA|DSA|EC)$", Pattern.CASE_INSENSITIVE);
    private static final Pattern TOKEN =
            Pattern.compile("[A-Za-z_$][A-Za-z0-9_$]*(?:[./][A-Za-z0-9_$]+)+");
    private static final Pattern DESCRIPTOR_REF = Pattern.compile("L([A-Za-z0-9_$./]+);");
    private static final Pattern MANIFEST_CLASS =
            Pattern.compile(
                    "(?i)^(Main-Class|Premain-Class|Agent-Class|Launcher-Agent-Class|Start-Class)\\s*:\\s*(.+)$");

    private static final String[] PRUNED_JAR_PREFIXES = {
        "commons-math3-",
        "guava-",
        "commons-compress-",
        "commons-collections4-",
        "commons-lang3-",
        "bucket4j_jdk17-core-",
        "commons-io-",
        "preflight-",
        "commons-codec-",
        "commons-text-",
        "opencsv-",
        "httpclient-",
        "httpcore-",
        "telegrambots-meta-",
        "stax-utils-"
    };

    private DesktopJarPruner() {}

    public static final class Result {
        public final int prunedClassEntries;
        public final int rewrittenJars;
        public final int droppedJars;

        Result(int prunedClassEntries, int rewrittenJars, int droppedJars) {
            this.prunedClassEntries = prunedClassEntries;
            this.rewrittenJars = rewrittenJars;
            this.droppedJars = droppedJars;
        }
    }

    private static final class ClassInfo {
        final String name;
        final String origin;
        final Set<String> refs = new HashSet<>();
        final Set<String> literals = new HashSet<>();
        boolean multiOrigin;
        boolean versioned;

        ClassInfo(String name, String origin) {
            this.name = name;
            this.origin = origin;
        }
    }

    private static final class MetaText {
        final String origin;
        final String entry;
        final String text;

        MetaText(String origin, String entry, String text) {
            this.origin = origin;
            this.entry = entry;
            this.text = text;
        }
    }

    public static Result prune(File inputJar, File outputJar) throws IOException {
        File parent = outputJar.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs()) {
            throw new IOException("Could not create output directory " + parent);
        }

        Map<String, ClassInfo> classes = new HashMap<>();
        List<MetaText> metaTexts = new ArrayList<>();
        List<String> manifestClassRefs = new ArrayList<>();
        List<Set<String>> moduleRefs = new ArrayList<>();
        Set<String> jarsWithSignatures = new HashSet<>();

        try (ZipFile outer = new ZipFile(inputJar)) {
            Enumeration<? extends ZipEntry> entries = outer.entries();
            while (entries.hasMoreElements()) {
                ZipEntry entry = entries.nextElement();
                if (entry.isDirectory()) {
                    continue;
                }
                String name = entry.getName();
                if (name.startsWith("BOOT-INF/classes/")) {
                    String rel = name.substring("BOOT-INF/classes/".length());
                    if (rel.endsWith(".class")) {
                        byte[] data;
                        try (InputStream in = outer.getInputStream(entry)) {
                            data = in.readAllBytes();
                        }
                        String logical = rel.substring(0, rel.length() - ".class".length());
                        addClass(classes, logical, "classes", data, false);
                    } else if (isMeta("classes", rel)) {
                        byte[] data;
                        try (InputStream in = outer.getInputStream(entry)) {
                            data = readBounded(in, META_MAX_BYTES);
                        }
                        if (data != null) {
                            String text = new String(data, StandardCharsets.UTF_8);
                            if (!text.isBlank()) {
                                metaTexts.add(new MetaText("classes", rel, text));
                            }
                        }
                    }
                } else if (name.startsWith("BOOT-INF/lib/") && name.endsWith(".jar")) {
                    String jarName = name.substring(name.lastIndexOf('/') + 1);
                    byte[] jarBytes;
                    try (InputStream in = outer.getInputStream(entry)) {
                        jarBytes = in.readAllBytes();
                    }
                    scanNestedJar(
                            jarName,
                            jarBytes,
                            classes,
                            metaTexts,
                            manifestClassRefs,
                            moduleRefs,
                            jarsWithSignatures);
                }
            }
        }

        Set<String> metaRootNames = resolveMetaRoots(classes, metaTexts, moduleRefs, manifestClassRefs);
        Map<String, List<String>> innerClasses = buildInnerMap(classes.keySet());
        Set<String> reachable = computeReachable(classes, metaRootNames, innerClasses);
        Set<String> unreachable = new HashSet<>(classes.keySet());
        unreachable.removeAll(reachable);

        int[] counters = new int[3];
        try (ZipFile in = new ZipFile(inputJar);
                ZipOutputStream out =
                        new ZipOutputStream(
                                new BufferedOutputStream(new FileOutputStream(outputJar)))) {
            Enumeration<? extends ZipEntry> entries = in.entries();
            while (entries.hasMoreElements()) {
                ZipEntry entry = entries.nextElement();
                String name = entry.getName();
                byte[] replacement = null;
                boolean drop = false;
                if (name.startsWith("BOOT-INF/lib/") && name.endsWith(".jar")) {
                    String jarName = name.substring(name.lastIndexOf('/') + 1);
                    boolean allowlistJar = isPrunedJar(jarName);
                    if (allowlistJar || jarsWithSignatures.contains(jarName)) {
                        byte[] original;
                        try (InputStream stream = in.getInputStream(entry)) {
                            original = stream.readAllBytes();
                        }
                        byte[] rewritten =
                                rewriteNestedJar(
                                        original, jarName, allowlistJar, unreachable, counters);
                        if (rewritten == null) {
                            drop = true;
                            counters[2]++;
                        } else {
                            replacement = rewritten;
                            counters[1]++;
                        }
                    }
                }
                if (drop) {
                    continue;
                }
                ZipEntry target = new ZipEntry(name);
                if (entry.getTime() != -1) {
                    target.setTime(entry.getTime());
                }
                if (entry.isDirectory()) {
                    target.setMethod(ZipEntry.STORED);
                    target.setSize(0);
                    target.setCompressedSize(0);
                    target.setCrc(0);
                    out.putNextEntry(target);
                    out.closeEntry();
                } else if (replacement != null) {
                    writeBytes(out, target, replacement, entry.getMethod());
                } else {
                    copyEntry(in, entry, target, out);
                }
            }
        }
        return new Result(counters[0], counters[1], counters[2]);
    }

    private static void scanNestedJar(
            String jarName,
            byte[] jarBytes,
            Map<String, ClassInfo> classes,
            List<MetaText> metaTexts,
            List<String> manifestClassRefs,
            List<Set<String>> moduleRefs,
            Set<String> jarsWithSignatures)
            throws IOException {
        try (ZipInputStream in = new ZipInputStream(new ByteArrayInputStream(jarBytes))) {
            ZipEntry entry;
            while ((entry = in.getNextEntry()) != null) {
                String name = entry.getName();
                if (name.endsWith("/")) {
                    continue;
                }
                if (SIGNATURE_FILE.matcher(name).matches()) {
                    jarsWithSignatures.add(jarName);
                    continue;
                }
                if (name.equals("META-INF/MANIFEST.MF")) {
                    byte[] data = in.readAllBytes();
                    String manifest = new String(data, StandardCharsets.UTF_8).replace("\r\n", "\n");
                    for (String line : manifest.split("\n")) {
                        Matcher matcher = MANIFEST_CLASS.matcher(line.trim());
                        if (matcher.matches()) {
                            manifestClassRefs.add(
                                    matcher.group(2).trim().split("\\s+")[0].replace('.', '/'));
                        }
                    }
                    continue;
                }
                if (name.endsWith(".class")) {
                    byte[] data = in.readAllBytes();
                    String logical = name.substring(0, name.length() - ".class".length());
                    boolean versioned = false;
                    if (logical.startsWith("META-INF/versions/")) {
                        int slash = logical.indexOf('/', "META-INF/versions/".length());
                        if (slash > 0) {
                            logical = logical.substring(slash + 1);
                            versioned = true;
                        }
                    }
                    if (logical.equals("module-info")) {
                        ParseResult parsed = parseClass(data);
                        Set<String> refs = new HashSet<>();
                        for (String ref : parsed.refs) {
                            if (ref.contains("/") && !ref.endsWith("/")) {
                                refs.add(ref);
                            }
                        }
                        if (!refs.isEmpty()) {
                            moduleRefs.add(refs);
                        }
                        continue;
                    }
                    addClass(classes, logical, jarName, data, versioned);
                } else if (isMeta(jarName, name)) {
                    byte[] data = readBounded(in, META_MAX_BYTES);
                    if (data != null) {
                        String text = new String(data, StandardCharsets.UTF_8);
                        if (!text.contains("\u0000")) {
                            metaTexts.add(new MetaText(jarName, name, text));
                        }
                    }
                }
            }
        }
    }

    private static void addClass(
            Map<String, ClassInfo> classes,
            String name,
            String origin,
            byte[] data,
            boolean versioned) {
        ClassInfo info = classes.get(name);
        if (info == null) {
            info = new ClassInfo(name, origin);
            classes.put(name, info);
        } else if (!info.origin.equals(origin)) {
            info.multiOrigin = true;
        }
        if (versioned) {
            info.versioned = true;
        }
        ParseResult parsed = parseClass(data);
        info.refs.addAll(parsed.refs);
        info.literals.addAll(parsed.literals);
    }

    private static final class ParseResult {
        final Set<String> refs = new HashSet<>();
        final Set<String> literals = new HashSet<>();
    }

    private static ParseResult parseClass(byte[] data) {
        ParseResult result = new ParseResult();
        if (data.length < 10 || data[0] != (byte) 0xCA || data[1] != (byte) 0xFE) {
            return result;
        }
        int count = u2(data, 8);
        int p = 10;
        String[] utf8 = new String[count];
        int[] classIndexes = new int[Math.max(16, count / 4)];
        int classCount = 0;
        // Growable list of Utf8 indexes referenced by CONSTANT_String entries.
        List<Integer> stringIndexes = new ArrayList<>();
        int i = 1;
        while (i < count) {
            if (p >= data.length) {
                return result;
            }
            int tag = data[p++] & 0xFF;
            switch (tag) {
                case 1:
                    if (p + 2 > data.length) {
                        return result;
                    }
                    int len = u2(data, p);
                    p += 2;
                    if (p + len > data.length) {
                        return result;
                    }
                    utf8[i] = new String(data, p, len, StandardCharsets.UTF_8);
                    p += len;
                    break;
                case 3:
                case 4:
                    p += 4;
                    break;
                case 5:
                case 6:
                    p += 8;
                    i++;
                    break;
                case 7:
                    if (classCount == classIndexes.length) {
                        classIndexes = java.util.Arrays.copyOf(classIndexes, classCount * 2);
                    }
                    classIndexes[classCount++] = u2(data, p);
                    p += 2;
                    break;
                case 8:
                    stringIndexes.add(u2(data, p));
                    p += 2;
                    break;
                case 16:
                case 19:
                case 20:
                    p += 2;
                    break;
                case 9:
                case 10:
                case 11:
                case 12:
                case 17:
                case 18:
                    p += 4;
                    break;
                case 15:
                    p += 3;
                    break;
                default:
                    return result;
            }
            i++;
        }

        for (int k = 0; k < classCount; k++) {
            int idx = classIndexes[k];
            if (idx <= 0 || idx >= utf8.length || utf8[idx] == null) {
                continue;
            }
            String value = utf8[idx];
            if (value.startsWith("[")) {
                Matcher matcher = Pattern.compile("^\\[+L([^;]+);$").matcher(value);
                if (matcher.matches()) {
                    result.refs.add(matcher.group(1));
                }
            } else {
                result.refs.add(value);
            }
        }
        for (Integer idx : stringIndexes) {
            if (idx != null && idx > 0 && idx < utf8.length && utf8[idx] != null) {
                addTokens(utf8[idx], result.literals);
            }
        }
        for (String value : utf8) {
            if (value == null) {
                continue;
            }
            boolean hasL = value.indexOf('L') >= 0;
            boolean hasSemi = value.indexOf(';') >= 0;
            if (hasL && hasSemi) {
                Matcher matcher = DESCRIPTOR_REF.matcher(value);
                while (matcher.find()) {
                    result.refs.add(matcher.group(1).replace('.', '/'));
                }
            }
            if ((value.indexOf('.') >= 0 || value.indexOf('/') >= 0) && !(hasL && hasSemi)) {
                addTokens(value, result.literals);
            }
        }
        return result;
    }

    private static void addTokens(String text, Set<String> out) {
        if (text.indexOf('.') < 0 && text.indexOf('/') < 0) {
            return;
        }
        Matcher matcher = TOKEN.matcher(text);
        while (matcher.find()) {
            out.add(matcher.group());
        }
    }

    private static Set<String> resolveMetaRoots(
            Map<String, ClassInfo> classes,
            List<MetaText> metaTexts,
            List<Set<String>> moduleRefs,
            List<String> manifestClassRefs) {
        Map<String, List<String>> dottedMap = new HashMap<>();
        Map<String, List<String>> slashMap = new HashMap<>();
        buildLookupMaps(classes.keySet(), dottedMap, slashMap);

        Set<String> roots = new HashSet<>();
        for (MetaText meta : metaTexts) {
            if (meta.entry.startsWith("META-INF/services/")) {
                for (String rawLine : meta.text.split("\\R")) {
                    String line = rawLine;
                    int hash = line.indexOf('#');
                    if (hash >= 0) {
                        line = line.substring(0, hash);
                    }
                    line = line.trim();
                    if (!line.isEmpty()) {
                        String candidate = line.replace('.', '/');
                        if (classes.containsKey(candidate)) {
                            roots.add(candidate);
                        }
                    }
                }
                continue;
            }
            addLookupTokens(meta.text, dottedMap, slashMap, roots);
            if (meta.entry.startsWith("META-INF/spring") || meta.entry.contains("imports")) {
                for (String rawLine : meta.text.split("\\R")) {
                    String line = rawLine.trim();
                    if (line.endsWith("\\")) {
                        line = line.substring(0, line.length() - 1).trim();
                    }
                    if (line.isEmpty()) {
                        continue;
                    }
                    for (String part : line.split("[=,]")) {
                        String candidate = part.trim().replace('.', '/');
                        if (classes.containsKey(candidate)) {
                            roots.add(candidate);
                        }
                    }
                }
            }
        }
        for (Set<String> refs : moduleRefs) {
            for (String ref : refs) {
                if (classes.containsKey(ref)) {
                    roots.add(ref);
                }
            }
        }
        for (String ref : manifestClassRefs) {
            if (classes.containsKey(ref)) {
                roots.add(ref);
            }
        }
        return roots;
    }

    private static Set<String> computeReachable(
            Map<String, ClassInfo> classes,
            Set<String> metaRootNames,
            Map<String, List<String>> innerClasses) {
        Map<String, List<String>> dottedMap = new HashMap<>();
        Map<String, List<String>> slashMap = new HashMap<>();
        buildLookupMaps(classes.keySet(), dottedMap, slashMap);

        Set<String> reachable = new HashSet<>();
        for (ClassInfo info : classes.values()) {
            if (info.origin.equals("classes")
                    || info.name.startsWith("stirling/software/SPDF/")
                    || info.name.startsWith("stirling/software/common/")
                    || metaRootNames.contains(info.name)
                    || info.multiOrigin
                    || info.versioned
                    || info.name.endsWith("package-info")) {
                reachable.add(info.name);
            }
        }
        Deque<String> queue = new ArrayDeque<>(reachable);
        while (!queue.isEmpty()) {
            String name = queue.removeFirst();
            ClassInfo info = classes.get(name);
            if (info == null) {
                continue;
            }
            for (String ref : info.refs) {
                if (classes.containsKey(ref) && reachable.add(ref)) {
                    queue.addLast(ref);
                }
            }
            for (String token : info.literals) {
                if (token.indexOf('.') >= 0) {
                    List<String> matches = dottedMap.get(token);
                    if (matches != null) {
                        for (String match : matches) {
                            if (reachable.add(match)) {
                                queue.addLast(match);
                            }
                        }
                    }
                }
                if (token.indexOf('/') >= 0) {
                    List<String> matches = slashMap.get(token);
                    if (matches != null) {
                        for (String match : matches) {
                            if (reachable.add(match)) {
                                queue.addLast(match);
                            }
                        }
                    }
                }
            }
            List<String> inner = innerClasses.get(name);
            if (inner != null) {
                for (String innerName : inner) {
                    if (reachable.add(innerName)) {
                        queue.addLast(innerName);
                    }
                }
            }
        }
        return reachable;
    }

    private static void buildLookupMaps(
            Set<String> names,
            Map<String, List<String>> dottedMap,
            Map<String, List<String>> slashMap) {
        for (String name : names) {
            String dotted = name.replace('/', '.');
            addLookup(dottedMap, dotted, name);
            addLookup(dottedMap, dotted.replace('$', '.'), name);
            addLookup(slashMap, name, name);
            addLookup(slashMap, name.replace("$", ""), name);
        }
    }

    private static void addLookup(Map<String, List<String>> map, String key, String value) {
        List<String> list = map.get(key);
        if (list == null) {
            list = new ArrayList<>(1);
            map.put(key, list);
        }
        if (!list.contains(value)) {
            list.add(value);
        }
    }

    private static void addLookupTokens(
            String text,
            Map<String, List<String>> dottedMap,
            Map<String, List<String>> slashMap,
            Set<String> out) {
        Matcher matcher = TOKEN.matcher(text);
        while (matcher.find()) {
            String token = matcher.group();
            if (token.indexOf('.') >= 0) {
                List<String> matches = dottedMap.get(token);
                if (matches != null) {
                    out.addAll(matches);
                }
            }
            if (token.indexOf('/') >= 0) {
                List<String> matches = slashMap.get(token);
                if (matches != null) {
                    out.addAll(matches);
                }
            }
        }
    }

    private static Map<String, List<String>> buildInnerMap(Set<String> names) {
        Map<String, List<String>> inner = new HashMap<>();
        for (String name : names) {
            int idx = name.indexOf('$');
            if (idx > 0) {
                String outer = name.substring(0, idx);
                inner.computeIfAbsent(outer, key -> new ArrayList<>()).add(name);
            }
        }
        return inner;
    }

    private static boolean isPrunedJar(String jarName) {
        if (!jarName.endsWith(".jar")) {
            return false;
        }
        if (jarName.startsWith("core-3.")) {
            return true; // zxing core; avoid matching verapdf core-1.x
        }
        for (String prefix : PRUNED_JAR_PREFIXES) {
            if (jarName.startsWith(prefix)) {
                return true;
            }
        }
        return false;
    }

    private static boolean isMeta(String origin, String entry) {
        String lower = entry.toLowerCase(Locale.ROOT);
        if (origin.equals("classes")) {
            if (entry.startsWith("static/")
                    || entry.startsWith("icc/")
                    || entry.startsWith("samples/")
                    || entry.startsWith("python/")) {
                return false;
            }
            return lower.endsWith(".properties")
                    || lower.endsWith(".xml")
                    || lower.endsWith(".yml")
                    || lower.endsWith(".yaml")
                    || lower.endsWith(".json")
                    || lower.endsWith(".imports")
                    || lower.endsWith(".factories")
                    || lower.endsWith(".txt")
                    || lower.endsWith(".conf")
                    || lower.endsWith(".template")
                    || !entry.contains("/");
        }
        if (!entry.startsWith("META-INF/")) {
            return false;
        }
        if (entry.startsWith("META-INF/maven/") || entry.startsWith("META-INF/versions/")) {
            return false;
        }
        if (entry.startsWith("META-INF/native-image/")
                || entry.startsWith("META-INF/services/")
                || entry.startsWith("META-INF/spring")
                || entry.startsWith("META-INF/sisu/")
                || entry.startsWith("META-INF/javax")
                || entry.equals("META-INF/beans.xml")) {
            return true;
        }
        if (lower.contains("license")
                || lower.contains("notice")
                || lower.contains("copying")
                || lower.contains("deprecated")
                || lower.contains("index.list")) {
            return false;
        }
        return lower.endsWith(".properties")
                || lower.endsWith(".json")
                || lower.endsWith(".xml")
                || lower.endsWith(".schemas")
                || lower.endsWith(".handlers")
                || lower.endsWith(".components")
                || lower.endsWith(".txt")
                || lower.endsWith(".list")
                || lower.endsWith(".conf")
                || lower.endsWith(".yml")
                || lower.endsWith(".yaml")
                || lower.endsWith(".toml")
                || lower.endsWith(".factories");
    }

    private static byte[] rewriteNestedJar(
            byte[] original,
            String jarName,
            boolean allowlistJar,
            Set<String> unreachable,
            int[] counters)
            throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream(original.length);
        boolean hasContent = false;
        try (ZipInputStream in = new ZipInputStream(new ByteArrayInputStream(original));
                ZipOutputStream out = new ZipOutputStream(buffer)) {
            ZipEntry entry;
            while ((entry = in.getNextEntry()) != null) {
                String name = entry.getName();
                if (name.endsWith("/")) {
                    continue;
                }
                if (shouldDrop(jarName, name, allowlistJar, unreachable, counters)) {
                    continue;
                }
                byte[] data = in.readAllBytes();
                ZipEntry target = new ZipEntry(name);
                if (entry.getTime() != -1) {
                    target.setTime(entry.getTime());
                }
                target.setMethod(ZipEntry.DEFLATED);
                out.putNextEntry(target);
                out.write(data);
                out.closeEntry();
                if (!name.equals("META-INF/MANIFEST.MF")) {
                    hasContent = true;
                }
            }
            out.finish();
        }
        return hasContent ? buffer.toByteArray() : null;
    }

    private static boolean shouldDrop(
            String jarName,
            String entry,
            boolean allowlistJar,
            Set<String> unreachable,
            int[] counters) {
        if (SIGNATURE_FILE.matcher(entry).matches()) {
            return true;
        }
        if (!allowlistJar) {
            return false;
        }
        if (entry.endsWith(".class")) {
            String logical = entry.substring(0, entry.length() - ".class".length());
            if (logical.startsWith("META-INF/versions/")) {
                int slash = logical.indexOf('/', "META-INF/versions/".length());
                if (slash > 0) {
                    logical = logical.substring(slash + 1);
                }
            }
            if (unreachable.contains(logical)) {
                counters[0]++;
                return true;
            }
            return false;
        }
        if (jarName.startsWith("commons-codec-")
                && entry.startsWith("org/apache/commons/codec/language/bm/")) {
            return true;
        }
        return false;
    }

    private static void copyEntry(
            ZipFile zip, ZipEntry entry, ZipEntry target, ZipOutputStream out) throws IOException {
        if (entry.getMethod() == ZipEntry.STORED) {
            byte[] data;
            try (InputStream stream = zip.getInputStream(entry)) {
                data = stream.readAllBytes();
            }
            writeBytes(out, target, data, ZipEntry.STORED);
            return;
        }
        target.setMethod(ZipEntry.DEFLATED);
        out.putNextEntry(target);
        try (InputStream stream = zip.getInputStream(entry)) {
            stream.transferTo(out);
        }
        out.closeEntry();
    }

    private static void writeBytes(
            ZipOutputStream out, ZipEntry target, byte[] data, int originalMethod)
            throws IOException {
        if (originalMethod == ZipEntry.STORED) {
            CRC32 crc = new CRC32();
            crc.update(data);
            target.setMethod(ZipEntry.STORED);
            target.setSize(data.length);
            target.setCompressedSize(data.length);
            target.setCrc(crc.getValue());
        } else {
            target.setMethod(ZipEntry.DEFLATED);
        }
        out.putNextEntry(target);
        out.write(data);
        out.closeEntry();
    }

    private static byte[] readBounded(InputStream in, int limit) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int total = 0;
        int read;
        while ((read = in.read(buffer)) != -1) {
            total += read;
            if (total > limit) {
                return null;
            }
            out.write(buffer, 0, read);
        }
        return out.toByteArray();
    }

    private static int u2(byte[] data, int offset) {
        if (offset + 1 >= data.length) {
            return 0;
        }
        return ((data[offset] & 0xFF) << 8) | (data[offset + 1] & 0xFF);
    }
}
