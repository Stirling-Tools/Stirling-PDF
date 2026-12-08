package stirling.software.proprietary.data;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import javax.sql.DataSource;

/**
 * Plain JDBC helper with Spring's {@code JdbcTemplate} call shapes. Connections come from the
 * (JTA-aware) pool, so statements join the caller's transaction. SQL errors become {@link
 * DataAccessException}s by SQLState.
 */
public class JdbcTemplate {

    private final DataSource dataSource;

    public JdbcTemplate(DataSource dataSource) {
        this.dataSource = dataSource;
    }

    public DataSource getDataSource() {
        return dataSource;
    }

    @FunctionalInterface
    private interface StatementWork<T> {
        T run(PreparedStatement ps) throws SQLException;
    }

    private <T> T withStatement(String sql, Object[] args, StatementWork<T> work) {
        try (Connection c = dataSource.getConnection();
                PreparedStatement ps = c.prepareStatement(sql)) {
            if (args != null) {
                for (int i = 0; i < args.length; i++) {
                    ps.setObject(i + 1, toJdbc(args[i]));
                }
            }
            return work.run(ps);
        } catch (SQLException e) {
            throw translate(sql, e);
        }
    }

    private static Object toJdbc(Object arg) {
        if (arg instanceof Enum<?> e) {
            return e.name();
        }
        if (arg instanceof java.time.Instant i) {
            return java.sql.Timestamp.from(i);
        }
        return arg;
    }

    public void execute(String sql) {
        try (Connection c = dataSource.getConnection();
                Statement st = c.createStatement()) {
            st.execute(sql);
        } catch (SQLException e) {
            throw translate(sql, e);
        }
    }

    public int update(String sql, Object... args) {
        return withStatement(sql, args, PreparedStatement::executeUpdate);
    }

    public int[] batchUpdate(String sql, List<Object[]> batchArgs) {
        try (Connection c = dataSource.getConnection();
                PreparedStatement ps = c.prepareStatement(sql)) {
            for (Object[] args : batchArgs) {
                for (int i = 0; i < args.length; i++) {
                    ps.setObject(i + 1, toJdbc(args[i]));
                }
                ps.addBatch();
            }
            return ps.executeBatch();
        } catch (SQLException e) {
            throw translate(sql, e);
        }
    }

    public <T> List<T> query(String sql, RowMapper<T> rowMapper, Object... args) {
        return withStatement(
                sql,
                args,
                ps -> {
                    try (ResultSet rs = ps.executeQuery()) {
                        List<T> rows = new ArrayList<>();
                        int n = 0;
                        while (rs.next()) {
                            rows.add(rowMapper.mapRow(rs, n++));
                        }
                        return rows;
                    }
                });
    }

    public <T> T query(String sql, ResultSetExtractor<T> extractor, Object... args) {
        return withStatement(
                sql,
                args,
                ps -> {
                    try (ResultSet rs = ps.executeQuery()) {
                        return extractor.extractData(rs);
                    }
                });
    }

    public void query(String sql, RowCallbackHandler handler, Object... args) {
        withStatement(
                sql,
                args,
                ps -> {
                    try (ResultSet rs = ps.executeQuery()) {
                        while (rs.next()) {
                            handler.processRow(rs);
                        }
                    }
                    return null;
                });
    }

    public <T> T queryForObject(String sql, RowMapper<T> rowMapper, Object... args) {
        return single(query(sql, rowMapper, args));
    }

    public <T> T queryForObject(String sql, Class<T> requiredType, Object... args) {
        return single(query(sql, (rs, i) -> column(rs, requiredType), args));
    }

    public <T> List<T> queryForList(String sql, Class<T> elementType, Object... args) {
        return query(sql, (rs, i) -> column(rs, elementType), args);
    }

    public Map<String, Object> queryForMap(String sql, Object... args) {
        return single(query(sql, JdbcTemplate::rowMap, args));
    }

    public List<Map<String, Object>> queryForList(String sql, Object... args) {
        return query(sql, JdbcTemplate::rowMap, args);
    }

    private static Map<String, Object> rowMap(ResultSet rs, int rowNum) throws SQLException {
        Map<String, Object> row = new java.util.LinkedHashMap<>();
        var md = rs.getMetaData();
        for (int i = 1; i <= md.getColumnCount(); i++) {
            row.put(md.getColumnLabel(i), rs.getObject(i));
        }
        return row;
    }

    private static <T> T column(ResultSet rs, Class<T> type) throws SQLException {
        if (type == String.class) {
            return type.cast(rs.getString(1));
        }
        Object value = rs.getObject(1);
        if (value == null) {
            return null;
        }
        if (type.isInstance(value)) {
            return type.cast(value);
        }
        if (value instanceof Number n) {
            if (type == Long.class) return type.cast(n.longValue());
            if (type == Integer.class) return type.cast(n.intValue());
            if (type == Double.class) return type.cast(n.doubleValue());
            if (type == java.math.BigDecimal.class)
                return type.cast(new java.math.BigDecimal(n.toString()));
        }
        if (type == Boolean.class && value instanceof Number n) {
            return type.cast(n.intValue() != 0);
        }
        return rs.getObject(1, type);
    }

    private static <T> T single(List<T> rows) {
        if (rows.isEmpty()) {
            throw new EmptyResultDataAccessException(1);
        }
        if (rows.size() > 1) {
            throw new IncorrectResultSizeDataAccessException(
                    "Incorrect result size: expected 1, actual " + rows.size());
        }
        return rows.get(0);
    }

    static DataAccessException translate(String sql, SQLException e) {
        String state = e.getSQLState();
        String message = "SQL [" + sql + "]; " + e.getMessage();
        if (state != null && state.startsWith("23")) {
            return new DataIntegrityViolationException(message, e);
        }
        if (state != null && state.startsWith("42")) {
            return new InvalidDataAccessResourceUsageException(message, e);
        }
        return new UncategorizedDataAccessException(message, e);
    }
}
