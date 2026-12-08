package stirling.software.proprietary.data.support;

import java.beans.Introspector;
import java.lang.reflect.Field;
import java.lang.reflect.Member;
import java.lang.reflect.Method;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Proxy;
import java.lang.reflect.Type;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import jakarta.persistence.Entity;
import jakarta.persistence.EntityGraph;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import jakarta.persistence.Parameter;
import jakarta.persistence.Subgraph;
import jakarta.persistence.Tuple;
import jakarta.persistence.TupleElement;
import jakarta.persistence.metamodel.Attribute;
import jakarta.persistence.metamodel.ManagedType;
import jakarta.persistence.metamodel.Metamodel;
import jakarta.persistence.metamodel.PluralAttribute;
import jakarta.persistence.metamodel.SingularAttribute;

import stirling.software.proprietary.data.IncorrectResultSizeDataAccessException;
import stirling.software.proprietary.data.Lock;
import stirling.software.proprietary.data.Modifying;
import stirling.software.proprietary.data.Page;
import stirling.software.proprietary.data.PageImpl;
import stirling.software.proprietary.data.Pageable;
import stirling.software.proprietary.data.Param;
import stirling.software.proprietary.data.Query;
import stirling.software.proprietary.data.Sort;

/**
 * One repository method: either a {@link Query} or a Spring Data derived query such as {@code
 * findByTeamIdAndStatusInOrderByCreatedAtDesc}. Parsed once, executed per call.
 */
final class QueryMethod {

    private static final Pattern SUBJECT =
            Pattern.compile(
                    "^(find|read|get|query|search|stream|count|exists|delete|remove)(\\p{Lu}.*?)??By(.*)$");
    private static final Pattern LIMIT = Pattern.compile("(First|Top)(\\d*)");
    private static final Pattern ORDER_PART = Pattern.compile("(.+?)(Asc|Desc)?$");
    private static final Pattern ALIAS =
            Pattern.compile(
                    "(?i)\\bfrom\\s+[\\w.$]+(?:\\s+as)?\\s+(?!where\\b|join\\b|left\\b|inner\\b|order\\b|group\\b)(\\w+)");

    private enum Kind {
        ANNOTATED,
        FIND,
        COUNT,
        EXISTS,
        DELETE
    }

    private final Method method;
    private final Class<?> domainClass;
    private final Kind kind;
    private final Query query;
    private final Modifying modifying;
    private final LockModeType lockMode;
    private final String[] fetchPaths;
    private final java.lang.reflect.Parameter[] params;
    private final int pageableIndex;
    private final int sortIndex;
    private final Class<?> returnType;
    private final Class<?> elementType;

    // derived
    private boolean distinct;
    private Integer maxResults;
    private final List<List<Condition>> orGroups = new ArrayList<>();
    private final List<Sort.Order> staticOrder = new ArrayList<>();

    QueryMethod(Method method, Class<?> domainClass, EntityManager em) {
        this.method = method;
        this.domainClass = domainClass;
        this.query = method.getAnnotation(Query.class);
        this.modifying = method.getAnnotation(Modifying.class);
        Lock lock = method.getAnnotation(Lock.class);
        this.lockMode = lock == null ? null : lock.value();
        stirling.software.proprietary.data.EntityGraph graph =
                method.getAnnotation(stirling.software.proprietary.data.EntityGraph.class);
        this.fetchPaths = graph == null ? new String[0] : graph.attributePaths();
        this.params = method.getParameters();
        int pageable = -1;
        int sort = -1;
        for (int i = 0; i < params.length; i++) {
            if (Pageable.class.isAssignableFrom(params[i].getType())) pageable = i;
            if (Sort.class.isAssignableFrom(params[i].getType())) sort = i;
        }
        this.pageableIndex = pageable;
        this.sortIndex = sort;
        this.returnType = method.getReturnType();
        this.elementType = elementType(method.getGenericReturnType());
        if (query != null) {
            this.kind = Kind.ANNOTATED;
        } else {
            this.kind = parse(method.getName(), em.getMetamodel());
        }
    }

