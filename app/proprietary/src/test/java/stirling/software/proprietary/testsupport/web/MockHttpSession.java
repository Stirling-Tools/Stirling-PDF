package stirling.software.proprietary.testsupport.web;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import jakarta.servlet.ServletContext;
import jakarta.servlet.http.HttpSession;

/** In-memory {@link HttpSession}, ids counting up from 1 as in Spring's mock. */
public class MockHttpSession implements HttpSession {

    private static final AtomicInteger NEXT_ID = new AtomicInteger(1);

    private final Map<String, Object> attributes = new LinkedHashMap<>();
    private final long creationTime = System.currentTimeMillis();
    private final ServletContext servletContext;
    private String id;
    private int maxInactiveInterval;
    private boolean invalid;
    private boolean isNew = true;

    public MockHttpSession() {
        this(null);
    }

    public MockHttpSession(ServletContext servletContext) {
        this(servletContext, null);
    }

    public MockHttpSession(ServletContext servletContext, String id) {
        this.servletContext = servletContext;
        this.id = id != null ? id : Integer.toString(NEXT_ID.getAndIncrement());
    }

    String changeId() {
        id = Integer.toString(NEXT_ID.getAndIncrement());
        return id;
    }

    public boolean isInvalid() {
        return invalid;
    }

    public void setNew(boolean value) {
        isNew = value;
    }

    @Override
    public long getCreationTime() {
        return creationTime;
    }

    @Override
    public String getId() {
        return id;
    }

    @Override
    public long getLastAccessedTime() {
        return creationTime;
    }

    @Override
    public ServletContext getServletContext() {
        return servletContext;
    }

    @Override
    public void setMaxInactiveInterval(int interval) {
        maxInactiveInterval = interval;
    }

    @Override
    public int getMaxInactiveInterval() {
        return maxInactiveInterval;
    }

    @Override
    public Object getAttribute(String name) {
        checkValid();
        return attributes.get(name);
    }

    @Override
    public Enumeration<String> getAttributeNames() {
        checkValid();
        return Collections.enumeration(new ArrayList<>(attributes.keySet()));
    }

    @Override
    public void setAttribute(String name, Object value) {
        checkValid();
        if (value == null) {
            attributes.remove(name);
        } else {
            attributes.put(name, value);
        }
    }

    @Override
    public void removeAttribute(String name) {
        checkValid();
        attributes.remove(name);
    }

    @Override
    public void invalidate() {
        checkValid();
        invalid = true;
        attributes.clear();
    }

    @Override
    public boolean isNew() {
        return isNew;
    }

    private void checkValid() {
        if (invalid) {
            throw new IllegalStateException("The session has already been invalidated");
        }
    }
}
