package stirling.software.common.security;

import java.beans.Introspector;
import java.lang.reflect.Method;
import java.lang.reflect.Parameter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

import io.quarkus.security.ForbiddenException;
import io.quarkus.security.UnauthorizedException;

import jakarta.annotation.Priority;
import jakarta.enterprise.inject.Any;
import jakarta.enterprise.inject.spi.Bean;
import jakarta.enterprise.inject.spi.BeanManager;
import jakarta.inject.Inject;
import jakarta.interceptor.AroundInvoke;
import jakarta.interceptor.Interceptor;
import jakarta.interceptor.InvocationContext;

/**
 * Evaluates {@link PreAuthorize} rules before the method runs. Unauthenticated callers get 401,
 * authenticated callers that fail the rule get 403.
 */
@PreAuthorize("")
@Interceptor
// Inside the audit interceptors and AutoJob, as Spring method security (order 500) was.
@Priority(Interceptor.Priority.PLATFORM_AFTER + 802) // inside AutoJob, as Spring ran it in the job
public class PreAuthorizeInterceptor {

    private final Map<String, Object> beansByName = new ConcurrentHashMap<>();

    @Inject BeanManager beanManager;

    @AroundInvoke
    Object check(InvocationContext ctx) throws Exception {
        PreAuthorize rule = ctx.getMethod().getAnnotation(PreAuthorize.class);
        if (rule == null) {
            rule = ctx.getMethod().getDeclaringClass().getAnnotation(PreAuthorize.class);
        }
        if (rule == null) {
            for (Object binding : ctx.getInterceptorBindings()) {
                if (binding instanceof PreAuthorize p) {
                    rule = p;
                }
            }
        }
        if (rule != null && !rule.value().isBlank()) {
            Authentication auth = SecurityContextHolder.getContext().getAuthentication();
            Map<String, Object> args = new HashMap<>();
            Parameter[] params = ctx.getMethod().getParameters();
            for (int i = 0; i < params.length; i++) {
                args.put(params[i].getName(), ctx.getParameters()[i]);
            }
            boolean allowed = new Evaluator(rule.value(), auth, args).evaluate();
            if (!allowed) {
                boolean anonymous =
                        auth == null
                                || auth instanceof AnonymousAuthenticationToken
                                || !auth.isAuthenticated();
                if (anonymous) {
                    throw new UnauthorizedException();
                }
                throw new ForbiddenException("Access Denied");
            }
        }
        return ctx.proceed();
    }

    private Object bean(String name) {
        return beansByName.computeIfAbsent(
                name,
                n -> {
                    Set<Bean<?>> named = beanManager.getBeans(n);
                    Bean<?> match = named.isEmpty() ? null : beanManager.resolve(named);
                    if (match == null) {
                        for (Bean<?> b : beanManager.getBeans(Object.class, Any.Literal.INSTANCE)) {
                            if (n.equals(
                                    Introspector.decapitalize(b.getBeanClass().getSimpleName()))) {
                                match = b;
                                break;
                            }
                        }
                    }
                    if (match == null) {
                        throw new IllegalStateException(
                                "No bean named '" + n + "' for @PreAuthorize");
                    }
                    return beanManager.getReference(
                            match,
                            match.getBeanClass(),
                            beanManager.createCreationalContext(match));
                });
    }

    /** Recursive-descent evaluator for the expression subset used in this codebase. */
    private final class Evaluator {
        private final String src;
        private final Authentication auth;
        private final Map<String, Object> args;
        private int pos;

        Evaluator(String src, Authentication auth, Map<String, Object> args) {
            this.src = src;
            this.auth = auth;
            this.args = args;
        }

        boolean evaluate() throws Exception {
            boolean v = or();
            skip();
            if (pos != src.length()) {
                throw new IllegalArgumentException(
                        "Unparsed @PreAuthorize tail: " + src.substring(pos));
            }
            return v;
        }

        private boolean or() throws Exception {
            boolean v = and();
            while (true) {
                skip();
                if (src.startsWith("||", pos)) {
                    pos += 2;
                } else if (word("or")) {
                    pos += 2;
                } else {
                    return v;
                }
                boolean r = and();
                v = v || r;
            }
        }

        private boolean and() throws Exception {
            boolean v = unary();
            while (true) {
                skip();
                if (src.startsWith("&&", pos)) {
                    pos += 2;
                } else if (word("and")) {
                    pos += 3;
                } else {
                    return v;
                }
                boolean r = unary();
                v = v && r;
            }
        }

        private boolean unary() throws Exception {
            skip();
            if (src.startsWith("!", pos)) {
                pos++;
                return !unary();
            }
            if (word("not")) {
                pos += 3;
                return !unary();
            }
            if (src.startsWith("(", pos)) {
                pos++;
                boolean v = or();
                expect(')');
                return v;
            }
            return truthy(primary());
        }

