package stirling.software.gradle

import groovy.transform.CompileStatic
import org.gradle.api.GradleException
import org.gradle.api.artifacts.transform.InputArtifact
import org.gradle.api.artifacts.transform.TransformAction
import org.gradle.api.artifacts.transform.TransformOutputs
import org.gradle.api.artifacts.transform.TransformParameters
import org.gradle.api.attributes.Attribute
import org.gradle.api.file.FileSystemLocation
import org.gradle.api.provider.Provider
import org.gradle.api.tasks.Classpath
import org.gradle.work.DisableCachingByDefault
import org.objectweb.asm.ClassReader
import org.objectweb.asm.ClassVisitor
import org.objectweb.asm.ClassWriter
import org.objectweb.asm.MethodVisitor
import org.objectweb.asm.Opcodes

import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream

/**
 * Makes veraPDF's parser create its temp files through {@code java.nio.file.Files}, as the app does.
 * Every other jar passes through untouched.
 */
@CompileStatic
@DisableCachingByDefault(because = 'Rewriting one small jar is quicker than fetching it')
abstract class LibraryTempFiles implements TransformAction<TransformParameters.None> {

    static final Attribute<Boolean> APPLIED = Attribute.of('stirling.libraryTempFiles', Boolean)

    private static final String MARKER_CLASS = 'org/verapdf/io/InternalInputStream.class'
    private static final List<String> CALLERS = [
            MARKER_CLASS,
            'org/verapdf/io/InternalOutputStream.class',
            'org/verapdf/cos/COSDocument.class',
    ]

    @Classpath
    @InputArtifact
    abstract Provider<FileSystemLocation> getInputArtifact()

    @Override
    void transform(TransformOutputs outputs) {
        File jar = inputArtifact.get().asFile
        if (!jar.name.startsWith('parser-') || !hasEntry(jar, MARKER_CLASS)) {
            outputs.file(inputArtifact)
            return
        }
        rewrite(jar, outputs.file(jar.name))
    }

    static void rewrite(File source, File target) {
        Set<String> missing = new LinkedHashSet<>(CALLERS)
        new ZipFile(source).withCloseable { ZipFile zip ->
            new ZipOutputStream(target.newOutputStream()).withCloseable { ZipOutputStream out ->
                for (ZipEntry entry : zip.entries().toList()) {
                    byte[] content = zip.getInputStream(entry).withCloseable { it.readAllBytes() }
                    if (entry.name.endsWith('.class')) {
                        byte[] rewritten = rewriteClass(content)
                        if (rewritten != null) {
                            missing.remove(entry.name)
                            content = rewritten
                        }
                    }
                    ZipEntry copy = new ZipEntry(entry.name)
                    copy.time = entry.time
                    out.putNextEntry(copy)
                    out.write(content)
                    out.closeEntry()
                }
            }
        }
        if (!missing.isEmpty()) {
            throw new GradleException(
                    "${source.name} no longer creates temp files in ${missing}. Check where it does now and update LibraryTempFiles.")
        }
    }

    /** Returns null when the class has nothing to rewrite. */
    private static byte[] rewriteClass(byte[] original) {
        ClassReader reader = new ClassReader(original)
        ClassWriter writer = new ClassWriter(reader, ClassWriter.COMPUTE_MAXS)
        Rewriter rewriter = new Rewriter(writer)
        reader.accept(rewriter, 0)
        return rewriter.changed ? writer.toByteArray() : null
    }

    private static boolean hasEntry(File jar, String name) {
        return new ZipFile(jar).withCloseable { ZipFile zip -> zip.getEntry(name) != null }
    }

    @CompileStatic
    private static class Rewriter extends ClassVisitor {
        boolean changed

        Rewriter(ClassVisitor next) {
            super(Opcodes.ASM9, next)
        }

        @Override
        MethodVisitor visitMethod(int access, String name, String descriptor, String signature, String[] exceptions) {
            return new CallRewriter(this, super.visitMethod(access, name, descriptor, signature, exceptions))
        }
    }

    @CompileStatic
    private static class CallRewriter extends MethodVisitor {
        private final Rewriter owner

        CallRewriter(Rewriter owner, MethodVisitor next) {
            super(Opcodes.ASM9, next)
            this.owner = owner
        }

        @Override
        void visitMethodInsn(int opcode, String type, String name, String descriptor, boolean isInterface) {
            if (type != 'java/io/File' || name != 'createTempFile') {
                super.visitMethodInsn(opcode, type, name, descriptor, isInterface)
                return
            }
            if (descriptor != '(Ljava/lang/String;Ljava/lang/String;)Ljava/io/File;') {
                throw new GradleException("Unexpected File.createTempFile${descriptor}")
            }
            visitInsn(Opcodes.ICONST_0)
            visitTypeInsn(Opcodes.ANEWARRAY, 'java/nio/file/attribute/FileAttribute')
            super.visitMethodInsn(
                    Opcodes.INVOKESTATIC,
                    'java/nio/file/Files',
                    'createTempFile',
                    '(Ljava/lang/String;Ljava/lang/String;[Ljava/nio/file/attribute/FileAttribute;)Ljava/nio/file/Path;',
                    false)
            super.visitMethodInsn(
                    Opcodes.INVOKEINTERFACE, 'java/nio/file/Path', 'toFile', '()Ljava/io/File;', true)
            owner.changed = true
        }
    }
}
