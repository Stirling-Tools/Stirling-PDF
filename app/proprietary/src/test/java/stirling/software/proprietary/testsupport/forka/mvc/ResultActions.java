package stirling.software.proprietary.testsupport.forka.mvc;

/** Chains expectations on a performed request. */
public final class ResultActions {

    private final MvcResult result;

    ResultActions(MvcResult result) {
        this.result = result;
    }

    public ResultActions andExpect(ResultMatcher matcher) throws Exception {
        matcher.match(result);
        return this;
    }

    public ResultActions andDo(ResultMatcher handler) throws Exception {
        handler.match(result);
        return this;
    }

    public MvcResult andReturn() {
        return result;
    }
}
