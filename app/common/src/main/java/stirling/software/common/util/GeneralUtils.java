package stirling.software.common.util;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.Resource;
import org.springframework.core.io.ResourceLoader;
import org.springframework.core.io.support.ResourcePatternUtils;
import org.springframework.web.multipart.MultipartFile;

import com.fathzer.soft.javaluator.DoubleEvaluator;

import io.github.pixee.security.HostValidator;
import io.github.pixee.security.Urls;

import lombok.experimental.UtilityClass;
import lombok.extern.slf4j.Slf4j;

import stirling.software.common.configuration.InstallationPathConfig;

@Slf4j
@UtilityClass
public class GeneralUtils {

    /**
     * Maximum number of resolved DNS addresses allowed for a host before it is considered unsafe.
     */
    private static final int MAX_DNS_ADDRESSES = 20;

    // Constants for size conversion
    private static final BigDecimal KIB = BigDecimal.valueOf(1024L);
    private static final BigDecimal LONG_MAX_DECIMAL = BigDecimal.valueOf(Long.MAX_VALUE);

    private final Set<String> DEFAULT_VALID_SCRIPTS = Set.of("png_to_webp.py");
    private final Set<String> DEFAULT_VALID_PIPELINE =
            Set.of(
                    "OCR images.json",
                    "Prepare-pdfs-for-email.json",
                    "Pre-publish-sanitization.json",
                    "split-rotate-auto-rename.json");

    private final String DEFAULT_WEBUI_CONFIGS_DIR = "defaultWebUIConfigs";
    private final String PYTHON_SCRIPTS_DIR = "python";

    // Extracted once per run. Rewriting a script while another request is exec-ing it
    // races wherever rename is not atomic, such as 9p or NFS bind mounts.
    private final Map<String, byte[]> BUNDLED_SCRIPTS = new ConcurrentHashMap<>();
    private final RegexPatternUtils patternCache = RegexPatternUtils.getInstance();
    // Valid size units used for convertSizeToBytes validation and parsing
    private final Set<String> VALID_SIZE_UNITS = Set.of("B", "KB", "MB", "GB", "TB");

    private final Pattern N_FUNCTION_OPEN_PAREN = Pattern.compile("([0-9n)])\\(");
    private final Pattern N_FUNCTION_CLOSE_PAREN = Pattern.compile("\\)([0-9n])");

    private static final int MAX_N_FUNCTION_LENGTH = 32;
    private static final int MAX_N_FUNCTION_OCCURRENCES = 8;
    private static final int MAX_N_FUNCTION_PAGES = 10_000;
    private static final int MAX_DISTINCT_N_FUNCTIONS_AT_LIMIT = 8;

    /*
     * Converts a MultipartFile to a regular File with improved performance and security.
     *
     * @param multipartFile the multipart file to convert
     * @return temporary File containing the multipart file data
     * @throws IOException if I/O error occurs during conversion
     * @throws IllegalArgumentException if file exceeds maximum allowed size
     */
    public File convertMultipartFileToFile(MultipartFile multipartFile) throws IOException {
        String customTempDir = System.getenv("STIRLING_TEMPFILES_DIRECTORY");
        if (customTempDir == null || customTempDir.isEmpty()) {
            customTempDir = System.getProperty("stirling.tempfiles.directory");
        }

        File tempFile;

        if (customTempDir != null && !customTempDir.isEmpty()) {
            Path tempDir = Path.of(customTempDir);
            if (!Files.exists(tempDir)) {
                Files.createDirectories(tempDir);
            }
            tempFile = Files.createTempFile(tempDir, "stirling-pdf-", null).toFile();
        } else {
            Path tempDir = Path.of(System.getProperty("java.io.tmpdir"), "stirling-pdf");
            if (!Files.exists(tempDir)) {
                Files.createDirectories(tempDir);
            }
            tempFile = Files.createTempFile(tempDir, "stirling-pdf-", null).toFile();
        }

        try (InputStream inputStream = multipartFile.getInputStream();
                FileOutputStream outputStream = new FileOutputStream(tempFile)) {

            byte[] buffer = new byte[8192];
            int bytesRead;

            while ((bytesRead = inputStream.read(buffer)) != -1) {
                outputStream.write(buffer, 0, bytesRead);
            }
        } catch (IOException e) {
            if (tempFile.exists()) {
                try {
                    Files.delete(tempFile.toPath());
                } catch (IOException ignored) {
                }
            }
            throw e;
        }
        return tempFile;
    }

    /*
     * Remove file extension
     *
     * <p>Uses fast string operations for common cases (valid extensions) and falls back to
     * optimized regex for edge cases (no extension, hidden files, etc.).
     *
     * <ul>
     *   <li>String operations avoid regex engine overhead for common cases
     *   <li>Cached pattern compilation eliminates recompilation costs
     *   <li>Fresh Matcher instances ensure thread safety
     * </ul>
     *
     * @param filename the filename to process, may be null
     * @return filename without extension, or "default" if input is null
     */
    public String removeExtension(String filename) {
        if (filename == null) {
            return "default";
        }

        if (filename.isEmpty()) {
            return filename;
        }

        int dotIndex = filename.lastIndexOf('.');
        if (dotIndex > 0 && dotIndex < filename.length() - 1) {
            return filename.substring(0, dotIndex);
        }

        if (dotIndex == 0 || dotIndex == filename.length() - 1 || dotIndex == -1) {
            return filename;
        }

        Pattern pattern = patternCache.getPattern(RegexPatternUtils.getExtensionRegex());
        Matcher matcher = pattern.matcher(filename);
        return matcher.find() ? matcher.replaceFirst("") : filename;
    }

    /**
     * Append suffix to base name with null safety.
     *
     * @param baseName the base filename, null becomes "default"
     * @param suffix the suffix to append, null becomes empty string
     * @return concatenated string with null safety
     */
    public String appendSuffix(String baseName, String suffix) {
        return (baseName == null ? "default" : baseName) + (suffix != null ? suffix : "");
    }

    /**
     * Generate a PDF filename by removing extension from first file and adding suffix.
     *
     * <p>High-level utility method for common PDF naming scenarios. Handles null safety and uses
     * extension removal.
     *
     * @param firstFilename the filename of the first file being, may be null
     * @param suffix the suffix to append (e.g., "_merged.pdf")
     * @return filename with suffix, or default name if input is null
     */
    public String generateFilename(String firstFilename, String suffix) {
        String baseName = removeExtension(firstFilename);
        return appendSuffix(baseName, suffix);
    }

    /**
     * Process a list of filenames by removing extensions and adding suffix.
     *
     * <p>Efficiently processes multiple filenames using streaming operations and bulk operations
     * where possible. Handles null safety for both input list and individual filenames.
     *
     * @param filenames the list of filenames to process, may be null
     * @param suffix the suffix to append to each processed filename
     * @param processor consumer to handle each processed filename, may be null
     */
    public void processFilenames(
            List<String> filenames, String suffix, java.util.function.Consumer<String> processor) {
        if (filenames == null || processor == null) {
            return;
        }

        filenames.stream()
                .map(filename -> appendSuffix(removeExtension(filename), suffix))
                .forEach(processor);
    }

