package stirling.software.SPDF.service.pkcs11;

import java.lang.reflect.Array;
import java.lang.reflect.Constructor;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;

import stirling.software.SPDF.service.keysource.Pkcs11TokenText;

/**
 * {@link Pkcs11Module} over the JDK's own PKCS#11 wrapper, the one SunPKCS11 signs through. Sharing
 * it matters: {@code PKCS11.getInstance} keeps one instance per module path and calls {@code
 * C_Initialize} once, so reading token info here never races the provider's initialisation.
 *
 * <p>The wrapper is internal to {@code jdk.crypto.cryptoki} and javac's {@code --release} forbids
 * exporting it at compile time, so it is reached by reflection. At run time the package must be
 * exported to the unnamed module: the boot jar's manifest does that with {@code Add-Exports}, and
 * the Gradle test and bootRun tasks pass {@code --add-exports}. Without it {@link #open} fails and
 * callers fall back to asking for the PIN first.
 */
final class JdkPkcs11Module implements Pkcs11Module {

    private static final String WRAPPER = "sun.security.pkcs11.wrapper.";

    // OASIS PKCS#11 v3.1: flags, attribute types, object classes and return values.
    private static final long CKF_OS_LOCKING_OK = 0x2L;
    private static final long CKF_SERIAL_SESSION = 0x4L;
    private static final long CKA_CLASS = 0x0L;
    private static final long CKA_TOKEN = 0x1L;
    private static final long CKA_LABEL = 0x3L;
    private static final long CKA_VALUE = 0x11L;
    private static final long CKA_CERTIFICATE_TYPE = 0x80L;
    private static final long CKA_ID = 0x102L;
    private static final long CKO_CERTIFICATE = 0x1L;
    private static final long CKC_X_509 = 0x0L;
    private static final long CKR_ATTRIBUTE_SENSITIVE = 0x11L;
    private static final long CKR_ATTRIBUTE_TYPE_INVALID = 0x12L;
    private static final int FIND_BATCH = 32;

    private static volatile Bindings bindings;

    private final Object pkcs11;

    private JdkPkcs11Module(Object pkcs11) {
        this.pkcs11 = pkcs11;
    }

    /**
     * The module at {@code libraryPath}, initialised as SunPKCS11 would: multi-threaded first, then
     * single-threaded. The caller must have checked the path against the allowlist: loading a
     * module runs its native code in this JVM, and a bad one crashes it.
     */
    static Pkcs11Module open(String libraryPath) throws Exception {
        Bindings b = bindings();
        Object args = b.initArgs.newInstance();
        b.initArgsFlags.setLong(args, CKF_OS_LOCKING_OK);
        try {
            return new JdkPkcs11Module(
                    call(b.getInstance, null, libraryPath, "C_GetFunctionList", args, false));
        } catch (Exception multiThreadedRefused) {
            return new JdkPkcs11Module(
                    call(b.getInstance, null, libraryPath, "C_GetFunctionList", null, false));
        }
    }

    /** Whether the wrapper is reachable in this runtime: the package is exported to this code. */
    static boolean available() {
        try {
            bindings();
            return true;
        } catch (Exception | LinkageError e) {
            return false;
        }
    }

    @Override
    public long[] slots(boolean withTokenOnly) throws Exception {
        return (long[]) call(bindings().getSlotList, pkcs11, withTokenOnly);
    }

    @Override
    public SlotInfo slotInfo(long slot) throws Exception {
        Bindings b = bindings();
        Object info = call(b.getSlotInfo, pkcs11, slot);
        return new SlotInfo(
                text(b.slotDescription.get(info)),
                text(b.slotManufacturer.get(info)),
                b.slotFlags.getLong(info));
    }

    @Override
    public TokenInfo tokenInfo(long slot) throws Exception {
        Bindings b = bindings();
        Object info = call(b.getTokenInfo, pkcs11, slot);
        return new TokenInfo(
                new Pkcs11TokenText(
                        text(b.tokenLabel.get(info)),
                        text(b.tokenManufacturer.get(info)),
                        text(b.tokenModel.get(info)),
                        text(b.tokenSerial.get(info))),
                b.tokenFlags.getLong(info));
    }