    private Kind parse(String name, Metamodel metamodel) {
        Matcher m = SUBJECT.matcher(name);
        if (!m.matches()) {
            throw new IllegalStateException(
                    "Cannot derive a query from "
                            + method
                            + "; add @Query or a custom implementation");
        }
        String verb = m.group(1);
        String subject = m.group(2) == null ? "" : m.group(2);
        String predicate = m.group(3);
        Kind k =
                switch (verb) {
                    case "count" -> Kind.COUNT;
                    case "exists" -> Kind.EXISTS;
                    case "delete", "remove" -> Kind.DELETE;
                    default -> Kind.FIND;
                };
        distinct = subject.contains("Distinct");
        Matcher limit = LIMIT.matcher(subject);
        if (limit.find()) {
            maxResults = limit.group(2).isEmpty() ? 1 : Integer.parseInt(limit.group(2));
        }
        int orderBy = predicate.indexOf("OrderBy");
        if (orderBy >= 0) {
            parseOrder(predicate.substring(orderBy + "OrderBy".length()), metamodel);
            predicate = predicate.substring(0, orderBy);
        }
        boolean allIgnoreCase = false;
        for (String suffix : new String[] {"AllIgnoreCase", "AllIgnoringCase"}) {
            if (predicate.endsWith(suffix)) {
                allIgnoreCase = true;
                predicate = predicate.substring(0, predicate.length() - suffix.length());
            }
        }
        if (!predicate.isEmpty()) {
            for (String or : predicate.split("Or(?=\\p{Lu})")) {
                List<Condition> and = new ArrayList<>();
                for (String part : or.split("And(?=\\p{Lu})")) {
                    and.add(Condition.parse(part, allIgnoreCase, domainClass, metamodel));
                }
                orGroups.add(and);
            }
        }
        return k;
    }

    private void parseOrder(String clause, Metamodel metamodel) {
        Matcher parts = Pattern.compile("(\\p{Lu}.*?)(Asc|Desc)(?=\\p{Lu}|$)").matcher(clause);
        int end = 0;
        while (parts.find()) {
            Path path = Path.resolve(parts.group(1), domainClass, metamodel);
            staticOrder.add(
                    new Sort.Order(
                            "Desc".equals(parts.group(2))
                                    ? Sort.Direction.DESC
                                    : Sort.Direction.ASC,
                            path.dotted()));
            end = parts.end();
        }
        if (end < clause.length()) {
            Path path = Path.resolve(clause.substring(end), domainClass, metamodel);
            staticOrder.add(new Sort.Order(Sort.Direction.ASC, path.dotted()));
        }
    }

    Object execute(EntityManager em, Object[] args) {
        if (args == null) {
            args = new Object[0];
        }
        return kind == Kind.ANNOTATED ? executeAnnotated(em, args) : executeDerived(em, args);
    }

    private Pageable pageable(Object[] args) {
        return pageableIndex < 0 ? null : (Pageable) args[pageableIndex];
    }

    private Sort sort(Object[] args) {
        Sort sort = sortIndex < 0 ? null : (Sort) args[sortIndex];
        Pageable pageable = pageable(args);
        if ((sort == null || sort.isUnsorted()) && pageable != null) {
            sort = pageable.getSort();
        }
        return sort == null ? Sort.unsorted() : sort;
    }

    private Object executeAnnotated(EntityManager em, Object[] args) {
        String text = query.value();
        Sort sort = sort(args);
        if (sort.isSorted()) {
            text = appendSort(text, sort);
        }
        if (modifying != null) {
            if (modifying.flushAutomatically()) {
                em.flush();
            }
            jakarta.persistence.Query q =
                    query.nativeQuery() ? em.createNativeQuery(text) : em.createQuery(text);
            bind(q, args);
            int updated = q.executeUpdate();
            if (modifying.clearAutomatically()) {
                em.clear();
            }
            return convertScalar(updated);
        }
        boolean projection = isProjection(elementType);
        jakarta.persistence.Query q;
        if (query.nativeQuery()) {
            if (projection) {
                q = em.createNativeQuery(text, Tuple.class);
            } else if (elementType.isAnnotationPresent(Entity.class)) {
                q = em.createNativeQuery(text, elementType);
            } else {
                q = em.createNativeQuery(text);
            }
        } else {
            q = projection ? em.createQuery(text, Tuple.class) : em.createQuery(text);
        }
        bind(q, args);
        applyHints(em, q);
        Pageable pageable = pageable(args);
        if (pageable != null && pageable.isPaged()) {
            q.setFirstResult((int) pageable.getOffset());
            q.setMaxResults(pageable.getPageSize());
        }
        if (Page.class.isAssignableFrom(returnType)) {
            List<?> content = mapRows(q.getResultList(), projection);
            long total = annotatedCount(em, args, pageable, content.size());
            return new PageImpl<>(content, pageable, total);
        }
        return shapeResult(q, projection);
    }

