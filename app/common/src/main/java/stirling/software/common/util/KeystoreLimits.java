package stirling.software.common.util;

import java.io.IOException;
import java.math.BigInteger;
import java.security.AlgorithmParameters;
import java.security.GeneralSecurityException;
import java.security.UnrecoverableKeyException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import javax.crypto.Cipher;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

import org.bouncycastle.asn1.ASN1Encodable;
import org.bouncycastle.asn1.ASN1InputStream;
import org.bouncycastle.asn1.ASN1Integer;
import org.bouncycastle.asn1.ASN1ObjectIdentifier;
import org.bouncycastle.asn1.ASN1OctetString;
import org.bouncycastle.asn1.ASN1Primitive;
import org.bouncycastle.asn1.ASN1Sequence;
import org.bouncycastle.asn1.ASN1TaggedObject;
import org.bouncycastle.asn1.DEROctetString;
import org.bouncycastle.asn1.DERSequence;
import org.bouncycastle.asn1.pkcs.ContentInfo;
import org.bouncycastle.asn1.pkcs.EncryptedData;
import org.bouncycastle.asn1.pkcs.EncryptedPrivateKeyInfo;
import org.bouncycastle.asn1.pkcs.KeyDerivationFunc;
import org.bouncycastle.asn1.pkcs.PBES2Parameters;
import org.bouncycastle.asn1.pkcs.PBKDF2Params;
import org.bouncycastle.asn1.pkcs.PKCSObjectIdentifiers;
import org.bouncycastle.asn1.pkcs.Pfx;
import org.bouncycastle.asn1.x509.AlgorithmIdentifier;

import lombok.experimental.UtilityClass;

@UtilityClass
public class KeystoreLimits {

    private static final byte[] JKS_MAGIC = {(byte) 0xFE, (byte) 0xED, (byte) 0xFE, (byte) 0xED};
    private static final BigInteger MAX_LOAD_COST = BigInteger.valueOf(10_000_000);
    private static final BigInteger MAX_KEY_COST = BigInteger.valueOf(6_000_000);
    private static final BigInteger SHA256_WEIGHT = BigInteger.ONE;
    private static final BigInteger PBKDF2_WEIGHT = BigInteger.valueOf(4);
    private static final BigInteger LEGACY_WEIGHT = BigInteger.valueOf(8);
    private static final Set<ASN1ObjectIdentifier> ALLOWED_PBKDF2_PRFS =
            Set.of(
                    PKCSObjectIdentifiers.id_hmacWithSHA1,
                    PKCSObjectIdentifiers.id_hmacWithSHA224,
                    PKCSObjectIdentifiers.id_hmacWithSHA256,
                    PKCSObjectIdentifiers.id_hmacWithSHA384,
                    PKCSObjectIdentifiers.id_hmacWithSHA512);

    public boolean allows(byte[] keystore, char[] password) throws IOException {
        if (Arrays.mismatch(keystore, JKS_MAGIC) == JKS_MAGIC.length) {
            return true;
        }
        try {
            return allowsPkcs12(Pfx.getInstance(read(keystore)), password);
        } catch (RuntimeException e) {
            throw new IOException("The keystore could not be read", e);
        }
    }

    private boolean allowsPkcs12(Pfx pfx, char[] password) throws IOException {
        BigInteger loadCost = BigInteger.ZERO;
        if (pfx.getMacData() != null) {
            BigInteger iterations = pfx.getMacData().getIterationCount();
            if (iterations.signum() <= 0) {
                return false;
            }
            loadCost = iterations;
        }

        List<EncryptedData> encryptedSections = new ArrayList<>();
        for (ASN1Encodable element : sequence(octets(pfx.getAuthSafe()))) {
            ContentInfo section = ContentInfo.getInstance(element);
            if (PKCSObjectIdentifiers.encryptedData.equals(section.getContentType())) {
                EncryptedData encrypted = EncryptedData.getInstance(section.getContent());
                Optional<BigInteger> cost = derivationCost(encrypted.getEncryptionAlgorithm());
                if (cost.isEmpty()) {
                    return false;
                }
                loadCost = loadCost.add(cost.get());
                encryptedSections.add(encrypted);
            } else if (PKCSObjectIdentifiers.data.equals(section.getContentType())
                    && !allowsKeys(sequence(octets(section)))) {
                return false;
            }
        }
        return loadCost.compareTo(MAX_LOAD_COST) <= 0
                && allowsEncryptedKeys(encryptedSections, password);
    }

