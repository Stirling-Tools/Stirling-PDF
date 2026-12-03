package stirling.software.SPDF.service.keysource;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.regex.Pattern;

import stirling.software.SPDF.model.api.security.HardwareKeyDevice;
import stirling.software.SPDF.model.api.security.HardwareKeyKind;

/**
 * Names what holds a key from evidence the platform reports without opening it: a Windows key
 * storage provider name and its implementation flags, a PKCS#11 module file and its slot and token
 * info, a smart-card reader name. Pure: no I/O, so every rule is unit-tested off Windows.
 *
 * <p>{@code usb-token} comes only from {@link #USB_TOKEN_NAMES} or {@link #MODULE_KINDS}; anything
 * else removable is {@code smart-card}. These tables age: a missing entry only costs the generic
 * kind, never a wrong one.
 */
public final class KeySources {

    // NCRYPT_IMPL_*_FLAG and CryptoAPI's CRYPT_IMPL_* share these values (Microsoft Learn, Key
    // Storage Property Identifiers; CryptGetProvParam PP_IMPTYPE).
    public static final int IMPL_HARDWARE = 0x1;
    public static final int IMPL_SOFTWARE = 0x2;
    public static final int IMPL_REMOVABLE = 0x8;

    // CK_SLOT_INFO flags, OASIS PKCS#11 v3.1 section 3.2.
    public static final long CKF_TOKEN_PRESENT = 0x1L;
    public static final long CKF_REMOVABLE_DEVICE = 0x2L;
    public static final long CKF_HW_SLOT = 0x4L;

    /** The label Windows' own UI uses for keys held by the Passport key storage provider. */
    static final String WINDOWS_HELLO = "Windows Hello";

    // Microsoft Learn, "CNG Key Storage Providers" and "Cryptographic Provider Names". Lower case.
    private static final Map<String, HardwareKeyKind> WINDOWS_PROVIDERS =
            Map.ofEntries(
                    Map.entry("microsoft software key storage provider", HardwareKeyKind.SOFTWARE),
                    Map.entry(
                            "microsoft base cryptographic provider v1.0", HardwareKeyKind.SOFTWARE),
                    Map.entry(
                            "microsoft enhanced cryptographic provider v1.0",
                            HardwareKeyKind.SOFTWARE),
                    Map.entry("microsoft strong cryptographic provider", HardwareKeyKind.SOFTWARE),
                    Map.entry(
                            "microsoft enhanced rsa and aes cryptographic provider",
                            HardwareKeyKind.SOFTWARE),
                    Map.entry(
                            "microsoft base dss and diffie-hellman cryptographic provider",
                            HardwareKeyKind.SOFTWARE),
                    Map.entry(
                            "microsoft enhanced dss and diffie-hellman cryptographic provider",
                            HardwareKeyKind.SOFTWARE),
                    Map.entry(
                            "microsoft rsa schannel cryptographic provider",
                            HardwareKeyKind.SOFTWARE),
                    Map.entry(
                            "microsoft dh schannel cryptographic provider",
                            HardwareKeyKind.SOFTWARE),
                    Map.entry("microsoft platform crypto provider", HardwareKeyKind.PLATFORM),
                    Map.entry("microsoft passport key storage provider", HardwareKeyKind.PLATFORM),
                    Map.entry(
                            "microsoft smart card key storage provider",
                            HardwareKeyKind.SMART_CARD),
                    Map.entry(
                            "microsoft base smart card crypto provider",
                            HardwareKeyKind.SMART_CARD));

    /**
     * Lower-case fragments of reader, slot or token names that only USB security keys report. A
     * YubiKey and a PIV card both sit behind the smart-card stack, so the name is the only signal.
     */
    static final List<String> USB_TOKEN_NAMES =
            List.of("yubikey", "nitrokey", "etoken", "epass", "usb shell token", "token jc");

    /** Module file names (lower case, no extension) whose every slot is one kind of holder. */
    private static final Map<String, HardwareKeyKind> MODULE_KINDS =
            Map.of(
                    "libykcs11", HardwareKeyKind.USB_TOKEN,
                    "ykcs11", HardwareKeyKind.USB_TOKEN,
                    "libsofthsm2", HardwareKeyKind.SOFTWARE,
                    "softhsm2", HardwareKeyKind.SOFTWARE,
                    "softhsm2-x64", HardwareKeyKind.SOFTWARE,
                    "libtpm2_pkcs11", HardwareKeyKind.PLATFORM);

    // PC/SC appends an instance number so two readers of one model can be told apart: "... CCID 0"
    // on Windows, "... CCID 00 00" from pcsc-lite. Product names can end in a digit too, so only
    // reader names are cut.
    private static final Pattern READER_INSTANCE_SUFFIX =
            Pattern.compile("\\s(\\d\\d \\d\\d|\\d)$");

    private KeySources() {}

    /**
     * The holder of a Windows store key from its provider. The name decides when it is a documented
     * Microsoft provider; otherwise the provider's implementation flags do. Never names a reader:
     * Windows records no link from a card certificate to the reader its card sits in.
     *
     * @param implType the provider's (not the key's) implementation flags, empty when it does not
     *     answer
     */
    public static HardwareKeyDevice windowsDevice(String providerName, OptionalInt implType) {
        String name = providerName == null ? "" : providerName.trim();
        HardwareKeyKind kind = windowsKindByName(name);
        if (kind == null) {
            kind = windowsKindByFlags(implType);
        }
        String label =
                "microsoft passport key storage provider".equals(name.toLowerCase(Locale.ROOT))
                        ? WINDOWS_HELLO
                        : "";
        return new HardwareKeyDevice(
                kind, label, null, removableOf(kind, implType), null, name.isEmpty() ? null : name);
    }