    @Override
    public List<CertificateObject> publicCertificates(long slot) throws Exception {
        Bindings b = bindings();
        long session = (long) call(b.openSession, pkcs11, slot, CKF_SERIAL_SESSION, null, null);
        try {
            List<CertificateObject> certificates = new ArrayList<>();
            for (long handle : findCertificates(b, session)) {
                byte[] der = bytes(b, session, handle, CKA_VALUE);
                if (der != null) {
                    certificates.add(
                            new CertificateObject(
                                    der,
                                    bytes(b, session, handle, CKA_ID),
                                    label(b, session, handle)));
                }
            }
            return certificates;
        } finally {
            call(b.closeSession, pkcs11, session);
        }
    }

    private List<Long> findCertificates(Bindings b, long session) throws Exception {
        Object template = Array.newInstance(b.attribute, 3);
        Array.set(template, 0, b.attributeBoolean.newInstance(CKA_TOKEN, true));
        Array.set(template, 1, b.attributeLong.newInstance(CKA_CLASS, CKO_CERTIFICATE));
        Array.set(template, 2, b.attributeLong.newInstance(CKA_CERTIFICATE_TYPE, CKC_X_509));
        call(b.findObjectsInit, pkcs11, session, template);
        try {
            return drain(() -> (long[]) call(b.findObjects, pkcs11, session, (long) FIND_BATCH));
        } finally {
            call(b.findObjectsFinal, pkcs11, session);
        }
    }

    @FunctionalInterface
    interface FindBatch {
        long[] next() throws Exception;
    }

    // Only an empty batch ends a search (PKCS#11 v3.1, C_FindObjects): a module may return fewer
    // handles than asked for while more remain, as P11KeyStore also assumes.
    static List<Long> drain(FindBatch findObjects) throws Exception {
        List<Long> handles = new ArrayList<>();
        long[] batch;
        while ((batch = findObjects.next()).length > 0) {
            for (long handle : batch) {
                handles.add(handle);
            }
        }
        return handles;
    }

    private byte[] bytes(Bindings b, long session, long handle, long type) throws Exception {
        Object value = attribute(b, session, handle, type);
        return value == null ? null : (byte[]) b.getByteArray.invoke(value);
    }

    private String label(Bindings b, long session, long handle) throws Exception {
        Object value = attribute(b, session, handle, CKA_LABEL);
        if (value == null) {
            return null;
        }
        char[] chars = (char[]) b.getCharArray.invoke(value);
        return chars == null ? null : new String(chars);
    }

    private Object attribute(Bindings b, long session, long handle, long type) throws Exception {
        Object attribute = b.attributeType.newInstance(type);
        Object template = Array.newInstance(b.attribute, 1);
        Array.set(template, 0, attribute);
        boolean read =
                readUnlessUnavailable(
                        () -> call(b.getAttributeValue, pkcs11, session, handle, template));
        return !read || b.pValue.get(attribute) == null ? null : attribute;
    }

    @FunctionalInterface
    interface AttributeRead {
        void read() throws Exception;
    }

    // An attribute the object lacks or keeps secret reads as absent, as P11KeyStore treats it.
    // Every other return value (a device, session or memory error) is a failed read: swallowing it
    // would list a token's certificates as fewer than it holds.
    static boolean readUnlessUnavailable(AttributeRead read) throws Exception {
        try {
            read.read();
            return true;
        } catch (Exception e) {
            if (attributeUnavailable(e)) {
                return false;
            }
            throw e;
        }
    }

    private static boolean attributeUnavailable(Exception failure)
            throws ReflectiveOperationException {
        Bindings b = bindings();
        if (!b.pkcs11Exception.isInstance(failure)) {
            return false;
        }
        long returnValue = (long) b.errorCode.invoke(failure);
        return returnValue == CKR_ATTRIBUTE_SENSITIVE || returnValue == CKR_ATTRIBUTE_TYPE_INVALID;
    }

    private static String text(Object padded) {
        return padded instanceof char[] chars ? new String(chars).trim() : "";
    }

    private static Object call(Method method, Object target, Object... args) throws Exception {
        try {
            return method.invoke(target, args);
        } catch (InvocationTargetException e) {
            if (e.getCause() instanceof Exception cause) {
                throw cause;
            }
            throw e;
        }
    }