    private long annotatedCount(EntityManager em, Object[] args, Pageable pageable, int pageSize) {
        if (pageable == null || pageable.isUnpaged()) {
            return pageSize;
        }
        String countText =
                query.countQuery().isBlank() ? countQueryFor(query.value()) : query.countQuery();
        jakarta.persistence.Query count =
                query.nativeQuery() ? em.createNativeQuery(countText) : em.createQuery(countText);
        bind(count, args);
        return ((Number) count.getSingleResult()).longValue();
    }

    private void bind(jakarta.persistence.Query q, Object[] args) {
        List<Integer> bindable = new ArrayList<>();
        for (int i = 0; i < params.length; i++) {
            if (i != pageableIndex && i != sortIndex) bindable.add(i);
        }
        for (Parameter<?> p : q.getParameters()) {
            if (p.getName() != null) {
                int index = indexOf(p.getName());
                if (index < 0) {
                    throw new IllegalStateException(
                            "No method parameter for :" + p.getName() + " in " + method);
                }
                q.setParameter(p.getName(), args[index]);
            } else if (p.getPosition() != null) {
                q.setParameter(p.getPosition(), args[bindable.get(p.getPosition() - 1)]);
            }
        }
    }

    private int indexOf(String name) {
        for (int i = 0; i < params.length; i++) {
            Param param = params[i].getAnnotation(Param.class);
            if (param != null && param.value().equals(name)) return i;
        }
        for (int i = 0; i < params.length; i++) {
            if (params[i].isNamePresent() && params[i].getName().equals(name)) return i;
        }
        return -1;
    }

    private void applyHints(EntityManager em, jakarta.persistence.Query q) {
        if (lockMode != null) {
            q.setLockMode(lockMode);
        }
        if (fetchPaths.length > 0) {
            q.setHint("jakarta.persistence.fetchgraph", fetchGraph(em));
        }
    }

    private EntityGraph<?> fetchGraph(EntityManager em) {
        EntityGraph<?> graph = em.createEntityGraph(domainClass);
        for (String path : fetchPaths) {
            String[] segments = path.split("\\.");
            if (segments.length == 1) {
                graph.addAttributeNodes(segments[0]);
                continue;
            }
            Subgraph<?> sub = graph.addSubgraph(segments[0]);
            for (int i = 1; i < segments.length - 1; i++) {
                sub = sub.addSubgraph(segments[i]);
            }
            sub.addAttributeNodes(segments[segments.length - 1]);
        }
        return graph;
    }

