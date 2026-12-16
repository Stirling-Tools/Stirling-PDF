package stirling.software.gradle

import org.gradle.api.DefaultTask
import org.gradle.api.file.RegularFileProperty
import org.gradle.api.tasks.InputFile
import org.gradle.api.tasks.OutputFile
import org.gradle.api.tasks.PathSensitive
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.TaskAction

import java.time.LocalDateTime
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream

/**
 * Shrinks the bundled commons-compress jar before bootJar packages it.
 *
 * Stirling-PDF and POI only touch the zip archive support plus the four zip
 * compression input streams. All other archivers, compressor providers,
 * output streams, Pack200 support and unused utilities are unreachable.
 */
abstract class CommonsCompressJarSlimmerTask extends DefaultTask {

    private static final LocalDateTime ENTRY_TIME = LocalDateTime.of(1980, 2, 1, 0, 0)

    private static final List<String> DROP_PREFIXES = [
        'META-INF/versions/',
        'org/apache/commons/compress/archivers/arj/',
        'org/apache/commons/compress/archivers/sevenz/',
        'org/apache/commons/compress/archivers/tar/',
        'org/apache/commons/compress/archivers/dump/',
        'org/apache/commons/compress/archivers/cpio/',
        'org/apache/commons/compress/archivers/ar/',
        'org/apache/commons/compress/archivers/jar/',
        'org/apache/commons/compress/archivers/examples/',
        'org/apache/commons/compress/changes/',
        'org/apache/commons/compress/java/util/jar/',
        'org/apache/commons/compress/compressors/lzma/',
        'org/apache/commons/compress/compressors/snappy/',
        'org/apache/commons/compress/compressors/pack200/',
        'org/apache/commons/compress/compressors/brotli/',
        'org/apache/commons/compress/compressors/gzip/',
        'org/apache/commons/compress/compressors/lz4/',
        'org/apache/commons/compress/compressors/lz77support/',
        'org/apache/commons/compress/compressors/lzw/',
        'org/apache/commons/compress/compressors/z/',
        'org/apache/commons/compress/compressors/deflate/',
        'org/apache/commons/compress/harmony/',
        'org/apache/commons/compress/parallel/',
        'org/apache/commons/compress/archivers/zip/ParallelScatterZipCreator',
        'org/apache/commons/compress/archivers/zip/ScatterZipOutputStream',
        'org/apache/commons/compress/archivers/zip/ZipArchiveEntryRequest',
    ]

    private static final Set<String> DROP_FILES = [
        'META-INF/LICENSE.txt',
        'META-INF/NOTICE.txt',
        'META-INF/INDEX.LIST',
        'META-INF/maven/org.apache.commons/commons-compress/pom.xml',
        'module-info.class',
        'org/apache/commons/compress/archivers/Lister.class',
        'org/apache/commons/compress/archivers/zip/DefaultBackingStoreSupplier.class',
        'org/apache/commons/compress/archivers/zip/ScatterStatistics.class',
        'org/apache/commons/compress/compressors/CompressorException.class',
        'org/apache/commons/compress/compressors/CompressorStreamFactory.class',
        'org/apache/commons/compress/compressors/CompressorStreamProvider.class',
        'org/apache/commons/compress/compressors/FileNameUtil.class',
        'org/apache/commons/compress/compressors/bzip2/BZip2Utils.class',
        'org/apache/commons/compress/compressors/xz/XZUtils.class',
        'org/apache/commons/compress/compressors/xz/XZUtils$CachedAvailability.class',
        'org/apache/commons/compress/compressors/zstandard/ZstdConstants.class',
        'org/apache/commons/compress/compressors/zstandard/ZstdUtils.class',
        'org/apache/commons/compress/compressors/zstandard/ZstdUtils$CachedAvailability.class',
        'org/apache/commons/compress/archivers/ArchiveStreamFactory.class',
        'org/apache/commons/compress/utils/BoundedInputStream.class',
        'org/apache/commons/compress/utils/CRC32VerifyingInputStream.class',
        'org/apache/commons/compress/utils/CharsetNames.class',
        'org/apache/commons/compress/utils/Charsets.class',
        'org/apache/commons/compress/utils/ChecksumCalculatingInputStream.class',
        'org/apache/commons/compress/utils/ChecksumVerifyingInputStream.class',
        'org/apache/commons/compress/utils/CloseShieldFilterInputStream.class',
        'org/apache/commons/compress/utils/CountingInputStream.class',
        'org/apache/commons/compress/utils/CountingOutputStream.class',
        'org/apache/commons/compress/utils/FileNameUtils.class',
        'org/apache/commons/compress/utils/Iterators.class',
        'org/apache/commons/compress/utils/Lists.class',
        'org/apache/commons/compress/utils/OsgiUtils.class',
        'org/apache/commons/compress/utils/ServiceLoaderIterator.class',
        'org/apache/commons/compress/utils/SkipShieldingInputStream.class',
        'org/apache/commons/compress/utils/TimeUtils.class',
    ]

    @InputFile
    @PathSensitive(PathSensitivity.NONE)
    abstract RegularFileProperty getInputJar()

    @OutputFile
    abstract RegularFileProperty getOutputJar()

    @TaskAction
    void slim() {
        File input = inputJar.get().asFile
        File output = outputJar.get().asFile
        output.parentFile.mkdirs()
        ZipFile zip = new ZipFile(input)
        try {
            new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(output))).withCloseable { ZipOutputStream out ->
                zip.entries().each { ZipEntry entry ->
                    if (entry.isDirectory() || shouldDrop(entry.name)) {
                        return
                    }
                    ZipEntry kept = new ZipEntry(entry.name)
                    kept.setTimeLocal(ENTRY_TIME)
                    out.putNextEntry(kept)
                    zip.getInputStream(entry).withCloseable { InputStream stream ->
                        stream.transferTo(out)
                    }
                    out.closeEntry()
                }
            }
        } finally {
            zip.close()
        }
    }

    static boolean shouldDrop(String name) {
        if (DROP_FILES.contains(name) || name.endsWith('package-info.class')) {
            return true
        }
        if (name.startsWith('META-INF/maven/') && name.endsWith('/pom.xml')) {
            return true
        }
        if (DROP_PREFIXES.any { String prefix -> name.startsWith(prefix) }) {
            return true
        }
        return name.contains('/compressors/') &&
            (name.endsWith('CompressorOutputStream.class') || name.contains('CompressorOutputStream$'))
    }
}
