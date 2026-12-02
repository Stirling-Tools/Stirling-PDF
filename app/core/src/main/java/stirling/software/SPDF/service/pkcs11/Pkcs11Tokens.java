package stirling.software.SPDF.service.pkcs11;

import java.io.ByteArrayInputStream;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

import lombok.extern.slf4j.Slf4j;

import stirling.software.SPDF.service.keysource.KeySources;
import stirling.software.SPDF.service.pkcs11.Pkcs11Module.CertificateObject;
import stirling.software.SPDF.service.pkcs11.Pkcs11Module.SlotInfo;
import stirling.software.SPDF.service.pkcs11.Pkcs11Module.TokenInfo;

/**
 * Reads PKCS#11 slots, tokens and public certificates without a PIN, and folds the tokens of
 * modules it has already opened into presence facts.
 *
 * <p>Opening a module runs its native code inside this JVM, so only {@link #slots} and {@link
 * #slotState} open one, and their callers check the path against the allowlist first. {@link
 * #presenceFacts} only reads modules opened before: a poll never loads a module.
 */
@Slf4j
public class Pkcs11Tokens {

    // CK_TOKEN_INFO.flags, OASIS PKCS#11 v3.1: a token never initialised holds nothing to sign
    // with.
    private static final long CKF_TOKEN_INITIALIZED = 0x400L;

    @FunctionalInterface
    public interface Opener {
        Pkcs11Module open(String libraryPath) throws Exception;

        /** False when no module can be opened in this runtime at all. */
        default boolean available() {
            return true;
        }
    }

    /**
     * One slot as read without a PIN.
     *
     * @param token null when the slot is empty
     * @param certificates the slot's signing certificates under the alias the keystore will use
     */
    public record Slot(
            long id, SlotInfo info, TokenInfo token, List<SigningCertificate> certificates) {
        public boolean present() {
            return token != null;
        }
    }

    public record SigningCertificate(String alias, X509Certificate certificate) {}

    /** A slot without its certificates. {@code token} is null when the slot is empty. */
    public record SlotState(long id, SlotInfo info, TokenInfo token) {
        /** The token's {@code CK_TOKEN_INFO.flags}, 0 when the slot is empty. */
        public long flags() {
            return token == null ? 0L : token.flags();
        }
    }

    private final Opener opener;
    private final Map<String, Pkcs11Module> opened = new ConcurrentHashMap<>();

    public Pkcs11Tokens(Opener opener) {
        this.opener = opener;
    }

    /** Reads through the JDK's own PKCS#11 wrapper, shared with SunPKCS11. */
    public static Pkcs11Tokens jdk() {
        return new Pkcs11Tokens(
                new Opener() {
                    @Override
                    public Pkcs11Module open(String libraryPath) throws Exception {
                        return JdkPkcs11Module.open(libraryPath);
                    }

                    @Override
                    public boolean available() {
                        return JdkPkcs11Module.available();
                    }
                });
    }

    /** False when this runtime cannot read tokens without logging in. */
    public boolean available() {
        return opener.available();
    }

    /**
     * Every initialised token of an allowlisted module, or only {@code slotId}'s, plus empty
     * removable slots. Uninitialised tokens are skipped: nothing on them can sign.
     *
     * @param signingFilter keeps only certificates that may sign
     */
    public List<Slot> slots(
            String allowlistedPath,
            Long slotId,
            java.util.function.Predicate<X509Certificate> signingFilter)
            throws Exception {
        Pkcs11Module module = module(allowlistedPath);
        List<Slot> result = new ArrayList<>();
        for (long id : module.slots(false)) {
            if (slotId != null && slotId != id) {
                continue;
            }
            SlotInfo info = module.slotInfo(id);
            if ((info.flags() & KeySources.CKF_TOKEN_PRESENT) == 0) {
                if ((info.flags() & KeySources.CKF_REMOVABLE_DEVICE) != 0) {
                    result.add(new Slot(id, info, null, List.of()));
                }
                continue;
            }
            TokenInfo token = module.tokenInfo(id);
            if ((token.flags() & CKF_TOKEN_INITIALIZED) == 0) {
                continue;
            }
            result.add(
                    new Slot(
                            id,
                            info,
                            token,
                            signingCertificates(module.publicCertificates(id), signingFilter)));
        }
        return result;
    }