    private Object executeDerived(EntityManager em, Object[] args) {
        StringBuilder where = new StringBuilder();
        List<Object> values = new ArrayList<>();
        Set<String> joins = new LinkedHashSet<>();
        int argIndex = 0;
        for (List<Condition> group : orGroups) {
            StringBuilder and = new StringBuilder();
            for (Condition c : group) {
                Object[] own = new Object[c.arity()];
                for (int i = 0; i < own.length; i++) {
                    while (argIndex == pageableIndex || argIndex == sortIndex) argIndex++;
                    own[i] = args[argIndex++];
                }
                if (!and.isEmpty()) and.append(" and ");
                and.append(c.render(own, values, joins));
            }
            if (!where.isEmpty()) where.append(" or ");
            where.append('(').append(and).append(')');
        }
        String from =
                " from "
                        + em.getMetamodel().entity(domainClass).getName()
                        + " x"
                        + String.join("", joins);
        String whereClause = where.isEmpty() ? "" : " where " + where;
        switch (kind) {
            case COUNT -> {
                jakarta.persistence.Query q =
                        em.createQuery(
                                "select count("
                                        + (distinct ? "distinct " : "")
                                        + "x)"
                                        + from
                                        + whereClause);
                bindValues(q, values);
                return convertScalar(q.getSingleResult());
            }
            case EXISTS -> {
                jakarta.persistence.Query q = em.createQuery("select 1" + from + whereClause);
                bindValues(q, values);
                q.setMaxResults(1);
                return !q.getResultList().isEmpty();
            }
            default -> {
                Sort sort = sort(args);
                Sort order = staticOrder.isEmpty() ? sort : Sort.by(staticOrder).and(sort);
                String select = "select " + (distinct ? "distinct " : "") + "x";
                jakarta.persistence.Query q =
                        em.createQuery(select + from + whereClause + orderBy("x", order));
                bindValues(q, values);
                applyHints(em, q);
                Pageable pageable = pageable(args);
                if (pageable != null && pageable.isPaged()) {
                    q.setFirstResult((int) pageable.getOffset());
                    q.setMaxResults(
                            maxResults == null
                                    ? pageable.getPageSize()
                                    : Math.min(maxResults, pageable.getPageSize()));
                } else if (maxResults != null) {
                    q.setMaxResults(maxResults);
                }
                if (kind == Kind.DELETE) {
                    List<?> found = q.getResultList();
                    for (Object entity : found) {
                        em.remove(entity);
                    }
                    if (returnType == void.class || returnType == Void.class) return null;
                    if (Collection.class.isAssignableFrom(returnType))
                        return new ArrayList<>(found);
                    return convertScalar(found.size());
                }
                if (Page.class.isAssignableFrom(returnType)) {
                    List<?> content = q.getResultList();
                    long total = content.size();
                    if (pageable != null && pageable.isPaged()) {
                        jakarta.persistence.Query count =
                                em.createQuery(
                                        "select count("
                                                + (distinct ? "distinct " : "")
                                                + "x)"
                                                + from
                                                + whereClause);
                        bindValues(count, values);
                        total = ((Number) count.getSingleResult()).longValue();
                    }
                    return new PageImpl<>(content, pageable, total);
                }
                return shapeResult(q, false);
            }
        }
    }

    private static void bindValues(jakarta.persistence.Query q, List<Object> values) {
        for (int i = 0; i < values.size(); i++) {
            q.setParameter("p" + i, values.get(i));
        }
    }

    private Object shapeResult(jakarta.persistence.Query q, boolean projection) {
        if (Stream.class.isAssignableFrom(returnType)) {
            Stream<?> stream = q.getResultStream();
            return projection ? stream.map(this::project) : stream;
        }
        if (Iterable.class.isAssignableFrom(returnType) || returnType.isArray()) {
            List<?> rows = mapRows(q.getResultList(), projection);
            if (Set.class.isAssignableFrom(returnType)) return new LinkedHashSet<>(rows);
            return new ArrayList<>(rows);
        }
        if (returnType == void.class) {
            q.getResultList();
            return null;
        }
        List<?> rows = q.getResultList();
        if (rows.size() > 1) {
            throw new IncorrectResultSizeDataAccessException(
                    "query did not return a unique result: " + rows.size());
        }
        Object single = rows.isEmpty() ? null : rows.get(0);
        if (single != null && projection) single = project(single);
        if (returnType == Optional.class) {
            return Optional.ofNullable(convert(single, elementType));
        }
        return convertScalar(single);
    }

    private List<?> mapRows(List<?> rows, boolean projection) {
        if (!projection) {
            return rows;
        }
        List<Object> mapped = new ArrayList<>(rows.size());
        for (Object row : rows) mapped.add(project(row));
        return mapped;
    }

    private boolean isProjection(Class<?> type) {
        return type.isInterface()
                && !type.getName().startsWith("java.")
                && !type.isAnnotationPresent(Entity.class);
    }