    private static Bindings bindings() throws ReflectiveOperationException {
        Bindings bound = bindings;
        if (bound == null) {
            bound = new Bindings();
            bindings = bound;
        }
        return bound;
    }

    private static final class Bindings {
        final Method getInstance;
        final Method getSlotList;
        final Method getSlotInfo;
        final Method getTokenInfo;
        final Method openSession;
        final Method closeSession;
        final Method findObjectsInit;
        final Method findObjects;
        final Method findObjectsFinal;
        final Method getAttributeValue;
        final Method getByteArray;
        final Method getCharArray;
        final Class<?> pkcs11Exception;
        final Method errorCode;
        final Constructor<?> initArgs;
        final java.lang.reflect.Field initArgsFlags;
        final Class<?> attribute;
        final Constructor<?> attributeType;
        final Constructor<?> attributeLong;
        final Constructor<?> attributeBoolean;
        final java.lang.reflect.Field pValue;
        final java.lang.reflect.Field slotDescription;
        final java.lang.reflect.Field slotManufacturer;
        final java.lang.reflect.Field slotFlags;
        final java.lang.reflect.Field tokenLabel;
        final java.lang.reflect.Field tokenManufacturer;
        final java.lang.reflect.Field tokenModel;
        final java.lang.reflect.Field tokenSerial;
        final java.lang.reflect.Field tokenFlags;

        Bindings() throws ReflectiveOperationException {
            Class<?> p11 = Class.forName(WRAPPER + "PKCS11");
            // Lookups succeed on a package that is not exported; only invoke fails, too late.
            if (!p11.getModule()
                    .isExported(p11.getPackageName(), JdkPkcs11Module.class.getModule())) {
                throw new IllegalAccessException(p11.getPackageName() + " is not exported");
            }
            Class<?> args = Class.forName(WRAPPER + "CK_C_INITIALIZE_ARGS");
            Class<?> notify = Class.forName(WRAPPER + "CK_NOTIFY");
            Class<?> slot = Class.forName(WRAPPER + "CK_SLOT_INFO");
            Class<?> token = Class.forName(WRAPPER + "CK_TOKEN_INFO");
            attribute = Class.forName(WRAPPER + "CK_ATTRIBUTE");
            Class<?> template = attribute.arrayType();

            getInstance =
                    p11.getMethod("getInstance", String.class, String.class, args, boolean.class);
            getSlotList = p11.getMethod("C_GetSlotList", boolean.class);
            getSlotInfo = p11.getMethod("C_GetSlotInfo", long.class);
            getTokenInfo = p11.getMethod("C_GetTokenInfo", long.class);
            openSession =
                    p11.getMethod("C_OpenSession", long.class, long.class, Object.class, notify);
            closeSession = p11.getMethod("C_CloseSession", long.class);
            findObjectsInit = p11.getMethod("C_FindObjectsInit", long.class, template);
            findObjects = p11.getMethod("C_FindObjects", long.class, long.class);
            findObjectsFinal = p11.getMethod("C_FindObjectsFinal", long.class);
            getAttributeValue =
                    p11.getMethod("C_GetAttributeValue", long.class, long.class, template);
            getByteArray = attribute.getMethod("getByteArray");
            getCharArray = attribute.getMethod("getCharArray");
            pkcs11Exception = Class.forName(WRAPPER + "PKCS11Exception");
            errorCode = pkcs11Exception.getMethod("getErrorCode");
            initArgs = args.getConstructor();
            initArgsFlags = args.getField("flags");
            attributeType = attribute.getConstructor(long.class);
            attributeLong = attribute.getConstructor(long.class, long.class);
            attributeBoolean = attribute.getConstructor(long.class, boolean.class);
            pValue = attribute.getField("pValue");
            slotDescription = slot.getField("slotDescription");
            slotManufacturer = slot.getField("manufacturerID");
            slotFlags = slot.getField("flags");
            tokenLabel = token.getField("label");
            tokenManufacturer = token.getField("manufacturerID");
            tokenModel = token.getField("model");
            tokenSerial = token.getField("serialNumber");
            tokenFlags = token.getField("flags");
        }
    }
}
