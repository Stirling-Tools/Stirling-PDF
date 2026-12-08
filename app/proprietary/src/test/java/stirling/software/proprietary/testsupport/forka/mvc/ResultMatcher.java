package stirling.software.proprietary.testsupport.forka.mvc;

/** One expectation on an {@link MvcResult}. */
@FunctionalInterface
public interface ResultMatcher {
    void match(MvcResult result) throws Exception;
}
