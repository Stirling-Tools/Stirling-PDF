package stirling.software.gradle

import org.gradle.api.GradleException
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import org.objectweb.asm.ClassWriter
import org.objectweb.asm.MethodVisitor
import org.objectweb.asm.Opcodes

import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream

import static org.junit.jupiter.api.Assertions.assertEquals
import static org.junit.jupiter.api.Assertions.assertThrows
import static org.junit.jupiter.api.Assertions.assertTrue

class LibraryTempFilesTest {

    private static final List<String> CALLERS = [
            'org/verapdf/io/InternalInputStream',
            'org/verapdf/io/InternalOutputStream',
            'org/verapdf/cos/COSDocument',
    ]

    @TempDir
    File dir

    @Test
    void rewrittenClassesStillCreateTempFilesAndOtherEntriesAreKept() {
        File target = new File(dir, 'target.jar')

        LibraryTempFiles.rewrite(jar(CALLERS), target)

        new ZipFile(target).withCloseable { zip ->
            assertEquals('kept', zip.getInputStream(zip.getEntry('notes.txt')).text)
        }
        new URLClassLoader([target.toURI().toURL()] as URL[], (ClassLoader) null).withCloseable { loader ->
            CALLERS.each {
                File created = (File) loader.loadClass(it.replace('/', '.')).getMethod('create').invoke(null)
                assertTrue(created.delete())
            }
        }
    }

    @Test
    void aCallerThatNoLongerCreatesTempFilesFailsTheBuild() {
        GradleException failure = assertThrows(GradleException) {
            LibraryTempFiles.rewrite(jar(CALLERS.take(2)), new File(dir, 'target.jar'))
        }
        assertTrue(failure.message.contains('COSDocument'))
    }

    private File jar(List<String> classes) {
        File jar = new File(dir, 'parser-1.jar')
        new ZipOutputStream(jar.newOutputStream()).withCloseable { out ->
            classes.each {
                out.putNextEntry(new ZipEntry("${it}.class"))
                out.write(classCreatingATempFile(it))
            }
            out.putNextEntry(new ZipEntry('notes.txt'))
            out.write('kept'.bytes)
        }
        return jar
    }

    private static byte[] classCreatingATempFile(String name) {
        ClassWriter writer = new ClassWriter(ClassWriter.COMPUTE_MAXS)
        writer.visit(Opcodes.V1_8, Opcodes.ACC_PUBLIC, name, null, 'java/lang/Object', null)
        MethodVisitor method = writer.visitMethod(
                Opcodes.ACC_PUBLIC | Opcodes.ACC_STATIC, 'create', '()Ljava/io/File;', null, null)
        method.visitCode()
        method.visitLdcInsn('prefix')
        method.visitLdcInsn('.pdf')
        method.visitMethodInsn(
                Opcodes.INVOKESTATIC, 'java/io/File', 'createTempFile',
                '(Ljava/lang/String;Ljava/lang/String;)Ljava/io/File;', false)
        method.visitInsn(Opcodes.ARETURN)
        method.visitMaxs(0, 0)
        method.visitEnd()
        writer.visitEnd()
        return writer.toByteArray()
    }
}