    /** Interface projection backed by a tuple; getters read the alias of the same name. */
    private Object project(Object row) {
        Tuple tuple = (Tuple) row;
        return Proxy.newProxyInstance(
                elementType.getClassLoader(),
                new Class<?>[] {elementType},
                (proxy, m, a) -> {
                    if (m.getDeclaringClass() == Object.class) {
                        return switch (m.getName()) {
                            case "equals" -> proxy == a[0];
                            case "hashCode" -> System.identityHashCode(proxy);
                            default -> elementType.getSimpleName() + tupleMap(tuple);
                        };
                    }
                    if (m.isDefault()) {
                        return java.lang.reflect.InvocationHandler.invokeDefault(proxy, m, a);
                    }
                    String property = propertyName(m.getName());
                    for (TupleElement<?> element : tuple.getElements()) {
                        if (element.getAlias() != null
                                && element.getAlias().equalsIgnoreCase(property)) {
                            return convert(tuple.get(element), m.getReturnType());
                        }
                    }
                    return null;
                });
    }

    private static Map<String, Object> tupleMap(Tuple tuple) {
        Map<String, Object> map = new java.util.LinkedHashMap<>();
        for (TupleElement<?> e : tuple.getElements()) map.put(e.getAlias(), tuple.get(e));
        return map;
    }

    private static String propertyName(String getter) {
        if (getter.startsWith("get") && getter.length() > 3)
            return Introspector.decapitalize(getter.substring(3));
        if (getter.startsWith("is") && getter.length() > 2)
            return Introspector.decapitalize(getter.substring(2));
        return getter;
    }

    private Object convertScalar(Object value) {
        if (returnType == Optional.class) {
            return Optional.ofNullable(convert(value, elementType));
        }
        return convert(value, returnType);
    }

    static Object convert(Object value, Class<?> target) {
        if (value == null) {
            if (target == boolean.class) return false;
            if (target.isPrimitive() && target != void.class) return convert(0, target);
            return null;
        }
        if (target.isInstance(value)) return value;
        if (value instanceof Number n) {
            if (target == long.class || target == Long.class) return n.longValue();
            if (target == int.class || target == Integer.class) return n.intValue();
            if (target == double.class || target == Double.class) return n.doubleValue();
            if (target == short.class || target == Short.class) return n.shortValue();
            if (target == float.class || target == Float.class) return n.floatValue();
            if (target == boolean.class || target == Boolean.class) return n.intValue() != 0;
            if (target == java.math.BigDecimal.class) return new java.math.BigDecimal(n.toString());
            if (target == java.math.BigInteger.class)
                return java.math.BigInteger.valueOf(n.longValue());
        }
        if (target == boolean.class && value instanceof Boolean) return value;
        if (value instanceof java.sql.Timestamp ts) {
            if (target == java.time.Instant.class) return ts.toInstant();
            if (target == java.time.LocalDateTime.class) return ts.toLocalDateTime();
        }
        if (value instanceof java.time.OffsetDateTime odt && target == java.time.Instant.class) {
            return odt.toInstant();
        }
        if (target == String.class
                && (value instanceof java.util.UUID || value instanceof Character)) {
            return value.toString();
        }
        if (target == java.util.UUID.class && value instanceof String s)
            return java.util.UUID.fromString(s);
        if (target.isEnum() && value instanceof String s) {
            @SuppressWarnings({"unchecked", "rawtypes"})
            Object constant = Enum.valueOf((Class<? extends Enum>) target, s);
            return constant;
        }
        return value;
    }

    private static Class<?> elementType(Type generic) {
        if (generic instanceof ParameterizedType pt && pt.getActualTypeArguments().length == 1) {
            Type arg = pt.getActualTypeArguments()[0];
            if (arg instanceof Class<?> c) return c;
            if (arg instanceof ParameterizedType inner && inner.getRawType() instanceof Class<?> c)
                return c;
            if (arg instanceof java.lang.reflect.GenericArrayType) return Object[].class;
            return Object.class;
        }
        return generic instanceof Class<?> c ? c : Object.class;
    }

