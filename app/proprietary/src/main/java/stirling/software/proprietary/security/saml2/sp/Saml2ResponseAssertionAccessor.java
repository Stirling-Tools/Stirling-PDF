package stirling.software.proprietary.security.saml2.sp;

import java.util.List;
import java.util.Map;

/** Values read from a validated SAML assertion. */
public interface Saml2ResponseAssertionAccessor {

    String getNameId();

    List<String> getSessionIndexes();

    Map<String, List<Object>> getAttributes();

    String getResponseValue();

    @SuppressWarnings("unchecked")
    default <A> List<A> getAttribute(String name) {
        return (List<A>) getAttributes().get(name);
    }

    @SuppressWarnings("unchecked")
    default <A> A getFirstAttribute(String name) {
        List<Object> values = getAttributes().get(name);
        return values == null || values.isEmpty() ? null : (A) values.get(0);
    }
}
