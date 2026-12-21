package stirling.software.SPDF.utils.text;

/**
 * Unicode Default_Ignorable_Code_Point membership, used to drop invisible controls without dropping
 * visible format characters such as ARABIC END OF AYAH (U+06DD).
 */
public final class UnicodeIgnorables {

    // Unicode 16 DerivedCoreProperties.txt: Default_Ignorable_Code_Point.
    private static final int[] DEFAULT_IGNORABLE_RANGES = {
        0x00AD, 0x00AD,
        0x034F, 0x034F,
        0x061C, 0x061C,
        0x115F, 0x1160,
        0x17B4, 0x17B5,
        0x180B, 0x180F,
        0x200B, 0x200F,
        0x202A, 0x202E,
        0x2060, 0x2065,
        0x2066, 0x206F,
        0x3164, 0x3164,
        0xFE00, 0xFE0F,
        0xFEFF, 0xFEFF,
        0xFFA0, 0xFFA0,
        0xFFF0, 0xFFF8,
        0x1BCA0, 0x1BCA3,
        0x1D173, 0x1D17A,
        0xE0000, 0xE0FFF
    };

    private UnicodeIgnorables() {}

    public static boolean isDefaultIgnorable(int codePoint) {
        for (int i = 0; i < DEFAULT_IGNORABLE_RANGES.length; i += 2) {
            if (codePoint >= DEFAULT_IGNORABLE_RANGES[i]
                    && codePoint <= DEFAULT_IGNORABLE_RANGES[i + 1]) {
                return true;
            }
        }
        return false;
    }
}
