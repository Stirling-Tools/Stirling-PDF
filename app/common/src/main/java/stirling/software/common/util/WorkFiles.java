package stirling.software.common.util;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.channels.Channels;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.FileAttribute;
import java.nio.file.attribute.PosixFileAttributeView;
import java.nio.file.attribute.PosixFilePermission;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.EnumSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

import lombok.experimental.UtilityClass;
import lombok.extern.slf4j.Slf4j;

/**
 * Directories and files the app uses while it works on a document. Anything created here is
 * owner-only on POSIX; elsewhere it inherits the parent directory's access rules.
 */
@Slf4j
@UtilityClass
public class WorkFiles {

    private static final Set<PosixFilePermission> OWNER_DIRECTORY =
            PosixFilePermissions.fromString("rwx------");
    private static final Set<PosixFilePermission> OWNER_FILE =
            PosixFilePermissions.fromString("rw-------");
    private static final int ROOT_UID = 0;
    private static final Set<StandardOpenOption> WRITE_IN_PLACE =
            EnumSet.of(
                    StandardOpenOption.CREATE,
                    StandardOpenOption.TRUNCATE_EXISTING,
                    StandardOpenOption.WRITE);

    private static final Map<Path, Integer> PROCESS_UIDS = new ConcurrentHashMap<>();

    /**
     * Writes the rest of {@code in} to {@code target} and returns the bytes written. An existing
     * file is truncated and written in place, so it keeps its attributes. {@code in} is left open.
     */
    public static long copy(InputStream in, Path target) throws IOException {
        try (OutputStream out =
                Channels.newOutputStream(
                        Files.newByteChannel(
                                target, WRITE_IN_PLACE, ownerOnly(target, OWNER_FILE)))) {
            return in.transferTo(out);
        }
    }

    /**
     * {@link #copy(InputStream, Path)} for a source that is already a file. The two must be
     * different files, as the target is emptied first.
     */
    public static long copy(Path source, Path target) throws IOException {
        try (InputStream in = Files.newInputStream(source)) {
            return copy(in, target);
        }
    }

    /**
     * Creates {@code dir} if it is missing. An existing directory keeps its permissions: an
     * operator who configured it may share it on purpose.
     */
    public static void createDirectory(Path dir) throws IOException {
        if (Files.isDirectory(dir)) {
            return;
        }
        Path parent = dir.toAbsolutePath().getParent();
        if (parent != null) {
            Files.createDirectories(parent);
        }
        try {
            Files.createDirectory(dir, ownerOnly(dir, OWNER_DIRECTORY));
        } catch (FileAlreadyExistsException e) {
            if (!Files.isDirectory(dir)) {
                throw e;
            }
        }
    }

    /**
     * {@link #createDirectory} for one of the app's own default locations, which nothing else has a
     * reason to use: an existing directory is made owner-only too. A link is taken as an operator's
     * choice, so the directory it leads to is left alone.
     *
     * @throws IOException if the directory, or a link in its place, belongs to an account other
     *     than root or the one running the app
     */
    public static void createDefaultDirectory(Path dir) throws IOException {
        createDirectory(dir);
        if (isPosix(dir)) {
            claim(dir, uid(dir), processUid(dir));
        }
    }

    static void claim(Path dir, int owner, int processUid) throws IOException {
        boolean ours = owner == processUid;
        if (!ours && owner != ROOT_UID) {
            throw new IOException(
                    dir + " belongs to another account. Remove it or configure another path.");
        }
        // Root-owned but not ours is a container volume mount: usable, but not ours to change.
        if (!ours
                || Files.isSymbolicLink(dir)
                || OWNER_DIRECTORY.containsAll(Files.getPosixFilePermissions(dir))) {
            return;
        }
        try {
            Files.setPosixFilePermissions(dir, OWNER_DIRECTORY);
        } catch (IOException e) {
            log.debug("Using {} with the permissions it was mounted with", dir, e);
        }
    }

    private static int uid(Path path) throws IOException {
        return (Integer) Files.getAttribute(path, "unix:uid", LinkOption.NOFOLLOW_LINKS);
    }

    /**
     * The account files in {@code dir} are created as. Read from a file because a container's uid
     * often has no name to look up, and per directory because network mounts map accounts.
     */
    private static int processUid(Path dir) throws IOException {
        Integer uid = PROCESS_UIDS.get(dir);
        if (uid == null) {
            Path probe = Files.createTempFile(dir, "stirling-pdf-", null);
            try {
                uid = uid(probe);
            } finally {
                Files.deleteIfExists(probe);
            }
            PROCESS_UIDS.put(dir, uid);
        }
        return uid;
    }

    private static FileAttribute<?>[] ownerOnly(Path path, Set<PosixFilePermission> permissions) {
        return isPosix(path)
                ? new FileAttribute<?>[] {PosixFilePermissions.asFileAttribute(permissions)}
                : new FileAttribute<?>[0];
    }

    /** Works for a path that does not exist yet, as it only asks which view the provider has. */
    private static boolean isPosix(Path path) {
        return Files.getFileAttributeView(path, PosixFileAttributeView.class) != null;
    }
}
