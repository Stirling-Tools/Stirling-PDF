package stirling.software.SPDF.service.keysource;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;

import java.util.List;

import org.junit.jupiter.api.Test;

class PresenceRevisionTest {

    @Test
    void orderAndDuplicatesDoNotMatter() {
        assertEquals(
                PresenceRevision.of(List.of("reader:A:card:1", "store:aa")),
                PresenceRevision.of(List.of("store:aa", "reader:A:card:1", "store:aa")));
    }

    @Test
    void anyChangedFactChangesTheRevision() {
        String empty = PresenceRevision.of(List.of("reader:A:empty:0"));
        String inserted = PresenceRevision.of(List.of("reader:A:card:1"));
        String swapped = PresenceRevision.of(List.of("reader:A:card:3"));
        assertNotEquals(empty, inserted);
        assertNotEquals(inserted, swapped);
    }

    @Test
    void factBoundariesAreKept() {
        assertNotEquals(
                PresenceRevision.of(List.of("ab", "c")), PresenceRevision.of(List.of("a", "bc")));
    }

    @Test
    void revisionIsShortStableHex() {
        String revision = PresenceRevision.of(List.of());
        assertEquals(32, revision.length());
        assertEquals(revision, PresenceRevision.of(List.of()));
    }
}