    /**
     * Extract title from filename by removing extension, with fallback handling.
     *
     * <p>Returns "Untitled" for null or empty filenames, otherwise removes the extension using the
     * optimized removeExtension method.
     *
     * @param filename the filename to extract title from, may be null
     * @return the title without extension, or "Untitled" if input is null/empty
     */
    public String getTitleFromFilename(String filename) {
        if (filename == null || filename.isEmpty()) {
            return "Untitled";
        }
        return removeExtension(filename);
    }

    public void deleteDirectory(Path path) throws IOException {
        Files.walkFileTree(
                path,
                new SimpleFileVisitor<>() {
                    @Override
                    public FileVisitResult visitFile(Path file, BasicFileAttributes attrs)
                            throws IOException {
                        Files.deleteIfExists(file);
                        return FileVisitResult.CONTINUE;
                    }

                    @Override
                    public FileVisitResult postVisitDirectory(Path dir, IOException exc)
                            throws IOException {
                        Files.deleteIfExists(dir);
                        return FileVisitResult.CONTINUE;
                    }
                });
    }

    public String convertToFileName(String name) {
        if (name == null) return "_";
        StringBuilder safeNameBuilder = new StringBuilder(name.length());
        for (int i = 0; i < name.length(); i++) {
            char c = name.charAt(i);
            if (Character.isLetterOrDigit(c)) {
                safeNameBuilder.append(c);
            } else {
                safeNameBuilder.append('_');
            }
        }
        String safeName = safeNameBuilder.toString();
        if (safeName.length() > 50) {
            safeName = safeName.substring(0, 50);
        }
        return safeName;
    }

    // Get resources from a location pattern
    public Resource[] getResourcesFromLocationPattern(
            String locationPattern, ResourceLoader resourceLoader) throws Exception {
        // Normalize the path for file resources
        String pattern = locationPattern;
        if (pattern.startsWith("file:")) {
            String rawPath = pattern.substring(5).replace("\\*", "").replace("/*", "");
            Path normalizePath = Path.of(rawPath).normalize();
            pattern = "file:" + normalizePath.toString().replace("\\", "/") + "/*";
        }
        return ResourcePatternUtils.getResourcePatternResolver(resourceLoader)
                .getResources(pattern);
    }

    /**
     * Validates URL syntax and disallows common-infrastructure targets to reduce SSRF risk.
     *
     * @param urlStr a URL string to validate
     * @return {@code true} if the URL is syntactically valid and allowed; {@code false} otherwise
     */
    public boolean isValidURL(String urlStr) {
        try {
            Urls.create(
                    urlStr, Urls.HTTP_PROTOCOLS, HostValidator.DENY_COMMON_INFRASTRUCTURE_TARGETS);
            return true;
        } catch (MalformedURLException e) {
            return false;
        }
    }

    /**
     * Checks if a URL is reachable with proper timeout configuration and error handling.
     *
     * @param urlStr the URL string to check
     * @return true if URL is reachable, false otherwise
     */
    public boolean isURLReachable(String urlStr) {
        return isURLReachable(urlStr, 5000, 5000);
    }

    /**
     * Checks whether a URL is reachable using configurable timeouts. Only {@code http} and {@code
     * https} protocols are permitted, and local/private/multicast ranges are blocked.
     *
     * @param urlStr the URL to probe
     * @param connectTimeout connection timeout in milliseconds
     * @param readTimeout read timeout in milliseconds
     * @return {@code true} if a HEAD request returns a 2xx or 3xx status; {@code false} otherwise
     */
    public boolean isURLReachable(String urlStr, int connectTimeout, int readTimeout) {
        HttpURLConnection connection = null;
        try {
            // Parse the URL
            URL url = URI.create(urlStr).toURL();

            // Allow only http and https protocols
            String protocol = url.getProtocol();
            if (!"http".equals(protocol) && !"https".equals(protocol)) {
                return false; // Disallow other protocols
            }

            String host = url.getHost();
            if (host == null || host.isBlank()) {
                return false;
            }

            if (isDisallowedNetworkLocation(host)) {
                return false; // Exclude local, private or otherwise sensitive addresses
            }

            // Check if the URL is reachable
            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestMethod("HEAD");
            connection.setConnectTimeout(connectTimeout);
            connection.setReadTimeout(readTimeout);
            connection.setInstanceFollowRedirects(false); // Security: prevent redirect loops

            int responseCode = connection.getResponseCode();
            return (200 <= responseCode && responseCode <= 399);
        } catch (Exception e) {
            log.debug("URL {} is not reachable: {}", urlStr, e.getMessage());
            return false; // Return false in case of any exception
        } finally {
            if (connection != null) {
                connection.disconnect();
            }
        }
    }

    /**
     * Determines whether the specified host resolves to a disallowed network location, such as
     * local, private, multicast, or reserved ranges. Excessive DNS results are also blocked.
     *
     * @param host the hostname to resolve
     * @return {@code true} if the host should be considered unsafe
     */
    public boolean isDisallowedNetworkLocation(String host) {
        // Resolution is delegated to the JVM/OS resolver which already applies system
        // configured query limits and timeouts. We only need the resolved addresses here so
        // that we can enforce the MAX_DNS_ADDRESSES limit and perform the sensitive range
        // checks below.
        try {
            InetAddress[] addresses = InetAddress.getAllByName(host);
            if (addresses.length > MAX_DNS_ADDRESSES) {
                log.debug(
                        "Blocking URL to host {} due to excessive DNS records (>{})",
                        host,
                        MAX_DNS_ADDRESSES);
                return true;
            }
            for (InetAddress address : addresses) {
                if (address == null || isSensitiveAddress(address)) {
                    log.debug("Blocking URL to host {} resolved to {}", host, address);
                    return true;
                }
            }
            return false;
        } catch (Exception e) {
            log.debug("Unable to resolve host {}: {}", host, e.getMessage());
            return true; // Treat resolution issues as unsafe to avoid SSRF
        }
    }

    /**
     * Returns whether the given IP address lies within ranges that should not be contacted by the
     * server (loopback, link-local, private, multicast, etc.). IPv6 ULA and IPv4-mapped addresses
     * are handled.
     *
     * @param address the resolved address
     * @return {@code true} if the address is considered sensitive
     */
    private boolean isSensitiveAddress(InetAddress address) {
        if (address.isAnyLocalAddress()
                || address.isLoopbackAddress()
                || address.isLinkLocalAddress()
                || address.isSiteLocalAddress()
                || address.isMulticastAddress()) {
            return true;
        }

        byte[] rawAddress = address.getAddress();
        if (address instanceof Inet4Address) {
            return isPrivateOrReservedIPv4(rawAddress);
        }

        if (address instanceof Inet6Address inet6Address) {
            if (isUniqueLocalIPv6(rawAddress)) {
                return true;
            }
            if (isIPv4MappedAddress(rawAddress) || inet6Address.isIPv4CompatibleAddress()) {
                byte[] ipv4 =
                        Arrays.copyOfRange(rawAddress, rawAddress.length - 4, rawAddress.length);
                return isPrivateOrReservedIPv4(ipv4);
            }
        }

        return false;
    }