    /**
     * The slot to log into: {@code slotId}, or with none given the only slot holding a token. With
     * several tokens, or none, it is the first slot listed, as SunPKCS11's default {@code
     * slotListIndex=0} picks; an empty built-in reader listed ahead of a plugged-in key would
     * otherwise hide the key. Empty when the module has no slots.
     */
    public Optional<SlotState> slotState(String allowlistedPath, Long slotId) throws Exception {
        Pkcs11Module module = module(allowlistedPath);
        long id;
        if (slotId != null) {
            id = slotId;
        } else {
            long[] all = module.slots(false);
            if (all.length == 0) {
                return Optional.empty();
            }
            long[] withToken = module.slots(true);
            id = withToken.length == 1 ? withToken[0] : all[0];
        }
        SlotInfo info = module.slotInfo(id);
        TokenInfo token =
                (info.flags() & KeySources.CKF_TOKEN_PRESENT) == 0 ? null : module.tokenInfo(id);
        return Optional.of(new SlotState(id, info, token));
    }

    /**
     * One fact per token present in a module opened earlier: path, slot, serial and label, so a
     * token swapped for another in the same reader changes the facts. A module that fails to answer
     * adds a fact saying so rather than failing the poll.
     */
    public List<String> presenceFacts() {
        List<String> facts = new ArrayList<>();
        opened.forEach(
                (path, module) -> {
                    try {
                        for (long id : module.slots(true)) {
                            TokenInfo token = module.tokenInfo(id);
                            facts.add(
                                    "p11:"
                                            + path
                                            + ":"
                                            + id
                                            + ":"
                                            + token.text().serial()
                                            + ":"
                                            + token.text().label());
                        }
                    } catch (Exception e) {
                        facts.add("p11:" + path + ":unreadable");
                    }
                });
        return facts;
    }

    private Pkcs11Module module(String path) throws Exception {
        Pkcs11Module module = opened.get(path);
        if (module == null) {
            module = opener.open(path);
            Pkcs11Module raced = opened.putIfAbsent(path, module);
            if (raced != null) {
                module = raced;
            }
        }
        return module;
    }

    static List<SigningCertificate> signingCertificates(
            List<CertificateObject> objects,
            java.util.function.Predicate<X509Certificate> signingFilter) {
        CertificateFactory factory;
        try {
            factory = CertificateFactory.getInstance("X.509");
        } catch (Exception e) {
            throw new IllegalStateException("X.509 is required of every JDK", e);
        }
        Map<String, Integer> labelUses = new HashMap<>();
        List<CertificateObject> labelled = new ArrayList<>();
        List<X509Certificate> parsed = new ArrayList<>();
        for (CertificateObject object : objects) {
            String label = Pkcs11Aliases.labelOf(object.label(), object.id());
            if (label == null) {
                continue;
            }
            try {
                parsed.add(
                        (X509Certificate)
                                factory.generateCertificate(
                                        new ByteArrayInputStream(object.der())));
            } catch (Exception e) {
                log.debug("Skipping an unparseable certificate object labelled {}", label);
                continue;
            }
            labelUses.merge(label, 1, Integer::sum);
            labelled.add(object);
        }
        List<SigningCertificate> result = new ArrayList<>();
        for (int i = 0; i < labelled.size(); i++) {
            CertificateObject object = labelled.get(i);
            X509Certificate cert = parsed.get(i);
            // The keystore pairs a certificate with a private key by CKA_ID; without one it never
            // becomes a signing entry. A CA certificate is a chain member, not an identity.
            if (object.id() == null
                    || cert.getBasicConstraints() >= 0
                    || !signingFilter.test(cert)) {
                continue;
            }
            String label = Pkcs11Aliases.labelOf(object.label(), object.id());
            result.add(
                    new SigningCertificate(
                            Pkcs11Aliases.alias(label, cert, labelUses.get(label) > 1), cert));
        }
        return result;
    }
}
