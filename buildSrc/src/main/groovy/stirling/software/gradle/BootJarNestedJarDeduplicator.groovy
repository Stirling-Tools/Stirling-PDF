package stirling.software.gradle

import java.nio.charset.StandardCharsets
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.util.zip.CRC32
import java.util.zip.Deflater
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream
import org.gradle.api.GradleException

/**
 * Reclaims duplicate entries from the nested dependency jars of a Spring Boot executable jar.
 *
 * <p>Classes are looked up from the first nested jar on the classpath, so a later jar's copy of the
 * same class path can never be loaded; later copies are removed. A later non-class resource is
 * removed only when its size and CRC match the first copy, so service descriptors and Spring
 * metadata that are concatenated across jars keep their own contents. Jars carrying signature
 * files are never rewritten, because changing their contents would invalidate the signature. Jars
 * omitted from {@code BOOT-INF/classpath.idx} (the jarmode tools jar) are left alone.
 */
class BootJarNestedJarDeduplicator {
    private static final String LIB_PREFIX = 'BOOT-INF/lib/'
    private static final String CLASSPATH_INDEX = 'BOOT-INF/classpath.idx'
    private static final Set<String> SIGNATURE_SUFFIXES = ['.SF', '.DSA', '.RSA', '.EC'] as Set<String>
    private static final Set<String> ALWAYS_KEEP_RESOURCES = ['META-INF/MANIFEST.MF'] as Set<String>

    static class Summary {
        int rewrittenJars
        int skippedSignedJars
        int removedClasses
        int removedResources
        long removedNestedJarBytes
        int removedEntries
    }

    static Summary dedupe(File bootJar) {
        Summary summary = new Summary()
        if (!bootJar.isFile()) {
            return summary
        }

        Path tempDir = Files.createTempDirectory('bootjar-dedupe')
        Path scratch = tempDir.resolve('lib.jar')
        Path replacementJar = tempDir.resolve('bootJar.tmp')
        ZipFile outer = new ZipFile(bootJar)
        try {
            List<String> libraries = readClasspathOrder(outer)
            Map<String, byte[]> replacements = new LinkedHashMap<>()
            Set<String> seenClasses = new HashSet<>()
            Map<String, Long> seenResourceFingerprints = new HashMap<>()

            for (String library : libraries) {
                ZipEntry libraryEntry = outer.getEntry(library)
                if (libraryEntry == null || libraryEntry.isDirectory()) {
                    continue
                }
                byte[] jarBytes = readEntry(outer, libraryEntry)
                Files.write(scratch, jarBytes)
                ZipFile nested = new ZipFile(scratch.toFile())
                try {
                    Set<String> drops = new LinkedHashSet<>()
                    int droppedClasses = 0
                    int droppedResources = 0
                    for (ZipEntry entry : Collections.list(nested.entries())) {
                        if (entry.isDirectory()) {
                            continue
                        }
                        String name = entry.name
                        if (name.endsWith('.class')) {
                            if (!seenClasses.add(name)) {
                                drops.add(name)
                                droppedClasses++
                            }
                        } else if (!isMergeCriticalResource(name)) {
                            long fingerprint = fingerprint(entry)
                            Long first = seenResourceFingerprints.putIfAbsent(name, fingerprint)
                            if (first != null && first.longValue() == fingerprint) {
                                drops.add(name)
                                droppedResources++
                            }
                        }
                    }
                    if (drops.isEmpty()) {
                        continue
                    }
                    if (isSignedJar(nested)) {
                        summary.skippedSignedJars++
                        continue
                    }
                    byte[] rewritten = rewriteJar(nested, drops)
                    replacements.put(library, rewritten)
                    summary.rewrittenJars++
                    summary.removedClasses += droppedClasses
                    summary.removedResources += droppedResources
                    summary.removedEntries += drops.size()
                    summary.removedNestedJarBytes += jarBytes.length - rewritten.length
                } finally {
                    nested.close()
                }
            }

            if (!replacements.isEmpty()) {
                rewriteOuterJar(outer, bootJar, replacementJar, replacements)
            }
        } finally {
            outer.close()
            deleteRecursively(tempDir)
        }
        return summary
    }