    static String orderBy(String alias, Sort sort) {
        if (sort == null || sort.isUnsorted()) {
            return "";
        }
        StringBuilder sb = new StringBuilder(" order by ");
        Iterator<Sort.Order> it = sort.iterator();
        while (it.hasNext()) {
            Sort.Order o = it.next();
            String path = alias + "." + o.getProperty();
            sb.append(o.isIgnoreCase() ? "upper(" + path + ")" : path)
                    .append(o.isAscending() ? " asc" : " desc");
            if (it.hasNext()) sb.append(", ");
        }
        return sb.toString();
    }

    private static String appendSort(String jpql, Sort sort) {
        Matcher m = ALIAS.matcher(jpql);
        String alias = m.find() ? m.group(1) : "x";
        String clause = orderBy(alias, sort);
        if (Pattern.compile("(?i)\\border\\s+by\\b").matcher(jpql).find()) {
            return jpql + ", " + clause.substring(" order by ".length());
        }
        return jpql + clause;
    }

    /** Spring's count derivation: {@code select count(alias)} over the same from/where. */
    static String countQueryFor(String jpql) {
        Matcher from = Pattern.compile("(?i)\\bfrom\\b").matcher(jpql);
        if (!from.find()) {
            throw new IllegalStateException("Cannot derive a count query from " + jpql);
        }
        String head = jpql.substring(0, from.start());
        String tail = jpql.substring(from.start());
        Matcher alias = ALIAS.matcher(tail);
        String a = alias.find() ? alias.group(1) : "*";
        boolean distinct = Pattern.compile("(?i)\\bdistinct\\b").matcher(head).find();
        tail = tail.replaceAll("(?is)\\border\\s+by\\b.*$", "");
        tail = tail.replaceAll("(?i)\\bjoin\\s+fetch\\b", "join");
        return "select count(" + (distinct ? "distinct " : "") + a + ") " + tail;
    }

    static Object readAttribute(Object entity, Attribute<?, ?> attribute) {
        Member member = attribute.getJavaMember();
        try {
            if (member instanceof Field f) {
                f.setAccessible(true);
                return f.get(entity);
            }
            if (member instanceof Method m) {
                m.setAccessible(true);
                return m.invoke(entity);
            }
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException(e);
        }
        return null;
    }

    /** A resolved property path; plural hops become joins. */
    record Path(List<String> segments, List<Boolean> plural, Class<?> leafType) {

        String dotted() {
            return String.join(".", segments);
        }

        static Path resolve(String camel, Class<?> root, Metamodel metamodel) {
            List<String> segments = new ArrayList<>();
            List<Boolean> plural = new ArrayList<>();
            Class<?> leaf =
                    walk(
                            camel.replace("_", ""),
                            camel.contains("_") ? camel.split("_") : null,
                            root,
                            metamodel,
                            segments,
                            plural);
            if (leaf == null) {
                throw new IllegalStateException(
                        "No property '" + camel + "' found for type " + root.getSimpleName());
            }
            return new Path(segments, plural, leaf);
        }

        private static Class<?> walk(
                String camel,
                String[] explicit,
                Class<?> type,
                Metamodel metamodel,
                List<String> segments,
                List<Boolean> plural) {
            if (explicit != null) {
                Class<?> current = type;
                for (String part : explicit) {
                    Attribute<?, ?> a =
                            attribute(metamodel, current, Introspector.decapitalize(part));
                    if (a == null) return null;
                    segments.add(a.getName());
                    plural.add(a.isCollection());
                    current = target(a);
                }
                return current;
            }
            List<Integer> cuts = new ArrayList<>();
            for (int i = 1; i < camel.length(); i++) {
                if (Character.isUpperCase(camel.charAt(i))) cuts.add(i);
            }
            cuts.add(camel.length());
            for (int c = cuts.size() - 1; c >= 0; c--) {
                String head = Introspector.decapitalize(camel.substring(0, cuts.get(c)));
                Attribute<?, ?> a = attribute(metamodel, type, head);
                if (a == null) continue;
                String rest = camel.substring(cuts.get(c));
                segments.add(a.getName());
                plural.add(a.isCollection());
                if (rest.isEmpty()) return target(a);
                Class<?> next = target(a);
                int mark = segments.size();
                Class<?> leaf = walk(rest, null, next, metamodel, segments, plural);
                if (leaf != null) return leaf;
                segments.subList(mark - 1, segments.size()).clear();
                plural.subList(mark - 1, plural.size()).clear();
            }
            return null;
        }