    /**
     * Checks whether an IPv4 address is private or reserved. Any malformed input defaults to {@code
     * true} (conservative) to avoid misuse.
     *
     * @param address 4-byte IPv4 address
     * @return {@code true} if private/reserved
     */
    private boolean isPrivateOrReservedIPv4(byte[] address) {
        // IPv4 addresses must be exactly 4 bytes. Treat null or unexpected lengths as
        // sensitive to avoid processing malformed input.
        if (address == null || address.length != 4) {
            return true;
        }

        int first = Byte.toUnsignedInt(address[0]);
        int second = Byte.toUnsignedInt(address[1]);

        if (first == 0 || first == 127) {
            return true; // 0.0.0.0/8 and 127.0.0.0/8
        }
        if (first == 100 && second >= 64 && second <= 127) {
            return true; // 100.64.0.0/10 Carrier-grade NAT
        }
        if (first == 169 && second == 254) {
            return true; // 169.254.0.0/16 Link-local
        }
        if (first == 172 && second >= 16 && second <= 31) {
            return true; // 172.16.0.0/12 Private
        }
        if (first == 192 && second == 0 && Byte.toUnsignedInt(address[2]) == 0) {
            return true; // 192.0.0.0/24 IETF Protocol Assignments
        }
        if (first == 192 && second == 0 && Byte.toUnsignedInt(address[2]) == 2) {
            return true; // 192.0.2.0/24 TEST-NET-1
        }
        if (first == 192 && second == 168) {
            return true; // 192.168.0.0/16 Private
        }
        if (first == 198 && (second == 18 || second == 19)) {
            return true; // 198.18.0.0/15 Benchmark tests
        }
        if (first == 198 && second == 51 && Byte.toUnsignedInt(address[2]) == 100) {
            return true; // 198.51.100.0/24 TEST-NET-2
        }
        if (first == 203 && second == 0 && Byte.toUnsignedInt(address[2]) == 113) {
            return true; // 203.0.113.0/24 TEST-NET-3
        }
        if (first == 10) {
            return true; // 10.0.0.0/8 Private
        }
        if (first >= 224) {
            return true; // 224.0.0.0/4 Multicast and 240.0.0.0/4 Reserved for future use
        }
        return false;
    }

    /**
     * Checks whether an IPv6 address is a Unique Local Address (ULA, fc00::/7). Any malformed input
     * defaults to {@code true} (conservative) to avoid misuse.
     *
     * @param address 16-byte IPv6 address
     * @return {@code true} if ULA
     */
    private boolean isUniqueLocalIPv6(byte[] address) {
        if (address == null || address.length != 16) {
            return true;
        }
        int first = Byte.toUnsignedInt(address[0]);
        return (first & 0xFE) == 0xFC; // fc00::/7 Unique local addresses
    }

    /**
     * Checks whether an IPv6 address is an IPv4-mapped address (::ffff:0:0/96). Any malformed input
     * defaults to {@code false} (conservative) to avoid misuse.
     *
     * @param address 16-byte IPv6 address
     * @return {@code true} if IPv4-mapped
     */
    private boolean isIPv4MappedAddress(byte[] address) {
        if (address == null || address.length != 16) {
            return false;
        }
        for (int i = 0; i < 10; i++) {
            if (address[i] != 0) {
                return false;
            }
        }
        return address[10] == (byte) 0xFF && address[11] == (byte) 0xFF;
    }

    /*
     * Improved multipart file conversion using the shared helper method.
     *
     * @param multipart the multipart file to convert
     * @return temporary File containing the multipart file data
     * @throws IOException if I/O error occurs during conversion
     */
    public File multipartToFile(MultipartFile multipart) throws IOException {
        Path tempFile = Files.createTempFile("overlay-", ".pdf");
        try (InputStream in = multipart.getInputStream();
                FileOutputStream out = new FileOutputStream(tempFile.toFile())) {
            byte[] buffer = new byte[1024];
            int bytesRead;
            while ((bytesRead = in.read(buffer)) != -1) {
                out.write(buffer, 0, bytesRead);
            }
        } catch (IOException e) {
            try {
                Files.deleteIfExists(tempFile);
            } catch (IOException ignored) {
            }
            throw e;
        }
        return tempFile.toFile();
    }

    /*
     * Supports TB/PB units and provides detailed error messages.
     *
     * @param sizeStr the size string to convert (e.g., "100MB", "1.5GB")
     * @param defaultUnit the default unit to assume if none specified ("MB", "GB", etc.)
     * @return size in bytes, or null if parsing fails
     * @throws IllegalArgumentException if defaultUnit is invalid
     */
    public Long convertSizeToBytes(String sizeStr, String defaultUnit) {
        if (sizeStr == null) {
            return null;
        }

        if (defaultUnit != null && !isValidSizeUnit(defaultUnit)) {
            throw new IllegalArgumentException("Invalid default unit: " + defaultUnit);
        }

        sizeStr = sizeStr.trim().toUpperCase(Locale.ROOT);
        sizeStr = sizeStr.replace(",", ".").replace(" ", "");

        try {
            if (sizeStr.endsWith("TB")) {
                return toBytes(parseSizeValue(sizeStr.substring(0, sizeStr.length() - 2)), 4);
            } else if (sizeStr.endsWith("GB")) {
                return toBytes(parseSizeValue(sizeStr.substring(0, sizeStr.length() - 2)), 3);
            } else if (sizeStr.endsWith("MB")) {
                return toBytes(parseSizeValue(sizeStr.substring(0, sizeStr.length() - 2)), 2);
            } else if (sizeStr.endsWith("KB")) {
                return toBytes(parseSizeValue(sizeStr.substring(0, sizeStr.length() - 2)), 1);
            } else if (!sizeStr.isEmpty() && sizeStr.charAt(sizeStr.length() - 1) == 'B') {
                return toBytes(parseSizeValue(sizeStr.substring(0, sizeStr.length() - 1)), 0);
            } else {
                // Use provided default unit or fall back to MB
                String unit = defaultUnit != null ? defaultUnit.toUpperCase(Locale.ROOT) : "MB";
                BigDecimal value = parseSizeValue(sizeStr);
                return switch (unit) {
                    case "TB" -> toBytes(value, 4);
                    case "GB" -> toBytes(value, 3);
                    case "MB" -> toBytes(value, 2);
                    case "KB" -> toBytes(value, 1);
                    case "B" -> toBytes(value, 0);
                    default -> toBytes(value, 2); // Default to MB
                };
            }
        } catch (NumberFormatException e) {
            log.warn("Failed to parse size string '{}': {}", sizeStr, e.getMessage());
            return null;
        }
    }

    /*
     * Converts size string to bytes using MB as default unit.
     *
     * @param sizeStr the size string to convert
     * @return size in bytes, or null if parsing fails
     */
    public Long convertSizeToBytes(String sizeStr) {
        return convertSizeToBytes(sizeStr, "MB");
    }

    private Long toBytes(BigDecimal value, int powerOf1024) {
        if (value == null) {
            return null;
        }
        if (value.compareTo(BigDecimal.ZERO) < 0) {
            log.warn("Size value cannot be negative: {}", value);
            return null;
        }
        if (powerOf1024 < 0 || powerOf1024 > 4) {
            throw new IllegalArgumentException("Invalid power for size conversion: " + powerOf1024);
        }
        BigDecimal multiplier = powerOf1024 == 0 ? BigDecimal.ONE : KIB.pow(powerOf1024);
        BigDecimal bytes = value.multiply(multiplier).setScale(0, RoundingMode.DOWN);
        if (bytes.compareTo(LONG_MAX_DECIMAL) > 0) {
            log.warn("Size value too large to fit in long: {}", bytes);
            return null;
        }
        return bytes.longValue();
    }

