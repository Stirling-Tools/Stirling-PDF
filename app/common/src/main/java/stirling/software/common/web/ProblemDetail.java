package stirling.software.common.web;

import java.net.URI;
import java.util.LinkedHashMap;
import java.util.Map;

import com.fasterxml.jackson.annotation.JsonAnyGetter;
import com.fasterxml.jackson.annotation.JsonAnySetter;
import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonPropertyOrder;

/** RFC 9457 problem details; extra properties serialize at the top level. */
@JsonInclude(JsonInclude.Include.NON_EMPTY)
// Spring 7 order: standard fields alphabetically, extensions after
@JsonPropertyOrder({"detail", "instance", "status", "title", "type"})
public class ProblemDetail {

    private static final URI BLANK_TYPE = URI.create("about:blank");

    private URI type = BLANK_TYPE;
    private String title;
    private int status;
    private String detail;
    private URI instance;
    private Map<String, Object> properties;

    protected ProblemDetail(int status) {
        this.status = status;
    }

    protected ProblemDetail() {}

    public static ProblemDetail forStatus(HttpStatusCode status) {
        return new ProblemDetail(status.value());
    }

    public static ProblemDetail forStatus(int status) {
        return new ProblemDetail(status);
    }

    public static ProblemDetail forStatusAndDetail(HttpStatusCode status, String detail) {
        ProblemDetail pd = forStatus(status);
        pd.setDetail(detail);
        return pd;
    }

    @JsonIgnore
    public URI getType() {
        return type;
    }

    // Spring 7 leaves the default about:blank type out of the JSON body
    @JsonProperty("type")
    private URI jsonType() {
        return BLANK_TYPE.equals(type) ? null : type;
    }

    @JsonProperty("type")
    public void setType(URI type) {
        this.type = type;
    }

    public String getTitle() {
        if (title == null) {
            HttpStatus resolved = HttpStatus.resolve(status);
            return resolved == null ? null : resolved.getReasonPhrase();
        }
        return title;
    }

    public void setTitle(String title) {
        this.title = title;
    }

    public int getStatus() {
        return status;
    }

    public void setStatus(int status) {
        this.status = status;
    }

    public void setStatus(HttpStatusCode status) {
        this.status = status.value();
    }

    public String getDetail() {
        return detail;
    }

    public void setDetail(String detail) {
        this.detail = detail;
    }

    public URI getInstance() {
        return instance;
    }

    public void setInstance(URI instance) {
        this.instance = instance;
    }

    @JsonAnySetter
    public void setProperty(String name, Object value) {
        if (properties == null) {
            properties = new LinkedHashMap<>();
        }
        properties.put(name, value);
    }

    @JsonAnyGetter
    public Map<String, Object> getProperties() {
        return properties;
    }

    @Override
    public String toString() {
        return getClass().getSimpleName()
                + "[type='"
                + type
                + "', title='"
                + getTitle()
                + "', status="
                + status
                + ", detail='"
                + detail
                + "', instance='"
                + instance
                + "', properties='"
                + properties
                + "']";
    }
}