    private static List<String> readClasspathOrder(ZipFile outer) {
        ZipEntry index = outer.getEntry(CLASSPATH_INDEX)
        if (index == null) {
            return Collections.emptyList()
        }
        String text = new String(readEntry(outer, index), StandardCharsets.UTF_8)
        List<String> libraries = []
        text.eachLine { String line ->
            def matcher = line =~ /"([^"]+)"/
            if (matcher.find()) {
                String path = matcher.group(1)
                if (path.startsWith(LIB_PREFIX) && path.endsWith('.jar')) {
                    libraries.add(path)
                }
            }
        }
        return libraries
    }

    private static boolean isMergeCriticalResource(String name) {
        return ALWAYS_KEEP_RESOURCES.contains(name) ||
                name.startsWith('META-INF/services/') ||
                name.startsWith('META-INF/spring')
    }

    private static boolean isSignedJar(ZipFile jar) {
        for (ZipEntry entry : Collections.list(jar.entries())) {
            String name = entry.name.toUpperCase(Locale.ROOT)
            if (!name.startsWith('META-INF/')) {
                continue
            }
            String fileName = name.substring('META-INF/'.length())
            if (fileName.contains('/')) {
                continue
            }
            if (SIGNATURE_SUFFIXES.any { String suffix -> fileName.endsWith(suffix) }) {
                return true
            }
        }
        return false
    }

    private static long fingerprint(ZipEntry entry) {
        return (entry.size << 32) ^ (entry.crc & 0xffffffffL)
    }

    private static byte[] rewriteJar(ZipFile jar, Set<String> drops) {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream()
        ZipOutputStream out = new ZipOutputStream(buffer)
        try {
            for (ZipEntry entry : Collections.list(jar.entries())) {
                if (entry.isDirectory()) {
                    writeDirectory(out, entry)
                    continue
                }
                if (drops.contains(entry.name)) {
                    continue
                }
                byte[] data = readEntry(jar, entry)
                ZipEntry copy = baseEntry(entry)
                if (entry.method == ZipEntry.STORED) {
                    setStored(copy, data)
                } else {
                    setDeflated(copy, data)
                }
                out.putNextEntry(copy)
                out.write(data)
                out.closeEntry()
            }
        } finally {
            out.close()
        }
        return buffer.toByteArray()
    }

    private static void rewriteOuterJar(
            ZipFile outer, File originalFile, Path replacementFile, Map<String, byte[]> replacements) {
        OutputStream fileOut = Files.newOutputStream(replacementFile)
        ZipOutputStream out = new ZipOutputStream(new BufferedOutputStream(fileOut))
        try {
            if (outer.comment != null) {
                out.setComment(outer.comment)
            }
            for (ZipEntry entry : Collections.list(outer.entries())) {
                if (entry.isDirectory()) {
                    writeDirectory(out, entry)
                    continue
                }
                ZipEntry copy = baseEntry(entry)
                byte[] replacement = replacements.get(entry.name)
                if (replacement != null) {
                    setStored(copy, replacement)
                    out.putNextEntry(copy)
                    out.write(replacement)
                    out.closeEntry()
                } else if (entry.method == ZipEntry.STORED) {
                    copy.setMethod(ZipEntry.STORED)
                    copy.setSize(entry.size)
                    copy.setCompressedSize(entry.compressedSize)
                    copy.setCrc(entry.crc)
                    out.putNextEntry(copy)
                    InputStream input = outer.getInputStream(entry)
                    try {
                        input.transferTo(out)
                    } finally {
                        input.close()
                    }
                    out.closeEntry()
                } else {
                    byte[] data = readEntry(outer, entry)
                    setDeflated(copy, data)
                    out.putNextEntry(copy)
                    out.write(data)
                    out.closeEntry()
                }
            }
        } finally {
            out.close()
        }

        try {
            copyPermissions(originalFile.toPath(), replacementFile)
            try {
                Files.move(replacementFile, originalFile.toPath(),
                        StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
            } catch (AtomicMoveNotSupportedException ignored) {
                Files.move(replacementFile, originalFile.toPath(), StandardCopyOption.REPLACE_EXISTING)
            }
        } catch (IOException e) {
            throw new GradleException("Failed to replace ${originalFile} with deduplicated boot jar", e)
        }
    }

    private static void copyPermissions(Path source, Path target) {
        try {
            Files.setPosixFilePermissions(target, Files.getPosixFilePermissions(source))
        } catch (UnsupportedOperationException ignored) {
            // Non-POSIX file systems have no permission bits to preserve.
        }
    }

    private static ZipEntry baseEntry(ZipEntry source) {
        ZipEntry copy = new ZipEntry(source.name)
        copy.setTime(source.time)
        if (source.comment != null) {
            copy.setComment(source.comment)
        }
        return copy
    }

    private static void writeDirectory(ZipOutputStream out, ZipEntry entry) {
        ZipEntry copy = baseEntry(entry)
        copy.setMethod(ZipEntry.STORED)
        copy.setSize(0)
        copy.setCompressedSize(0)
        copy.setCrc(0)
        out.putNextEntry(copy)
        out.closeEntry()
    }

    private static void setStored(ZipEntry entry, byte[] data) {
        entry.setMethod(ZipEntry.STORED)
        entry.setSize(data.length)
        entry.setCompressedSize(data.length)
        CRC32 crc = new CRC32()
        crc.update(data)
        entry.setCrc(crc.value)
    }

    /**
     * Supplies the compressed size up front so {@link ZipOutputStream} writes sizes in the local
     * header instead of appending a 16-byte data descriptor to every entry. The size is measured
     * with the same raw {@link Deflater} settings the stream uses, so its check cannot disagree.
     */
    private static void setDeflated(ZipEntry entry, byte[] data) {
        entry.setMethod(ZipEntry.DEFLATED)
        entry.setSize(data.length)
        entry.setCompressedSize(deflatedSize(data))
        CRC32 crc = new CRC32()
        crc.update(data)
        entry.setCrc(crc.value)
    }

    private static int deflatedSize(byte[] data) {
        Deflater deflater = new Deflater(Deflater.DEFAULT_COMPRESSION, true)
        try {
            deflater.setInput(data)
            deflater.finish()
            byte[] buffer = new byte[8192]
            int total = 0
            while (!deflater.finished()) {
                int written = deflater.deflate(buffer)
                total += written
            }
            return total
        } finally {
            deflater.end()
        }
    }

    private static byte[] readEntry(ZipFile jar, ZipEntry entry) {
        InputStream input = jar.getInputStream(entry)
        try {
            return input.readAllBytes()
        } finally {
            input.close()
        }
    }

    private static void deleteRecursively(Path dir) {
        Files.walk(dir).sorted(Comparator.reverseOrder()).each { Path path ->
            try {
                Files.deleteIfExists(path)
            } catch (IOException ignored) {
                // Best-effort temp cleanup.
            }
        }
    }
}
