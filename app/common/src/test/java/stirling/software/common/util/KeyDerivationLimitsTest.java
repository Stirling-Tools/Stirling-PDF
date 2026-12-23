package stirling.software.common.util;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.math.BigInteger;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class KeyDerivationLimitsTest {

    @ParameterizedTest
    @CsvSource({
        "2048, true",
        "1300000, true",
        "1500000, true",
        "1500001, false",
        "0, false",
        "-1, false",
        "4294967297, false" // 1 once truncated to an int
    })
    void iterations(BigInteger iterations, boolean allowed) {
        assertEquals(allowed, KeyDerivationLimits.allowsIterations(iterations));
    }

    @ParameterizedTest
    @CsvSource({
        "16384, 8, 1, true",
        "32768, 8, 1, true", // N*r limit
        "65536, 8, 1, false",
        "2, 1, 32768, true", // r*p limit
        "2, 1, 32769, false",
        "16384, 8, 8, true", // N*r*p limit
        "16384, 8, 9, false",
        "0, 8, 1, false",
        "16384, 0, 1, false",
        "16384, 8, 0, false",
        "-16384, -8, 1, false"
    })
    void scrypt(BigInteger cost, BigInteger blockSize, BigInteger parallelization, boolean ok) {
        assertEquals(ok, KeyDerivationLimits.allowsScrypt(cost, blockSize, parallelization));
    }
}
