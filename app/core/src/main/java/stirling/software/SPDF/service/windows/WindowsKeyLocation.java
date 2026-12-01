package stirling.software.SPDF.service.windows;

import java.security.MessageDigest;
import java.security.cert.X509Certificate;
import java.util.OptionalInt;

import stirling.software.SPDF.model.api.security.HardwareKeyDevice;
import stirling.software.SPDF.service.keysource.KeySources;

/**
 * Where a Windows certificate store key is held: on a removable token or on this device, and which
 * provider holds it.
 */
public final class WindowsKeyLocation {

    interface ImplTypeLookup {
        OptionalInt implType(byte[] sha1Thumbprint) throws Throwable;
    }

    interface ProviderLookup {
        WindowsCrypto.KeyProvider keyProvider(byte[] sha1Thumbprint) throws Throwable;
    }

    private WindowsKeyLocation() {}

    /**
     * True for a key on a removable token (smart card, security key, TPM virtual smart card), false
     * for one held on this device, null when it cannot be told: not Windows, the certificate is not
     * in the current user's personal store, or any lookup step fails. Never prompts for a PIN.
     */
    public static Boolean isOnToken(X509Certificate cert) {
        return onToken(cert, WindowsCrypto.get());
    }

    /**
     * The holder of the certificate's key, named from its key storage provider without opening the
     * key, so it answers for a smart card that is not inserted. {@code present} is left null for
     * the caller, which knows whether the key could be reached. Null when not on Windows, the
     * certificate is not in the current user's personal store, or it names no private key.
     */
    public static HardwareKeyDevice device(X509Certificate cert) {
        WindowsCrypto crypto = WindowsCrypto.get();
        return crypto == null ? null : device(cert, crypto::keyProvider);
    }

    static HardwareKeyDevice device(X509Certificate cert, ProviderLookup lookup) {
        if (cert == null) {
            return null;
        }
        try {
            WindowsCrypto.KeyProvider provider = lookup.keyProvider(sha1(cert));
            return provider == null
                    ? null
                    : KeySources.windowsDevice(provider.name(), provider.implType());
        } catch (Throwable t) {
            return null;
        }
    }

    private static byte[] sha1(X509Certificate cert) throws Exception {
        return MessageDigest.getInstance("SHA-1").digest(cert.getEncoded());
    }

    static Boolean onToken(X509Certificate cert, ImplTypeLookup lookup) {
        if (cert == null || lookup == null) {
            return null;
        }
        try {
            OptionalInt implType = lookup.implType(sha1(cert));
            return implType.isPresent() ? fromImplType(implType.getAsInt()) : null;
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * NCrypt's {@code NCRYPT_IMPL_*_FLAG} and CryptoAPI's {@code CRYPT_IMPL_*} share these bit
     * values. Anything without a hardware or software bit (CryptoAPI's {@code CRYPT_IMPL_UNKNOWN})
     * stays unknown rather than being read as on this device.
     */
    static Boolean fromImplType(int implType) {
        if ((implType & KeySources.IMPL_REMOVABLE) != 0) {
            return true;
        }
        if ((implType & (KeySources.IMPL_HARDWARE | KeySources.IMPL_SOFTWARE)) != 0) {
            return false;
        }
        return null;
    }
}
