package stirling.software.proprietary.testsupport.forka.mvc;

import java.util.ArrayList;
import java.util.List;

/** Entry point mirroring Spring's {@code MockMvcBuilders.standaloneSetup}. */
public final class MockMvcBuilders {

    private MockMvcBuilders() {}

    public static StandaloneBuilder standaloneSetup(Object... controllers) {
        return new StandaloneBuilder(List.of(controllers));
    }

    public static final class StandaloneBuilder {
        private final List<Object> controllers;
        private final List<Object> advice = new ArrayList<>();

        StandaloneBuilder(List<Object> controllers) {
            this.controllers = controllers;
        }

        /** Objects whose {@code @ServerExceptionMapper} methods handle thrown exceptions. */
        public StandaloneBuilder setControllerAdvice(Object... handlers) {
            advice.addAll(List.of(handlers));
            return this;
        }

        public MockMvc build() {
            return new MockMvc(controllers, advice);
        }
    }
}
