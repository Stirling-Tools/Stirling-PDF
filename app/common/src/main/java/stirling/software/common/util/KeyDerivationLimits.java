package stirling.software.common.util;

import java.math.BigInteger;

import lombok.experimental.UtilityClass;

/**
 * Limits on the key-derivation work an encrypted private key may ask for. Callers check the
 * parameters read from the key before decrypting it. OpenSSL's defaults (scrypt N=2^14 r=8 p=1,
 * PBKDF2 2048 iterations) sit well inside them, and the iteration limit leaves room for the 1.3M
 * OWASP recommends for PBKDF2-HMAC-SHA1.
 */
@UtilityClass
public class KeyDerivationLimits {

    private static final BigInteger MAX_SCRYPT_MEMORY = BigInteger.ONE.shiftLeft(18); // N*r: 32 MiB
    private static final BigInteger MAX_SCRYPT_BUFFER = BigInteger.ONE.shiftLeft(15); // r*p: 4 MiB
    private static final BigInteger MAX_SCRYPT_COST = BigInteger.ONE.shiftLeft(20); // N*r*p
    private static final BigInteger MAX_ITERATIONS = BigInteger.valueOf(1_500_000);

    /** Whether a PBKDF2, PKCS#5 v1 or PKCS#12 iteration count is positive and within the limit. */
    public boolean allowsIterations(BigInteger iterations) {
        return isWithin(iterations, MAX_ITERATIONS);
    }

    /** Whether scrypt's N, r and p are all positive and within the memory and cost limits. */
    public boolean allowsScrypt(BigInteger cost, BigInteger blockSize, BigInteger parallelization) {
        if (cost.signum() <= 0 || blockSize.signum() <= 0 || parallelization.signum() <= 0) {
            return false;
        }
        BigInteger memoryCost = cost.multiply(blockSize);
        return isWithin(memoryCost, MAX_SCRYPT_MEMORY)
                && isWithin(blockSize.multiply(parallelization), MAX_SCRYPT_BUFFER)
                && isWithin(memoryCost.multiply(parallelization), MAX_SCRYPT_COST);
    }

    private boolean isWithin(BigInteger value, BigInteger max) {
        return value.signum() > 0 && value.compareTo(max) <= 0;
    }
}