    private boolean allowsEncryptedKeys(List<EncryptedData> sections, char[] password)
            throws IOException {
        for (EncryptedData section : sections) {
            byte[] content;
            try {
                content = decrypt(section, password);
            } catch (GeneralSecurityException e) {
                return true;
            }
            try {
                if (!allowsKeys(sequence(content))) {
                    return false;
                }
            } catch (IOException | RuntimeException e) {
                throw new IOException(
                        "The keystore could not be decrypted",
                        new UnrecoverableKeyException(e.getMessage()));
            }
        }
        return true;
    }

    private boolean allowsKeys(ASN1Sequence bags) {
        for (ASN1Encodable element : bags) {
            ASN1Sequence bag = ASN1Sequence.getInstance(element);
            if (!PKCSObjectIdentifiers.pkcs8ShroudedKeyBag.equals(bag.getObjectAt(0))) {
                continue;
            }
            EncryptedPrivateKeyInfo key =
                    EncryptedPrivateKeyInfo.getInstance(
                            ASN1TaggedObject.getInstance(bag.getObjectAt(1))
                                    .getExplicitBaseObject());
            if (derivationCost(key.getEncryptionAlgorithm())
                    .filter(cost -> cost.compareTo(MAX_KEY_COST) <= 0)
                    .isEmpty()) {
                return false;
            }
        }
        return true;
    }

    private Optional<BigInteger> derivationCost(AlgorithmIdentifier algorithm) {
        BigInteger iterations;
        BigInteger weight;
        if (PKCSObjectIdentifiers.id_PBES2.equals(algorithm.getAlgorithm())) {
            KeyDerivationFunc kdf =
                    PBES2Parameters.getInstance(algorithm.getParameters()).getKeyDerivationFunc();
            if (!PKCSObjectIdentifiers.id_PBKDF2.equals(kdf.getAlgorithm())) {
                return Optional.empty();
            }
            PBKDF2Params pbkdf2 = PBKDF2Params.getInstance(kdf.getParameters());
            ASN1ObjectIdentifier prf = pbkdf2.getPrf().getAlgorithm();
            if (!ALLOWED_PBKDF2_PRFS.contains(prf)) {
                return Optional.empty();
            }
            iterations = pbkdf2.getIterationCount();
            weight =
                    PKCSObjectIdentifiers.id_hmacWithSHA256.equals(prf)
                            ? SHA256_WEIGHT
                            : PBKDF2_WEIGHT;
        } else {
            iterations =
                    ASN1Integer.getInstance(
                                    ASN1Sequence.getInstance(algorithm.getParameters())
                                            .getObjectAt(1))
                            .getValue();
            weight = LEGACY_WEIGHT;
        }
        return iterations.signum() > 0
                ? Optional.of(iterations.multiply(weight))
                : Optional.empty();
    }

    private byte[] decrypt(EncryptedData section, char[] password)
            throws IOException, GeneralSecurityException {
        byte[] ciphertext = section.getContent().getOctets();
        javax.crypto.EncryptedPrivateKeyInfo info =
                new javax.crypto.EncryptedPrivateKeyInfo(
                        new DERSequence(
                                        new ASN1Encodable[] {
                                            section.getEncryptionAlgorithm(),
                                            new DEROctetString(ciphertext)
                                        })
                                .getEncoded());
        AlgorithmParameters parameters = info.getAlgParameters();
        String algorithm =
                PKCSObjectIdentifiers.id_PBES2.equals(
                                section.getEncryptionAlgorithm().getAlgorithm())
                        ? parameters.toString()
                        : info.getAlgName();
        try {
            return decrypt(algorithm, parameters, ciphertext, password);
        } catch (GeneralSecurityException e) {
            if (password.length > 0) {
                throw e;
            }
            return decrypt(algorithm, parameters, ciphertext, new char[1]);
        }
    }

    private byte[] decrypt(
            String algorithm, AlgorithmParameters parameters, byte[] ciphertext, char[] password)
            throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance(algorithm);
        cipher.init(
                Cipher.DECRYPT_MODE,
                SecretKeyFactory.getInstance("PBE").generateSecret(new PBEKeySpec(password)),
                parameters);
        return cipher.doFinal(ciphertext);
    }

    private byte[] octets(ContentInfo section) {
        return ASN1OctetString.getInstance(section.getContent()).getOctets();
    }

    private ASN1Sequence sequence(byte[] encoded) throws IOException {
        return ASN1Sequence.getInstance(read(encoded));
    }

    private ASN1Primitive read(byte[] encoded) throws IOException {
        try (ASN1InputStream in = new ASN1InputStream(encoded)) {
            ASN1Primitive value = in.readObject();
            if (value == null) {
                throw new IOException("The keystore is empty");
            }
            return value;
        }
    }
}
