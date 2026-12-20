package stirling.software.proprietary.pdf;

/**
 * A line removed from page content as page furniture: a repeated running header/footer, a page
 * number, or a running title combined with a page number. Kept as typed metadata so a future
 * content layer can export furniture separately from body text.
 */
record Furniture(int pageIndex, Band band, Kind kind, Line line) {

    enum Band {
        TOP,
        BOTTOM
    }

    enum Kind {
        PAGE_NUMBER,
        RUNNING_TITLE,
        TITLE_WITH_PAGE_NUMBER
    }

    String text() {
        return line.text;
    }
}