    private BigDecimal parseSizeValue(String value) {
        return new BigDecimal(value);
    }

    /* Validates if a string represents a valid size unit. */
    private boolean isValidSizeUnit(String unit) {
        // Use a precomputed Set for O(1) lookup, normalize using a locale-safe toUpperCase
        return unit != null && VALID_SIZE_UNITS.contains(unit.toUpperCase(Locale.ROOT));
    }

    /* Enhanced byte formatting with TB/PB support and better precision. */
    public String formatBytes(long bytes) {
        if (bytes < 0) {
            return "Invalid size";
        }

        if (bytes < 1024) {
            return bytes + " B";
        } else if (bytes < 1024L * 1024L) {
            return String.format(Locale.ROOT, "%.2f KB", bytes / 1024.0);
        } else if (bytes < 1024L * 1024L * 1024L) {
            return String.format(Locale.ROOT, "%.2f MB", bytes / (1024.0 * 1024.0));
        } else if (bytes < 1024L * 1024L * 1024L * 1024L) {
            return String.format(Locale.ROOT, "%.2f GB", bytes / (1024.0 * 1024.0 * 1024.0));
        } else {
            return String.format(
                    Locale.ROOT, "%.2f TB", bytes / (1024.0 * 1024.0 * 1024.0 * 1024.0));
        }
    }

    public List<Integer> parsePageList(String pages, int totalPages, boolean oneBased) {
        if (pages == null) {
            return List.of(1); // Default to first page if input is null
        }
        return parsePageList(pages.split(","), totalPages, oneBased);
    }

    public List<Integer> parsePageList(String[] pages, int totalPages) {
        return parsePageList(pages, totalPages, false);
    }

    public List<Integer> parsePageList(String[] pages, int totalPages, boolean oneBased) {
        // Use LinkedHashSet to prevent duplicates from inflating size and triggering maxSize guard
        Set<Integer> result = new LinkedHashSet<>();
        Set<String> seenParts = new HashSet<>();
        SelectionBudget expansionBudget = selectionBudget(totalPages);
        DoubleEvaluator evaluator = new DoubleEvaluator();
        boolean addedAll = false;
        int offset = oneBased ? 1 : 0;
        int maxSize = Math.max(1000, totalPages * 3);
        for (String page : pages) {
            String trimmedPage = page == null ? "" : page.trim();
            if ("all".equalsIgnoreCase(trimmedPage)) {
                if (!addedAll) {
                    addedAll = true;
                    for (int i = 0; i < totalPages; i++) {
                        result.add(i + offset);
                    }
                }
            } else if (trimmedPage.contains(",")) {
                // Split the string into parts, could be single pages or ranges
                String[] parts = trimmedPage.split(",");
                for (String part : parts) {
                    handlePart(
                            part,
                            totalPages,
                            offset,
                            result,
                            seenParts,
                            expansionBudget,
                            evaluator);
                }
            } else {
                handlePart(
                        trimmedPage,
                        totalPages,
                        offset,
                        result,
                        seenParts,
                        expansionBudget,
                        evaluator);
            }
            if (result.size() > maxSize) {
                throw new IllegalArgumentException(
                        "Page list exceeds maximum allowed size of " + maxSize);
            }
        }
        return new ArrayList<>(result);
    }

    /*
     * Enhanced mathematical expression evaluation with bounds checking and timeout protection.
     *
     * @param expression the mathematical expression containing 'n'
     * @param maxValue the maximum value for 'n' and result bounds
     * @return list of valid page numbers
     * @throws IllegalArgumentException if expression is invalid or unsafe
     */
    public List<Integer> evaluateNFunc(String expression, int maxValue) {
        if (expression == null || expression.trim().isEmpty()) {
            throw new IllegalArgumentException("Expression cannot be null or empty");
        }

        if (maxValue <= 0 || maxValue > MAX_N_FUNCTION_PAGES) {
            throw new IllegalArgumentException("maxValue must be between 1 and 10000 for safety");
        }

        DoubleEvaluator evaluator = new DoubleEvaluator();
        String template = parseNFunctionTemplate(expression, evaluator);
        List<Integer> results = new ArrayList<>();
        for (int n = 1; n <= maxValue; n++) {
            Integer page = evaluateNPage(template, evaluator, n, maxValue, expression);
            if (page != null) {
                results.add(page);
            }
        }
        return results;
    }

    private Integer evaluateNPage(
            String template, DoubleEvaluator evaluator, int n, int maxValue, String expression) {
        try {
            Double result = evaluator.evaluate(template.replace("n", String.valueOf(n)));
            if (result == null || !Double.isFinite(result)) {
                return null;
            }
            int intResult = result.intValue();
            return intResult > 0 && intResult <= maxValue ? intResult : null;
        } catch (Exception e) {
            log.debug(
                    "Failed to evaluate expression '{}' for n={}: {}",
                    expression,
                    n,
                    e.getMessage());
            return null;
        }
    }

    private boolean isMathExpression(String expression) {
        return patternCache.getMathExpressionPattern().matcher(expression.trim()).matches();
    }

    /*
     * getMathExpressionPattern only restricts the characters, so "n+" passes it; the expression is
     * parsed once to reject tokens the evaluator cannot read. Parsing succeeds or fails on structure
     * alone, so a single n is enough.
     */
    private String parseNFunctionTemplate(String expression, DoubleEvaluator evaluator) {
        if (!isMathExpression(expression)) {
            throw new IllegalArgumentException("Invalid expression format: " + expression);
        }
        String template = prepareNFunction(expression.trim());
        try {
            evaluator.evaluate(template.replace("n", "1"));
        } catch (Exception e) {
            throw new IllegalArgumentException("Invalid expression format: " + expression, e);
        }
        return template;
    }

    private String prepareNFunction(String expression) {
        // Remove all spaces using a specialized character removal
        StringBuilder sb = new StringBuilder(expression.length());
        int nCount = 0;
        for (int i = 0; i < expression.length(); i++) {
            char c = expression.charAt(i);
            if (c != ' ') {
                sb.append(c);
                if (c == 'n') {
                    nCount++;
                }
            }
        }
        if (sb.length() > MAX_N_FUNCTION_LENGTH || nCount > MAX_N_FUNCTION_OCCURRENCES) {
            throw new IllegalArgumentException("Expression is too complex");
        }
        String sanitizedExpression = sb.toString();
        sanitizedExpression = N_FUNCTION_OPEN_PAREN.matcher(sanitizedExpression).replaceAll("$1*(");
        sanitizedExpression =
                N_FUNCTION_CLOSE_PAREN.matcher(sanitizedExpression).replaceAll(")*$1");
        return insertMultiplicationBeforeN(sanitizedExpression);
    }