        private Object primary() throws Exception {
            skip();
            if (src.startsWith("@", pos)) {
                pos++;
                String beanName = ident();
                expect('.');
                String method = ident();
                List<Object> callArgs = callArgs();
                return invoke(bean(beanName), method, callArgs);
            }
            String name = ident();
            skip();
            if (pos < src.length() && src.charAt(pos) == '(') {
                return builtin(name, callArgs());
            }
            return switch (name) {
                case "authentication" -> auth;
                case "principal" -> auth == null ? null : auth.getPrincipal();
                case "true" -> Boolean.TRUE;
                case "false" -> Boolean.FALSE;
                default -> throw new IllegalArgumentException("Unknown name " + name);
            };
        }

        private Object builtin(String name, List<Object> a) {
            boolean authenticated =
                    auth != null
                            && auth.isAuthenticated()
                            && !(auth instanceof AnonymousAuthenticationToken);
            return switch (name) {
                case "permitAll" -> true;
                case "denyAll" -> false;
                case "isAuthenticated", "isFullyAuthenticated" -> authenticated;
                case "isAnonymous" -> !authenticated;
                case "hasRole" -> hasAny(a, true);
                case "hasAnyRole" -> hasAny(a, true);
                case "hasAuthority" -> hasAny(a, false);
                case "hasAnyAuthority" -> hasAny(a, false);
                default -> throw new IllegalArgumentException("Unknown function " + name);
            };
        }

        private boolean hasAny(List<Object> wanted, boolean rolePrefix) {
            if (auth == null) {
                return false;
            }
            for (Object w : wanted) {
                String want = String.valueOf(w);
                if (rolePrefix && !want.startsWith("ROLE_")) {
                    want = "ROLE_" + want;
                }
                for (GrantedAuthority ga : auth.getAuthorities()) {
                    if (want.equals(ga.getAuthority())) {
                        return true;
                    }
                }
            }
            return false;
        }

        private List<Object> callArgs() throws Exception {
            expect('(');
            List<Object> out = new ArrayList<>();
            skip();
            if (src.startsWith(")", pos)) {
                pos++;
                return out;
            }
            while (true) {
                out.add(value());
                skip();
                if (src.startsWith(",", pos)) {
                    pos++;
                    continue;
                }
                expect(')');
                return out;
            }
        }

        private Object value() throws Exception {
            skip();
            char c = src.charAt(pos);
            if (c == '\'') {
                int end = src.indexOf('\'', pos + 1);
                String s = src.substring(pos + 1, end);
                pos = end + 1;
                return s;
            }
            if (c == '#') {
                pos++;
                String n = ident();
                return args.get(n);
            }
            if (Character.isDigit(c)) {
                int start = pos;
                while (pos < src.length() && Character.isDigit(src.charAt(pos))) {
                    pos++;
                }
                return Long.parseLong(src.substring(start, pos));
            }
            return primary();
        }

        private Object invoke(Object target, String method, List<Object> callArgs)
                throws Exception {
            for (Method m : target.getClass().getMethods()) {
                if (m.getName().equals(method) && m.getParameterCount() == callArgs.size()) {
                    Object[] converted = new Object[callArgs.size()];
                    Class<?>[] types = m.getParameterTypes();
                    boolean ok = true;
                    for (int i = 0; i < converted.length; i++) {
                        Object a = callArgs.get(i);
                        if (a instanceof Long l
                                && (types[i] == Long.class || types[i] == long.class)) {
                            converted[i] = l;
                        } else if (a instanceof Long l
                                && (types[i] == Integer.class || types[i] == int.class)) {
                            converted[i] = l.intValue();
                        } else if (a == null || types[i].isInstance(a) || types[i].isPrimitive()) {
                            converted[i] = a;
                        } else {
                            ok = false;
                        }
                    }
                    if (ok) {
                        return m.invoke(target, converted);
                    }
                }
            }
            throw new IllegalArgumentException("No method " + method + " on " + target.getClass());
        }

        private boolean truthy(Object v) {
            return v instanceof Boolean b && b;
        }

        private String ident() {
            skip();
            int start = pos;
            while (pos < src.length() && Character.isJavaIdentifierPart(src.charAt(pos))) {
                pos++;
            }
            if (start == pos) {
                throw new IllegalArgumentException("Expected identifier at " + pos + " in " + src);
            }
            return src.substring(start, pos);
        }

        private boolean word(String w) {
            return src.startsWith(w, pos)
                    && (pos + w.length() >= src.length()
                            || !Character.isJavaIdentifierPart(src.charAt(pos + w.length())))
                    && (pos == 0 || !Character.isJavaIdentifierPart(src.charAt(pos - 1)));
        }

        private void expect(char c) {
            skip();
            if (pos >= src.length() || src.charAt(pos) != c) {
                throw new IllegalArgumentException("Expected '" + c + "' at " + pos + " in " + src);
            }
            pos++;
        }

        private void skip() {
            while (pos < src.length() && Character.isWhitespace(src.charAt(pos))) {
                pos++;
            }
        }
    }
}