        private static Attribute<?, ?> attribute(Metamodel metamodel, Class<?> type, String name) {
            ManagedType<?> managed;
            try {
                managed = metamodel.managedType(type);
            } catch (IllegalArgumentException e) {
                return null;
            }
            for (Attribute<?, ?> a : managed.getAttributes()) {
                if (a.getName().equals(name)) return a;
            }
            return null;
        }

        private static Class<?> target(Attribute<?, ?> a) {
            if (a instanceof PluralAttribute<?, ?, ?> p) return p.getElementType().getJavaType();
            if (a instanceof SingularAttribute<?, ?> s) return s.getType().getJavaType();
            return a.getJavaType();
        }

        /** Expression for this path, registering joins for collection hops. */
        String expression(Set<String> joins) {
            String current = "x";
            for (int i = 0; i < segments.size(); i++) {
                String next = current + "." + segments.get(i);
                if (plural.get(i)) {
                    String alias = "j" + Math.abs(next.hashCode());
                    joins.add(" join " + next + " " + alias);
                    current = alias;
                } else {
                    current = next;
                }
            }
            return current;
        }

        /** Like {@link #expression} but leaves a final collection unjoined (for IS EMPTY). */
        String collectionExpression(Set<String> joins) {
            if (!plural.get(plural.size() - 1)) {
                return expression(joins);
            }
            Path parent =
                    new Path(
                            segments.subList(0, segments.size() - 1),
                            plural.subList(0, plural.size() - 1),
                            leafType);
            String base = parent.segments.isEmpty() ? "x" : parent.expression(joins);
            return base + "." + segments.get(segments.size() - 1);
        }
    }

    /** One {@code PropertyKeyword} predicate part. */
    record Condition(Path path, Type type, boolean ignoreCase) {

        enum Type {
            BETWEEN(2, "IsBetween", "Between"),
            IS_NOT_NULL(0, "IsNotNull", "NotNull"),
            IS_NULL(0, "IsNull", "Null"),
            LESS_THAN(1, "IsLessThan", "LessThan"),
            LESS_THAN_EQUAL(1, "IsLessThanEqual", "LessThanEqual"),
            GREATER_THAN(1, "IsGreaterThan", "GreaterThan"),
            GREATER_THAN_EQUAL(1, "IsGreaterThanEqual", "GreaterThanEqual"),
            BEFORE(1, "IsBefore", "Before"),
            AFTER(1, "IsAfter", "After"),
            NOT_LIKE(1, "IsNotLike", "NotLike"),
            LIKE(1, "IsLike", "Like"),
            STARTING_WITH(1, "IsStartingWith", "StartingWith", "StartsWith"),
            ENDING_WITH(1, "IsEndingWith", "EndingWith", "EndsWith"),
            IS_NOT_EMPTY(0, "IsNotEmpty", "NotEmpty"),
            IS_EMPTY(0, "IsEmpty", "Empty"),
            NOT_CONTAINING(1, "IsNotContaining", "NotContaining", "NotContains"),
            CONTAINING(1, "IsContaining", "Containing", "Contains"),
            NOT_IN(1, "IsNotIn", "NotIn"),
            IN(1, "IsIn", "In"),
            TRUE(0, "IsTrue", "True"),
            FALSE(0, "IsFalse", "False"),
            NEGATING_SIMPLE_PROPERTY(1, "IsNot", "Not"),
            SIMPLE_PROPERTY(1, "Is", "Equals");

            final int arity;
            final String[] keywords;

            Type(int arity, String... keywords) {
                this.arity = arity;
                this.keywords = keywords;
            }
        }

        int arity() {
            return type.arity;
        }