    private String insertMultiplicationBeforeN(String expression) {
        // Insert multiplication between a number and 'n' (e.g., "4n" becomes "4*n") using a loop
        StringBuilder sb = new StringBuilder(expression.length() + 4); // +4 for possible extra '*'
        for (int i = 0; i < expression.length(); i++) {
            char c = expression.charAt(i);
            sb.append(c);
            if (Character.isDigit(c)
                    && i + 1 < expression.length()
                    && expression.charAt(i + 1) == 'n') {
                sb.append('*');
            }
        }
        return formatConsecutiveNsForNFunction(sb.toString());
    }

    private String formatConsecutiveNsForNFunction(String expression) {
        String text = expression;
        // Replace all consecutive 'nn' with 'n*n' until no more 'nn' is found
        while (text.contains("nn")) {
            StringBuilder sb = new StringBuilder(text.length() + 2); // +2 for possible extra '*'
            int i = 0;
            while (i < text.length()) {
                if (i < text.length() - 1 && text.charAt(i) == 'n' && text.charAt(i + 1) == 'n') {
                    sb.append("n*n");
                    i += 2;
                } else {
                    sb.append(text.charAt(i));
                    i++;
                }
            }
            text = sb.toString();
        }
        return text;
    }

    /**
     * Rejects malformed selections (negatives, text, backwards ranges, only commas) and ones that
     * match no page at all; numbers outside the document are fine while something else matches, as
     * batches mix sizes. A range may start at 0, which the parser reads as page 1.
     */
    public void requireValidPageSelection(String selection, int totalPages) {
        checkPageSelection(selection, totalPages, true);
    }

    /**
     * Rejects only malformed selections, including one made only of commas; one that matches no
     * page is allowed, for callers such as filters where a short file simply has nothing to match.
     */
    public void requireWellFormedPageSelection(String selection, int totalPages) {
        checkPageSelection(selection, totalPages, false);
    }

    private void checkPageSelection(String selection, int totalPages, boolean requireMatch) {
        if (selection == null || selection.isBlank()) {
            return;
        }
        List<String> malformed = new ArrayList<>();
        List<String> outOfRange = new ArrayList<>();
        Set<String> seenTokens = new HashSet<>();
        SelectionBudget expansionBudget = selectionBudget(totalPages);
        DoubleEvaluator evaluator = new DoubleEvaluator();
        boolean matchesAPage = false;
        boolean hasToken = false;
        for (String raw : selection.split(",")) {
            String token = raw.trim();
            if (token.isEmpty()) {
                continue;
            }
            hasToken = true;
            if (!seenTokens.add(token)) {
                continue;
            }
            if ("all".equalsIgnoreCase(token)) {
                matchesAPage = matchesAPage || totalPages > 0;
                continue;
            }
            if (token.contains("n")) {
                NFunctionCheck check =
                        checkNFunction(token, totalPages, expansionBudget, evaluator);
                if (check != NFunctionCheck.INVALID) {
                    if (check == NFunctionCheck.MATCH) {
                        matchesAPage = true;
                    } else {
                        outOfRange.add(token);
                    }
                    continue;
                }
            }
            PageToken kind = classifyPageToken(token, totalPages);
            if (kind == PageToken.IN_RANGE) {
                expansionBudget.reserve(rangeExpansionCost(token, totalPages));
            }
            switch (kind) {
                case IN_RANGE -> matchesAPage = true;
                case OUT_OF_RANGE -> outOfRange.add(token);
                case MALFORMED -> malformed.add(token);
            }
        }
        List<String> invalid = hasToken ? malformed : List.of(selection);
        if (requireMatch && invalid.isEmpty() && !matchesAPage) {
            invalid = outOfRange.isEmpty() ? List.of(selection) : outOfRange;
        }
        if (!invalid.isEmpty()) {
            throw new IllegalArgumentException(
                    "Invalid page selection '"
                            + String.join(",", invalid)
                            + "': pages are numbered 1 to "
                            + totalPages
                            + ".");
        }
    }

    private enum NFunctionCheck {
        INVALID,
        NO_MATCH,
        MATCH
    }

    private static final class SelectionBudget {
        private long remaining;

        SelectionBudget(long limit) {
            this.remaining = limit;
        }

        void reserve(long cost) {
            if (cost > remaining) {
                throw new IllegalArgumentException("Page selection is too complex");
            }
            remaining -= cost;
        }
    }

    /** Bounds the total n-function evaluations and range page visits for one selection. */
    private SelectionBudget selectionBudget(int totalPages) {
        long pages = Math.max(totalPages, 0);
        return new SelectionBudget(
                Math.max(MAX_N_FUNCTION_PAGES, pages * MAX_DISTINCT_N_FUNCTIONS_AT_LIMIT));
    }

    private NFunctionCheck checkNFunction(
            String token, int totalPages, SelectionBudget budget, DoubleEvaluator evaluator) {
        String template;
        try {
            template = parseNFunctionTemplate(token, evaluator);
        } catch (IllegalArgumentException e) {
            log.debug("Not an n-function: '{}': {}", token, e.getMessage());
            return NFunctionCheck.INVALID;
        }
        if (totalPages <= 0) {
            budget.reserve(1);
            return NFunctionCheck.NO_MATCH;
        }
        if (totalPages > MAX_N_FUNCTION_PAGES) {
            throw new IllegalArgumentException("maxValue must be between 1 and 10000 for safety");
        }
        // Charge the full evaluation cost up front so validation and parsePageList enforce the
        // exact same complexity limit even when checkNFunction short-circuits on an early match.
        budget.reserve(totalPages);
        for (int n = 1; n <= totalPages; n++) {
            if (evaluateNPage(template, evaluator, n, totalPages, token) != null) {
                return NFunctionCheck.MATCH;
            }
        }
        return NFunctionCheck.NO_MATCH;
    }

    private enum PageToken {
        IN_RANGE,
        OUT_OF_RANGE,
        MALFORMED
    }

    private static PageToken classifyPageToken(String token, int totalPages) {
        try {
            if (token.matches("\\d+")) {
                int page = Integer.parseInt(token);
                return page >= 1 && page <= totalPages
                        ? PageToken.IN_RANGE
                        : PageToken.OUT_OF_RANGE;
            }
            if (token.matches("\\d+\\s*-\\s*\\d*")) {
                String[] range = token.split("-", -1);
                int start = Math.max(1, Integer.parseInt(range[0].trim()));
                int end =
                        range[1].isBlank()
                                ? Math.max(start, totalPages)
                                : Integer.parseInt(range[1].trim());
                if (end < start) {
                    return PageToken.MALFORMED;
                }
                return start <= totalPages ? PageToken.IN_RANGE : PageToken.OUT_OF_RANGE;
            }
        } catch (NumberFormatException e) {
            return PageToken.MALFORMED;
        }
        return PageToken.MALFORMED;
    }

