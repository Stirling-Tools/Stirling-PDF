package stirling.software.SPDF.pdf.signature;

import static org.junit.jupiter.api.Assertions.assertEquals;

import javax.security.auth.x500.X500Principal;

import org.junit.jupiter.api.Test;

class DistinguishedNamesTest {

    @Test
    void theNameComesFirstAndTheCountryLast() {
        X500Principal subject =
                new X500Principal("CN=Ada Lovelace, OU=Legal, O=Example Ltd, L=Leeds, C=GB");

        assertEquals(
                "CN=Ada Lovelace, OU=Legal, O=Example Ltd, L=Leeds, C=GB",
                DistinguishedNames.readable(subject));
    }

    @Test
    void anEmailAddressIsShownUnderItsShortName() {
        X500Principal subject =
                new X500Principal("EMAILADDRESS=ada@example.com, CN=Ada Lovelace, C=GB");

        assertEquals(
                "CN=Ada Lovelace, E=ada@example.com, C=GB", DistinguishedNames.readable(subject));
    }

    @Test
    void aCertificateThatListsTheCountryFirstStillLeadsWithTheName() {
        X500Principal subject = new X500Principal("C=US, O=Example Inc, CN=Example Server");

        assertEquals(
                "CN=Example Server, O=Example Inc, C=US", DistinguishedNames.readable(subject));
    }

    @Test
    void theCommonNameIsFoundInsideAMultiValuedRdn() {
        X500Principal subject = new X500Principal("CN=Ada Lovelace+C=SG, O=Example Ltd");

        assertEquals("Ada Lovelace", DistinguishedNames.commonName(subject));
    }

    @Test
    void theMostSpecificOfSeveralCommonNamesIsTheHolder() {
        X500Principal subject = new X500Principal("CN=Alice, CN=Users, DC=example, DC=com");

        assertEquals("Alice", DistinguishedNames.commonName(subject));
    }

    @Test
    void theCommonNameKeepsAnEscapedComma() {
        X500Principal subject = new X500Principal("CN=Lovelace\\, Ada, O=Example Ltd");

        assertEquals("Lovelace, Ada", DistinguishedNames.commonName(subject));
    }

    @Test
    void aSubjectWithoutACommonNameIsShownWholeAndReadable() {
        X500Principal subject =
                new X500Principal("EMAILADDRESS=alice@example.com, O=Example Ltd, C=GB");

        assertEquals(
                "E=alice@example.com, O=Example Ltd, C=GB", DistinguishedNames.commonName(subject));
    }

    @Test
    void aCommaInsideAValueIsKeptEscaped() {
        X500Principal subject = new X500Principal("CN=Lovelace\\, Ada, O=Example Ltd");

        assertEquals("CN=Lovelace\\, Ada, O=Example Ltd", DistinguishedNames.readable(subject));
    }
}
