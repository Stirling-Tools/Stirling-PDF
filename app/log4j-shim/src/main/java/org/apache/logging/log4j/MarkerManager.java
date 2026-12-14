package org.apache.logging.log4j;

import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

public final class MarkerManager {
    private static final ConcurrentMap<String, Marker> MARKERS = new ConcurrentHashMap<>();

    private MarkerManager() {
    }

    public static Marker getMarker(final String name) {
        Marker m = MARKERS.get(name);
        if (m == null) {
            m = new SimpleMarker(name);
            final Marker prev = MARKERS.putIfAbsent(name, m);
            if (prev != null) {
                m = prev;
            }
        }
        return m;
    }

    private static final class SimpleMarker implements Marker {
        private final String name;

        SimpleMarker(final String name) {
            this.name = name;
        }

        @Override
        public String getName() {
            return name;
        }

        @Override
        public boolean equals(final Object o) {
            return o instanceof Marker && name.equals(((Marker) o).getName());
        }

        @Override
        public int hashCode() {
            return name.hashCode();
        }

        @Override
        public String toString() {
            return name;
        }
    }
}