    private static HardwareKeyKind windowsKindByName(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        HardwareKeyKind known = WINDOWS_PROVIDERS.get(lower);
        if (known != null) {
            return known;
        }
        return lower.contains("smart card") ? HardwareKeyKind.SMART_CARD : null;
    }

    private static HardwareKeyKind windowsKindByFlags(OptionalInt implType) {
        if (implType.isEmpty()) {
            return HardwareKeyKind.UNKNOWN;
        }
        int flags = implType.getAsInt();
        if ((flags & IMPL_REMOVABLE) != 0) {
            return HardwareKeyKind.SMART_CARD;
        }
        if ((flags & IMPL_SOFTWARE) != 0 && (flags & IMPL_HARDWARE) == 0) {
            return HardwareKeyKind.SOFTWARE;
        }
        // Fixed hardware from a vendor provider may be a TPM or a network HSM: not enough to say.
        return HardwareKeyKind.UNKNOWN;
    }

    private static Boolean removableOf(HardwareKeyKind kind, OptionalInt implType) {
        if (kind.isRemovableClass()) {
            return true;
        }
        if (kind == HardwareKeyKind.SOFTWARE || kind == HardwareKeyKind.PLATFORM) {
            return false;
        }
        if (implType.isPresent() && (implType.getAsInt() & IMPL_HARDWARE) != 0) {
            return false;
        }
        return null;
    }

    /**
     * Narrows a removable-class Windows key to the reader its card is in, only when that cannot be
     * wrong: the key is reachable now and exactly one reader holds a card. With two cards, or the
     * key's card out, the device stays a generic smart card with no reader name.
     *
     * @param readersWithCard names of the PC/SC readers that currently hold a card
     */
    public static HardwareKeyDevice inOnlyReader(
            HardwareKeyDevice device, boolean keyPresent, List<String> readersWithCard) {
        if (!device.kind().isRemovableClass() || !keyPresent || readersWithCard.size() != 1) {
            return device;
        }
        String reader = readersWithCard.get(0);
        Optional<String> product = usbTokenLabel(null, null, reader);
        return new HardwareKeyDevice(
                product.isPresent() ? HardwareKeyKind.USB_TOKEN : HardwareKeyKind.SMART_CARD,
                product.orElse(readerLabel(reader)),
                device.manufacturer(),
                true,
                device.present(),
                device.provider());
    }

    /**
     * The holder behind a PKCS#11 slot. The module table decides first, then the reader and token
     * names, then the slot flags: a slot without {@code CKF_HW_SLOT} or {@code
     * CKF_REMOVABLE_DEVICE} is a software token.
     *
     * @param token null for an empty slot
     */
    public static HardwareKeyDevice pkcs11Device(
            String moduleFile,
            String slotDescription,
            long slotFlags,
            Pkcs11TokenText token,
            boolean present) {
        String reader = slotDescription == null ? "" : slotDescription.trim();
        Optional<String> product =
                token == null
                        ? usbTokenLabel(null, null, reader)
                        : usbTokenLabel(token.label(), token.model(), reader);
        HardwareKeyKind kind = moduleKind(moduleFile);
        if (kind == null) {
            kind = product.isPresent() ? HardwareKeyKind.USB_TOKEN : pkcs11KindByFlags(slotFlags);
        }
        String label =
                switch (kind) {
                    case USB_TOKEN ->
                            product.orElse(token == null ? "" : blankToEmpty(token.label()));
                    case SMART_CARD -> readerLabel(reader);
                    case SOFTWARE -> token == null ? "" : blankToEmpty(token.label());
                    default -> "";
                };
        boolean removable = kind.isRemovableClass() || (slotFlags & CKF_REMOVABLE_DEVICE) != 0;
        String manufacturer = token == null ? null : blankToNull(token.manufacturer());
        return new HardwareKeyDevice(
                kind, label, manufacturer, removable, present, fileName(moduleFile));
    }

    private static HardwareKeyKind pkcs11KindByFlags(long slotFlags) {
        if ((slotFlags & CKF_REMOVABLE_DEVICE) != 0) {
            return HardwareKeyKind.SMART_CARD;
        }
        if ((slotFlags & CKF_HW_SLOT) == 0) {
            return HardwareKeyKind.SOFTWARE;
        }
        return HardwareKeyKind.UNKNOWN;
    }

    static HardwareKeyKind moduleKind(String modulePath) {
        String file = fileName(modulePath);
        if (file == null) {
            return null;
        }
        String lower = file.toLowerCase(Locale.ROOT);
        int dot = lower.indexOf('.');
        return MODULE_KINDS.get(dot < 0 ? lower : lower.substring(0, dot));
    }

    /**
     * The first name a USB security key reported, in order token label, token model, reader. Empty
     * when none matches {@link #USB_TOKEN_NAMES}.
     */
    static Optional<String> usbTokenLabel(String tokenLabel, String tokenModel, String reader) {
        for (String name : new String[] {tokenLabel, tokenModel, readerLabel(reader)}) {
            if (name != null && isUsbTokenName(name)) {
                return Optional.of(name.trim());
            }
        }
        return Optional.empty();
    }

    private static boolean isUsbTokenName(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        return !lower.isBlank() && USB_TOKEN_NAMES.stream().anyMatch(lower::contains);
    }

    /** A reader name as the UI shows it: trimmed, without the PC/SC instance number. */
    static String readerLabel(String reader) {
        if (reader == null) {
            return "";
        }
        return READER_INSTANCE_SUFFIX.matcher(reader.trim()).replaceFirst("");
    }

    private static String fileName(String path) {
        if (path == null || path.isBlank()) {
            return null;
        }
        int cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
        return path.substring(cut + 1);
    }

    private static String blankToEmpty(String value) {
        return value == null ? "" : value.trim();
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }
}
