package stirling.software.SPDF.model.api.security;

import com.fasterxml.jackson.annotation.JsonValue;

/**
 * What holds a signing key. {@link #USB_TOKEN} is only ever reported from a reader-name or module
 * table match; removable hardware without that evidence is {@link #SMART_CARD}, and a source with
 * no evidence at all is {@link #UNKNOWN}, so a guess never reaches the user as fact.
 */
public enum HardwareKeyKind {
    USB_TOKEN("usb-token"),
    SMART_CARD("smart-card"),
    PLATFORM("platform"),
    REMOTE("remote"),
    SOFTWARE("software"),
    UNKNOWN("unknown");

    private final String wireName;

    HardwareKeyKind(String wireName) {
        this.wireName = wireName;
    }

    @JsonValue
    public String wireName() {
        return wireName;
    }

    public boolean isRemovableClass() {
        return this == USB_TOKEN || this == SMART_CARD;
    }
}
