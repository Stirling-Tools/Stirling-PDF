package stirling.software.proprietary.testsupport.forkb;

import java.io.IOException;
import java.util.List;

import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;

/** Runs servlet filters in order, ending in {@code terminal} if none short-circuits. */
public final class Filters {

    private Filters() {}

    public static void run(
            List<? extends Filter> filters,
            ServletRequest request,
            ServletResponse response,
            FilterChain terminal)
            throws IOException, ServletException {
        new FilterChain() {
            private int position;

            @Override
            public void doFilter(ServletRequest req, ServletResponse res)
                    throws IOException, ServletException {
                if (position == filters.size()) {
                    terminal.doFilter(req, res);
                    return;
                }
                filters.get(position++).doFilter(req, res, this);
            }
        }.doFilter(request, response);
    }
}
