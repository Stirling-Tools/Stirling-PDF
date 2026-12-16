package stirling.software.gradle

import org.junit.jupiter.api.Test

import static org.junit.jupiter.api.Assertions.assertFalse
import static org.junit.jupiter.api.Assertions.assertTrue

class CommonsCompressJarSlimmerTaskTest {

    @Test
    void dropsUnusedArchiversCompressorsAndHelperClasses() {
        assertTrue(CommonsCompressJarSlimmerTask.shouldDrop('org/apache/commons/compress/archivers/sevenz/SevenZFile.class'))
        assertTrue(CommonsCompressJarSlimmerTask.shouldDrop('org/apache/commons/compress/archivers/tar/TarArchiveEntry.class'))
        assertTrue(CommonsCompressJarSlimmerTask.shouldDrop('org/apache/commons/compress/compressors/gzip/GzipCompressorInputStream.class'))
        assertTrue(CommonsCompressJarSlimmerTask.shouldDrop('org/apache/commons/compress/compressors/bzip2/BZip2CompressorOutputStream.class'))
        assertTrue(CommonsCompressJarSlimmerTask.shouldDrop('org/apache/commons/compress/compressors/CompressorStreamFactory.class'))
        assertTrue(CommonsCompressJarSlimmerTask.shouldDrop('org/apache/commons/compress/archivers/ArchiveStreamFactory.class'))
        assertTrue(CommonsCompressJarSlimmerTask.shouldDrop('org/apache/commons/compress/archivers/zip/ParallelScatterZipCreator.class'))
        assertTrue(CommonsCompressJarSlimmerTask.shouldDrop('org/apache/commons/compress/changes/ChangeSet.class'))
        assertTrue(CommonsCompressJarSlimmerTask.shouldDrop('org/apache/commons/compress/java/util/jar/Pack200.class'))
        assertTrue(CommonsCompressJarSlimmerTask.shouldDrop('org/apache/commons/compress/compressors/package-info.class'))
        assertTrue(CommonsCompressJarSlimmerTask.shouldDrop('META-INF/versions/9/module-info.class'))
    }

    @Test
    void keepsZipSupportAndTheFourZipCompressionStreams() {
        assertFalse(CommonsCompressJarSlimmerTask.shouldDrop('org/apache/commons/compress/archivers/zip/ZipFile.class'))
        assertFalse(CommonsCompressJarSlimmerTask.shouldDrop('org/apache/commons/compress/archivers/zip/ZipArchiveInputStream.class'))
        assertFalse(CommonsCompressJarSlimmerTask.shouldDrop('org/apache/commons/compress/archivers/zip/ZipArchiveOutputStream.class'))
        assertFalse(CommonsCompressJarSlimmerTask.shouldDrop('org/apache/commons/compress/compressors/bzip2/BZip2CompressorInputStream.class'))
        assertFalse(CommonsCompressJarSlimmerTask.shouldDrop('org/apache/commons/compress/compressors/deflate64/Deflate64CompressorInputStream.class'))
        assertFalse(CommonsCompressJarSlimmerTask.shouldDrop('org/apache/commons/compress/compressors/xz/XZCompressorInputStream.class'))
        assertFalse(CommonsCompressJarSlimmerTask.shouldDrop('org/apache/commons/compress/compressors/zstandard/ZstdCompressorInputStream.class'))
        assertFalse(CommonsCompressJarSlimmerTask.shouldDrop('org/apache/commons/compress/utils/IOUtils.class'))
        assertFalse(CommonsCompressJarSlimmerTask.shouldDrop('META-INF/MANIFEST.MF'))
        assertFalse(CommonsCompressJarSlimmerTask.shouldDrop('META-INF/maven/org.apache.commons/commons-compress/pom.properties'))
    }
}