    private static int rangeExpansionCost(String token, int totalPages) {
        if (!token.matches("\\d+\\s*-\\s*\\d*")) {
            return 0;
        }
        try {
            String[] range = token.split("-", -1);
            int first = Math.max(1, Integer.parseInt(range[0].trim()));
            int end =
                    range[1].isBlank()
                            ? Math.max(first, totalPages)
                            : Integer.parseInt(range[1].trim());
            int last = Math.min(end, totalPages);
            return first <= last ? last - first + 1 : 0;
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private void handlePart(
            String part,
            int totalPages,
            int offset,
            Set<Integer> result,
            Set<String> seenParts,
            SelectionBudget expansionBudget,
            DoubleEvaluator evaluator) {
        String trimmedPart = part == null ? "" : part.trim();
        if (trimmedPart.isEmpty() || !seenParts.add(trimmedPart)) {
            return;
        }

        // First check for n-syntax because it should not be processed as a range. A token that
        // only contains an "n" ("no", "and") or is not a well-formed expression ("n+") must not
        // reach evaluateNFunc, which throws and would fail the whole list; it falls through and
        // is dropped like any other bad token.
        if (trimmedPart.contains("n")) {
            String template = null;
            try {
                template = parseNFunctionTemplate(trimmedPart, evaluator);
            } catch (IllegalArgumentException e) {
                log.debug("Not an n-function: '{}': {}", trimmedPart, e.getMessage());
            }
            if (template != null) {
                if (totalPages <= 0 || totalPages > MAX_N_FUNCTION_PAGES) {
                    throw new IllegalArgumentException(
                            "maxValue must be between 1 and 10000 for safety");
                }
                expansionBudget.reserve(totalPages);
                for (int n = 1; n <= totalPages; n++) {
                    Integer value = evaluateNPage(template, evaluator, n, totalPages, trimmedPart);
                    if (value != null) {
                        result.add(value - 1 + offset);
                    }
                }
                return;
            }
        }
        if (trimmedPart.contains("-")) {
            // Process ranges only if it's not n-syntax
            // Limit -1 keeps empty parts, so a bare "-" is an invalid range, not an empty array.
            String[] rangeParts = trimmedPart.split("-", -1);
            if (rangeParts.length == 2) {
                try {
                    int start = Integer.parseInt(rangeParts[0].trim());
                    int end =
                            !rangeParts[1].trim().isEmpty()
                                    ? Integer.parseInt(rangeParts[1].trim())
                                    : totalPages;
                    int first = Math.max(start, 1);
                    int last = Math.min(end, totalPages);
                    if (first <= last) {
                        int count = last - first + 1;
                        expansionBudget.reserve(count);
                        for (int i = 0; i < count; i++) {
                            result.add(first + i - 1 + offset);
                        }
                    }
                } catch (NumberFormatException e) {
                    log.debug("Invalid range: {}", trimmedPart);
                }
            }
        } else {
            // This is a single page number
            try {
                int pageNum = Integer.parseInt(trimmedPart);
                if (pageNum >= 1 && pageNum <= totalPages) {
                    result.add(pageNum - 1 + offset);
                }
            } catch (NumberFormatException e) {
                log.debug("Invalid page number: {}", trimmedPart);
            }
        }
    }

    public boolean createDir(String path) {
        Path folder = Path.of(path);
        if (!Files.exists(folder)) {
            try {
                Files.createDirectories(folder);
            } catch (IOException e) {
                log.error("exception", e);
                return false;
            }
        }
        return true;
    }

    public boolean isValidUUID(String uuid) {
        if (uuid == null) {
            return false;
        }
        try {
            UUID.fromString(uuid);
            return true;
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    /*------------------------------------------------------------------------*
     *                  Internal Implementation Details                       *
     *------------------------------------------------------------------------*/

    /**
     * Guards the read-modify-write cycle below. Every writer reloads the whole file, edits one key
     * and writes it all back, so two unsynchronised writers would silently drop one another's keys.
     */
    private final Object SETTINGS_WRITE_LOCK = new Object();

    /** Dotted-notation separator for settings keys; a literal, so compile it once. */
    private final Pattern SETTINGS_KEY_SEPARATOR = Pattern.compile("\\.");

    public void saveKeyToSettings(String key, Object newValue) throws IOException {
        synchronized (SETTINGS_WRITE_LOCK) {
            String[] keyArray = SETTINGS_KEY_SEPARATOR.split(key);
            Path settingsPath = Path.of(InstallationPathConfig.getSettingsPath());
            YamlHelper settingsYaml = new YamlHelper(settingsPath);
            settingsYaml.updateValue(Arrays.asList(keyArray), newValue);
            settingsYaml.saveOverride(settingsPath);
        }
    }

    /**
     * Updates multiple settings in a single transaction. This ensures that nested settings (e.g.,
     * oauth2.client.google.*) don't lose sibling values when partial updates are made.
     *
     * <p>Instead of multiple read-update-write cycles (which could cause race conditions), this
     * method loads the YAML once, applies all updates, and saves once.
     *
     * @param settingsMap Map of dotted-notation keys to values to update
     * @throws IOException if file read/write fails
     */
    public void updateSettingsTransactional(Map<String, Object> settingsMap) throws IOException {
        if (settingsMap == null || settingsMap.isEmpty()) {
            return;
        }

        synchronized (SETTINGS_WRITE_LOCK) {
            Path settingsPath = Path.of(InstallationPathConfig.getSettingsPath());
            YamlHelper settingsYaml = new YamlHelper(settingsPath);

            // Apply all updates to the same YamlHelper instance
            for (Map.Entry<String, Object> entry : settingsMap.entrySet()) {
                String key = entry.getKey();
                Object value = entry.getValue();
                String[] keyArray = SETTINGS_KEY_SEPARATOR.split(key);
                settingsYaml.updateValue(Arrays.asList(keyArray), value);
            }

            // Save only once after all updates are applied
            settingsYaml.saveOverride(settingsPath);
        }
    }

    /*
     * Machine fingerprint generation with better error logging and fallbacks.
     *
     * @return unique machine fingerprint or "GenericID" if generation fails
     */
    public String generateMachineFingerprint() {
        try {
            StringBuilder sb = new StringBuilder();

            // Try to get MAC address from primary network interface
            InetAddress ip = InetAddress.getLocalHost();
            NetworkInterface network = NetworkInterface.getByInetAddress(ip);

            if (network == null || network.getHardwareAddress() == null) {
                // Fallback: iterate through all network interfaces
                Enumeration<NetworkInterface> networks = NetworkInterface.getNetworkInterfaces();
                while (networks.hasMoreElements()) {
                    NetworkInterface net = networks.nextElement();
                    if (net.isUp() && !net.isLoopback() && !net.isVirtual()) {
                        byte[] mac = net.getHardwareAddress();
                        if (mac != null && mac.length > 0) {
                            for (byte b : mac) {
                                sb.append(String.format(Locale.ROOT, "%02X", b));
                            }
                            break; // Use the first valid network interface
                        }
                    }
                }
            } else {
                byte[] mac = network.getHardwareAddress();
                if (mac != null) {
                    for (byte b : mac) {
                        sb.append(String.format(Locale.ROOT, "%02X", b));
                    }
                }
            }

            // If no MAC address found, use hostname as fallback
            if (sb.isEmpty()) {
                String hostname = InetAddress.getLocalHost().getHostName();
                sb.append(hostname != null ? hostname : "unknown-host");
                log.warn("No MAC address found, using hostname for fingerprint generation");
            }

            // Hash the collected data for privacy and consistency
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] hash = md.digest(sb.toString().getBytes(StandardCharsets.UTF_8));
            StringBuilder fingerprint = new StringBuilder();
            for (byte b : hash) {
                fingerprint.append(String.format("%02x", b));
            }

            log.debug("Successfully generated machine fingerprint");
            return fingerprint.toString();
        } catch (Exception e) {
            log.warn("Failed to generate machine fingerprint: {}", e.getMessage());
            return "GenericID";
        }
    }

    /*
     * Extracts the default pipeline configurations from the classpath to the installation path.
     * Creates directories if needed and copies default JSON files.
     *
     * <p>Existing files will be overwritten atomically (when supported). In case of unsupported
     * atomic moves, falls back to non-atomic replace.
     *
     * @throws IOException if an I/O error occurs during file operations
     */
    public void extractPipeline() throws IOException {
        Path pipelineDir =
                Path.of(InstallationPathConfig.getPipelinePath(), DEFAULT_WEBUI_CONFIGS_DIR);
        Files.createDirectories(pipelineDir);

        for (String name : DEFAULT_VALID_PIPELINE) {
            if (!Path.of(name).getFileName().toString().equals(name)) {
                log.error("Invalid pipeline file name: {}", name);
                throw new IllegalArgumentException("Invalid pipeline file name: " + name);
            }
            Path target = pipelineDir.resolve(name);
            ClassPathResource res =
                    new ClassPathResource(
                            "static/pipeline/" + DEFAULT_WEBUI_CONFIGS_DIR + "/" + name);
            if (!res.exists()) {
                log.error("Resource not found: {}", res.getPath());
                throw new IOException("Resource not found: " + res.getPath());
            }
            copyResourceToFile(res, target);
        }
    }

    /*
     * Extracts the specified Python script from the classpath to the installation path. Validates
     * name and copies file atomically when possible, overwriting existing.
     *
     * <p>Existing files will be overwritten atomically (when supported).
     *
     * @param scriptName the name of the script to extract
     * @return the path to the extracted script
     * @throws IllegalArgumentException if the script name is invalid or not allowed
     * @throws IOException if an I/O error occurs
     */
    public Path extractScript(String scriptName) throws IOException {
        // Validate input
        if (scriptName == null || scriptName.trim().isEmpty()) {
            throw new IllegalArgumentException("scriptName must not be null or empty");
        }
        if (scriptName.contains("..") || scriptName.contains("/")) {
            throw new IllegalArgumentException(
                    "scriptName must not contain path traversal characters");
        }
        if (!Path.of(scriptName).getFileName().toString().equals(scriptName)) {
            throw new IllegalArgumentException(
                    "scriptName must not contain path traversal characters");
        }

        if (!DEFAULT_VALID_SCRIPTS.contains(scriptName)) {
            throw new IllegalArgumentException("scriptName must be 'png_to_webp.py'");
        }

        Path scriptsDir = Path.of(InstallationPathConfig.getScriptsPath(), PYTHON_SCRIPTS_DIR);
        Path target = scriptsDir.resolve(scriptName);

        ClassPathResource res =
                new ClassPathResource("static/" + PYTHON_SCRIPTS_DIR + "/" + scriptName);
        byte[] bundled = bundledScript(scriptName, res);
        if (holdsBundledScript(target, bundled)) {
            return target;
        }

        synchronized (BUNDLED_SCRIPTS) {
            if (holdsBundledScript(target, bundled)) {
                return target;
            }
            Files.createDirectories(scriptsDir);
            copyResourceToFile(res, target);
            return target;
        }
    }

    private byte[] bundledScript(String scriptName, ClassPathResource res) throws IOException {
        byte[] cached = BUNDLED_SCRIPTS.get(scriptName);
        if (cached != null) {
            return cached;
        }
        if (!res.exists()) {
            log.error("Resource not found: {}", res.getPath());
            throw new IOException("Resource not found: " + res.getPath());
        }
        byte[] contents;
        try (InputStream in = res.getInputStream()) {
            contents = in.readAllBytes();
        }
        BUNDLED_SCRIPTS.putIfAbsent(scriptName, contents);
        return BUNDLED_SCRIPTS.get(scriptName);
    }

    private boolean holdsBundledScript(Path target, byte[] bundled) {
        try {
            return Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS)
                    && Files.size(target) == bundled.length
                    && Arrays.equals(Files.readAllBytes(target), bundled);
        } catch (IOException e) {
            return false;
        }
    }

    /*
     * Copies a resource from the classpath to a specified target file.
     *
     * @param resource the ClassPathResource to copy
     * @param target the target Path where the resource will be copied
     * @throws IOException if an I/O error occurs during the copy operation
     */
    private void copyResourceToFile(ClassPathResource resource, Path target) throws IOException {
        Path dir = target.getParent();
        Path tmp = Files.createTempFile(dir, target.getFileName().toString(), ".tmp");
        try (InputStream in = resource.getInputStream()) {
            Files.copy(in, tmp, StandardCopyOption.REPLACE_EXISTING);
            try {
                Files.move(tmp, target, StandardCopyOption.ATOMIC_MOVE);
            } catch (AtomicMoveNotSupportedException e) {
                log.warn(
                        "Atomic move not supported, falling back to non-atomic move for {}",
                        target,
                        e);
                Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (FileAlreadyExistsException e) {
            log.debug("File already exists at {}, attempting to replace it.", target);
            Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING);
        } catch (AccessDeniedException e) {
            log.error("Access denied while attempting to copy resource to {}", target, e);
            throw e;
        } catch (FileSystemException e) {
            log.error("File system error occurred while copying resource to {}", target, e);
            throw e;
        } catch (IOException e) {
            log.error("Failed to copy resource to {}", target, e);
            throw e;
        } finally {
            try {
                Files.deleteIfExists(tmp);
            } catch (IOException e) {
                log.warn("Failed to delete temporary file {}", tmp, e);
            }
        }
    }

    public boolean isVersionHigher(String currentVersion, String compareVersion) {
        if (currentVersion == null || compareVersion == null) {
            return false;
        }

        // Split versions into components
        String[] current = currentVersion.split("\\.");
        String[] compare = compareVersion.split("\\.");

        // Get the length of the shorter version array
        int length = Math.min(current.length, compare.length);

        // Compare each component
        for (int i = 0; i < length; i++) {
            int currentPart = Integer.parseInt(current[i]);
            int comparePart = Integer.parseInt(compare[i]);

            if (currentPart > comparePart) {
                return true;
            }
            if (currentPart < comparePart) {
                return false;
            }
        }

        // If all components so far are equal, the longer version is considered higher
        return current.length > compare.length;
    }

    /**
     * Optimizes a PDF using Ghostscript with ebook settings for better e-reader compatibility. Uses
     * -dPDFSETTINGS=/ebook -dFastWebView=true settings to create an optimized PDF.
     *
     * @param inputPdfBytes Original PDF as byte array
     * @return Optimized PDF as byte array
     * @throws IOException if Ghostscript optimization fails
     */
    public byte[] optimizePdfWithGhostscript(byte[] inputPdfBytes) throws IOException {
        Path tempInput = null;
        Path tempOutput = null;

        try {
            tempInput = Files.createTempFile("gs_input_", ".pdf");
            tempOutput = Files.createTempFile("gs_output_", ".pdf");

            Files.write(tempInput, inputPdfBytes);

            List<String> command = new ArrayList<>();
            command.add("gs");
            command.add("-sDEVICE=pdfwrite");
            command.add("-dPDFSETTINGS=/ebook");
            command.add("-dFastWebView=true");
            command.add("-dNOPAUSE");
            command.add("-dQUIET");
            command.add("-dBATCH");
            command.add("-sOutputFile=" + tempOutput.toString());
            command.add(tempInput.toString());

            ProcessExecutor.ProcessExecutorResult result =
                    ProcessExecutor.getInstance(ProcessExecutor.Processes.GHOSTSCRIPT)
                            .runCommandWithOutputHandling(command);

            ExceptionUtils.GhostscriptException detectedError =
                    ExceptionUtils.detectGhostscriptCriticalError(result.getMessages());
            if (detectedError != null) {
                log.warn(
                        "Ghostscript ebook optimization reported a critical error: {}",
                        detectedError.getMessage());
                throw detectedError;
            }

            if (result.getRc() != 0) {
                log.warn(
                        "Ghostscript ebook optimization failed with return code: {}",
                        result.getRc());
                throw ExceptionUtils.createGhostscriptCompressionException(result.getMessages());
            }

            return Files.readAllBytes(tempOutput);

        } catch (Exception e) {
            log.warn("Ghostscript ebook optimization failed", e);
            if (e instanceof ExceptionUtils.GhostscriptException ghostscriptException) {
                throw ghostscriptException;
            }
            throw ExceptionUtils.createGhostscriptCompressionException(e);
        } finally {
            if (tempInput != null) {
                try {
                    Files.deleteIfExists(tempInput);
                } catch (IOException e) {
                    log.warn("Failed to delete temp input file: {}", tempInput, e);
                }
            }
            if (tempOutput != null) {
                try {
                    Files.deleteIfExists(tempOutput);
                } catch (IOException e) {
                    log.warn("Failed to delete temp output file: {}", tempOutput, e);
                }
            }
        }
    }

    public String getLocalNetworkIp() {
        String routed = detectLocalIpViaDefaultRoute();
        if (routed != null) {
            return routed;
        }
        try {
            return selectBestSiteLocalIp(collectInterfaceInfo());
        } catch (Exception e) {
            log.warn("Failed to detect local network IP", e);
            return null;
        }
    }

    private String detectLocalIpViaDefaultRoute() {
        try (DatagramSocket socket = new DatagramSocket()) {
            socket.connect(InetAddress.getByName("8.8.8.8"), 53);
            InetAddress local = socket.getLocalAddress();
            if (local instanceof Inet4Address
                    && !local.isAnyLocalAddress()
                    && !local.isLoopbackAddress()
                    && !local.isLinkLocalAddress()) {
                return local.getHostAddress();
            }
        } catch (Exception e) {
            log.debug("Default-route IP detection failed; will scan interfaces", e);
        }
        return null;
    }

    private List<NetworkInterfaceInfo> collectInterfaceInfo() throws SocketException {
        List<NetworkInterfaceInfo> infos = new ArrayList<>();
        Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
        if (interfaces == null) {
            return infos;
        }
        while (interfaces.hasMoreElements()) {
            NetworkInterface iface = interfaces.nextElement();

            List<String> siteLocalIpv4s = new ArrayList<>();
            Enumeration<InetAddress> addresses = iface.getInetAddresses();
            while (addresses.hasMoreElements()) {
                InetAddress addr = addresses.nextElement();
                if (addr instanceof Inet4Address && addr.isSiteLocalAddress()) {
                    siteLocalIpv4s.add(addr.getHostAddress());
                }
            }
            if (siteLocalIpv4s.isEmpty()) {
                continue;
            }

            try {
                byte[] mac = iface.getHardwareAddress();
                infos.add(
                        new NetworkInterfaceInfo(
                                iface.getName(),
                                iface.getDisplayName(),
                                iface.getIndex(),
                                iface.isUp(),
                                iface.isLoopback(),
                                iface.isPointToPoint(),
                                iface.isVirtual(),
                                mac != null && mac.length > 0,
                                siteLocalIpv4s));
            } catch (SocketException e) {
                log.debug("Skipping interface {} while scanning for local IP", iface.getName(), e);
            }
        }
        return infos;
    }

    static String selectBestSiteLocalIp(List<NetworkInterfaceInfo> interfaces) {
        return interfaces.stream()
                .filter(i -> i.up() && !i.loopback() && !i.pointToPoint() && !i.virtual())
                .filter(i -> !isLikelyVirtualInterface(i.name(), i.displayName()))
                .flatMap(
                        i ->
                                i.siteLocalIpv4s().stream()
                                        .map(
                                                ip ->
                                                        new ScoredAddress(
                                                                ip,
                                                                scoreInterface(i, ip),
                                                                i.index())))
                .max(
                        Comparator.comparingInt(ScoredAddress::score)
                                .thenComparing(
                                        Comparator.comparingInt(ScoredAddress::interfaceIndex)
                                                .reversed()))
                .map(ScoredAddress::ip)
                .orElse(null);
    }

    private static int scoreInterface(NetworkInterfaceInfo iface, String ip) {
        int score = 0;
        if (isLikelyPhysicalInterface(iface.name(), iface.displayName())) {
            score += 100;
        }
        if (iface.hasHardwareAddress()) {
            score += 20;
        }
        if (ip.startsWith("192.168.")) {
            score += 30;
        } else if (ip.startsWith("10.")) {
            score += 20;
        } else {
            score += 5;
        }
        return score;
    }

    static boolean isLikelyVirtualInterface(String name, String displayName) {
        String n = name == null ? "" : name.toLowerCase(Locale.ROOT);
        String d = displayName == null ? "" : displayName.toLowerCase(Locale.ROOT);
        String[] namePrefixes = {
            "tun", "tap", "utun", "veth", "virbr", "vmnet", "docker", "br-", "wg", "ppp", "awdl",
            "llw"
        };
        for (String prefix : namePrefixes) {
            if (n.startsWith(prefix)) {
                return true;
            }
        }
        String[] displayMarkers = {
            "vmware",
            "virtualbox",
            "virtual box",
            "vbox",
            "hyper-v",
            "hyperv",
            "vethernet",
            "windows subsystem for linux",
            "wsl",
            "docker",
            "tap-windows",
            "tunnel",
            "vpn",
            "zerotier",
            "tailscale",
            "bluetooth",
            "teredo",
            "isatap",
            "loopback",
            "pseudo",
            "virtual"
        };
        for (String marker : displayMarkers) {
            if (d.contains(marker)) {
                return true;
            }
        }
        return false;
    }

    private static boolean isLikelyPhysicalInterface(String name, String displayName) {
        String n = name == null ? "" : name.toLowerCase(Locale.ROOT);
        String d = displayName == null ? "" : displayName.toLowerCase(Locale.ROOT);
        return n.startsWith("eth")
                || n.startsWith("en")
                || n.startsWith("wl")
                || n.startsWith("em")
                || d.contains("ethernet")
                || d.contains("wi-fi")
                || d.contains("wifi")
                || d.contains("wireless");
    }

    record NetworkInterfaceInfo(
            String name,
            String displayName,
            int index,
            boolean up,
            boolean loopback,
            boolean pointToPoint,
            boolean virtual,
            boolean hasHardwareAddress,
            List<String> siteLocalIpv4s) {}

    private record ScoredAddress(String ip, int score, int interfaceIndex) {}
}