        static Condition parse(
                String part, boolean allIgnoreCase, Class<?> root, Metamodel metamodel) {
            boolean ignoreCase = false;
            for (String suffix : new String[] {"IgnoreCase", "IgnoringCase"}) {
                if (part.endsWith(suffix)) {
                    ignoreCase = true;
                    part = part.substring(0, part.length() - suffix.length());
                }
            }
            Type found = Type.SIMPLE_PROPERTY;
            String property = part;
            outer:
            for (Type t : Type.values()) {
                for (String keyword : t.keywords) {
                    if (part.endsWith(keyword) && part.length() > keyword.length()) {
                        found = t;
                        property = part.substring(0, part.length() - keyword.length());
                        break outer;
                    }
                }
            }
            Path path = Path.resolve(property, root, metamodel);
            boolean stringLeaf = path.leafType() == String.class;
            return new Condition(path, found, (ignoreCase || allIgnoreCase) && stringLeaf);
        }

        String render(Object[] args, List<Object> values, Set<String> joins) {
            String p;
            if (type == Type.IS_EMPTY || type == Type.IS_NOT_EMPTY) {
                p = path.collectionExpression(joins);
                return p + (type == Type.IS_EMPTY ? " is empty" : " is not empty");
            }
            boolean collectionContains =
                    (type == Type.CONTAINING || type == Type.NOT_CONTAINING)
                            && path.plural().get(path.plural().size() - 1);
            p = collectionContains ? path.collectionExpression(joins) : path.expression(joins);
            String lhs = ignoreCase ? "upper(" + p + ")" : p;
            return switch (type) {
                case IS_NULL -> p + " is null";
                case IS_NOT_NULL -> p + " is not null";
                case TRUE -> p + " = true";
                case FALSE -> p + " = false";
                case BETWEEN ->
                        lhs
                                + " between "
                                + param(values, args[0])
                                + " and "
                                + param(values, args[1]);
                case LESS_THAN, BEFORE -> lhs + " < " + param(values, args[0]);
                case LESS_THAN_EQUAL -> lhs + " <= " + param(values, args[0]);
                case GREATER_THAN, AFTER -> lhs + " > " + param(values, args[0]);
                case GREATER_THAN_EQUAL -> lhs + " >= " + param(values, args[0]);
                case IN -> lhs + " in " + param(values, upperAll(args[0]));
                case NOT_IN -> lhs + " not in " + param(values, upperAll(args[0]));
                case LIKE -> lhs + " like " + param(values, args[0]);
                case NOT_LIKE -> lhs + " not like " + param(values, args[0]);
                case STARTING_WITH ->
                        lhs + " like " + param(values, escape(args[0]) + "%") + " escape '\\'";
                case ENDING_WITH ->
                        lhs + " like " + param(values, "%" + escape(args[0])) + " escape '\\'";
                case CONTAINING, NOT_CONTAINING -> {
                    boolean not = type == Type.NOT_CONTAINING;
                    if (collectionContains) {
                        yield param(values, args[0])
                                + (not ? " not member of " : " member of ")
                                + p;
                    }
                    yield lhs
                            + (not ? " not like " : " like ")
                            + param(values, "%" + escape(args[0]) + "%")
                            + " escape '\\'";
                }
                case NEGATING_SIMPLE_PROPERTY ->
                        args[0] == null
                                ? p + " is not null"
                                : lhs + " <> " + param(values, args[0]);
                default -> args[0] == null ? p + " is null" : lhs + " = " + param(values, args[0]);
            };
        }

        private String param(List<Object> values, Object value) {
            values.add(value);
            String name = ":p" + (values.size() - 1);
            return ignoreCase && value instanceof String ? "upper(" + name + ")" : name;
        }

        private Object upperAll(Object value) {
            if (!ignoreCase || !(value instanceof Collection<?> c)) return value;
            List<Object> upper = new ArrayList<>();
            for (Object o : c) upper.add(o instanceof String s ? s.toUpperCase(Locale.ROOT) : o);
            return upper;
        }

        private static String escape(Object value) {
            String s = String.valueOf(value);
            return s.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
        }
    }
}
