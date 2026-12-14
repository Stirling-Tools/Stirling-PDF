package org.apache.logging.log4j;

public interface Marker {
    String getName();

    default boolean hasParents() {
        return false;
    }

    default Marker[] getParents() {
        return new Marker[0];
    }
}
