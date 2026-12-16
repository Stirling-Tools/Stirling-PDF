package stirling.software.gradle

import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.Path
import java.util.zip.CRC32
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir

import static org.junit.jupiter.api.Assertions.assertArrayEquals
import static org.junit.jupiter.api.Assertions.assertEquals
import static org.junit.jupiter.api.Assertions.assertFalse
import static org.junit.jupiter.api.Assertions.assertTrue

class BootJarNestedJarDeduplicatorTest {
    @TempDir
    Path tempDir

    @Test
    void removesShadowedClassesAndIdenticalResourcesButKeepsDifferingResourcesAndSignedJars() {
        byte[] firstJar = jar([
                'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\n'.bytes,
                'example/Shadowed.class': 'class Shadowed from first'.bytes,
                'META-INF/LICENSE.txt': 'shared license'.bytes,
                'META-INF/services/example.Service': 'example.First\n'.bytes,
                'META-INF/NOTICE.md': 'same notice'.bytes,
        ])
        byte[] secondJar = jar([
                'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\n'.bytes,
                'example/Shadowed.class': 'class Shadowed from second'.bytes,
                'example/SecondOnly.class': 'class SecondOnly'.bytes,
                'META-INF/LICENSE.txt': 'shared license'.bytes,
                'META-INF/services/example.Service': 'example.Second\n'.bytes,
                'META-INF/NOTICE.md': 'different notice'.bytes,
        ])
        byte[] signedJar = jar([
                'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\n'.bytes,
                'META-INF/TEST.SF': 'signature'.bytes,
                'example/Shadowed.class': 'class Shadowed signed copy'.bytes,
                'example/SignedOnly.class': 'class SignedOnly'.bytes,
                'META-INF/NOTICE.md': 'same notice'.bytes,
        ])
        byte[] laterJar = jar([
                'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\n'.bytes,
                'example/SignedOnly.class': 'class SignedOnly later'.bytes,
                'META-INF/NOTICE.md': 'same notice'.bytes,
        ])
        byte[] jarmodeJar = jar([
                'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\n'.bytes,
                'example/Shadowed.class': 'class Shadowed jarmode'.bytes,
        ])

        File bootJar = tempDir.resolve('app.jar').toFile()
        writeZip(bootJar, [
                'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\nMain-Class: launcher\n'.bytes,
                'BOOT-INF/classpath.idx': ('- "BOOT-INF/lib/first.jar"\n' +
                        '- "BOOT-INF/lib/second.jar"\n' +
                        '- "BOOT-INF/lib/signed.jar"\n' +
                        '- "BOOT-INF/lib/later.jar"\n').getBytes(StandardCharsets.UTF_8),
                'BOOT-INF/lib/first.jar': firstJar,
                'BOOT-INF/lib/second.jar': secondJar,
                'BOOT-INF/lib/signed.jar': signedJar,
                'BOOT-INF/lib/later.jar': laterJar,
                'BOOT-INF/lib/jarmode.jar': jarmodeJar,
        ])

        BootJarNestedJarDeduplicator.Summary summary = BootJarNestedJarDeduplicator.dedupe(bootJar)

        assertEquals(2, summary.rewrittenJars)
        assertEquals(1, summary.skippedSignedJars)
        assertEquals(2, summary.removedClasses)
        assertEquals(2, summary.removedResources)
        assertEquals(4, summary.removedEntries)
        assertTrue(summary.removedNestedJarBytes > 0)

        Map<String, byte[]> entries = readZip(bootJar)
        assertArrayEquals(firstJar, entries['BOOT-INF/lib/first.jar'])
        assertArrayEquals(signedJar, entries['BOOT-INF/lib/signed.jar'])
        assertArrayEquals(jarmodeJar, entries['BOOT-INF/lib/jarmode.jar'])

        Map<String, byte[]> second = readZip(entries['BOOT-INF/lib/second.jar'])
        assertFalse(second.containsKey('example/Shadowed.class'))
        assertFalse(second.containsKey('META-INF/LICENSE.txt'))
        assertTrue(second.containsKey('example/SecondOnly.class'))
        assertTrue(second.containsKey('META-INF/services/example.Service'))
        assertTrue(second.containsKey('META-INF/NOTICE.md'))

        Map<String, byte[]> later = readZip(entries['BOOT-INF/lib/later.jar'])
        assertFalse(later.containsKey('example/SignedOnly.class'))
        assertFalse(later.containsKey('META-INF/NOTICE.md'))
        assertTrue(later.containsKey('META-INF/MANIFEST.MF'))

        byte[] firstRun = Files.readAllBytes(bootJar.toPath())
        BootJarNestedJarDeduplicator.Summary rerun = BootJarNestedJarDeduplicator.dedupe(bootJar)
        assertEquals(0, rerun.rewrittenJars)
        assertArrayEquals(firstRun, Files.readAllBytes(bootJar.toPath()))
    }

    private static byte[] jar(Map<String, byte[]> entries) {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream()
        new ZipOutputStream(buffer).withCloseable { ZipOutputStream out ->
            entries.each { String name, byte[] data ->
                ZipEntry entry = new ZipEntry(name)
                entry.setMethod(ZipEntry.STORED)
                entry.setSize(data.length)
                entry.setCompressedSize(data.length)
                CRC32 crc = new CRC32()
                crc.update(data)
                entry.setCrc(crc.value)
                out.putNextEntry(entry)
                out.write(data)
                out.closeEntry()
            }
        }
        return buffer.toByteArray()
    }

    private static void writeZip(File file, Map<String, byte[]> entries) {
        new ZipOutputStream(new FileOutputStream(file)).withCloseable { ZipOutputStream out ->
            entries.each { String name, byte[] data ->
                ZipEntry entry = new ZipEntry(name)
                entry.setMethod(ZipEntry.STORED)
                entry.setSize(data.length)
                entry.setCompressedSize(data.length)
                CRC32 crc = new CRC32()
                crc.update(data)
                entry.setCrc(crc.value)
                out.putNextEntry(entry)
                out.write(data)
                out.closeEntry()
            }
        }
    }

    private static Map<String, byte[]> readZip(byte[] bytes) {
        Map<String, byte[]> entries = new LinkedHashMap<>()
        new ZipInputStream(new ByteArrayInputStream(bytes)).withCloseable { ZipInputStream zip ->
            ZipEntry entry
            while ((entry = zip.nextEntry) != null) {
                entries[entry.name] = zip.readAllBytes()
                zip.closeEntry()
            }
        }
        return entries
    }

    private static Map<String, byte[]> readZip(File file) {
        Map<String, byte[]> entries = new LinkedHashMap<>()
        new ZipFile(file).withCloseable { ZipFile zip ->
            zip.entries().each { ZipEntry entry ->
                entries[entry.name] = zip.getInputStream(entry).readAllBytes()
            }
        }
        return entries
    }
}
