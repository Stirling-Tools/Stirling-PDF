package stirling.software.common.security;

import java.io.Serializable;

/** A request saved before redirecting to login. The chains here never save one (null cache). */
public interface SavedRequest extends Serializable {

    String getRedirectUrl();
}
