package stirling.software.saas.test;

import java.io.PrintWriter;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.logging.Logger;

import javax.sql.DataSource;

import stirling.software.proprietary.data.PlatformTransactionManager;
import stirling.software.proprietary.data.TransactionDefinition;
import stirling.software.proprietary.data.TransactionException;
import stirling.software.proprietary.data.TransactionStatus;

/**
 * DriverManager-backed DataSource whose {@link #transactionManager()} binds one connection per
 * thread, so JdbcTemplate calls inside a TransactionTemplate share it (Spring's
 * DataSourceTransactionManager).
 */
public final class TxDataSource implements DataSource {

    private final String url;
    private final String user;
    private final String password;
    private final ThreadLocal<Connection> bound = new ThreadLocal<>();

    public TxDataSource(String url, String user, String password) {
        this.url = url;
        this.user = user;
        this.password = password;
    }

    @Override
    public Connection getConnection() throws SQLException {
        Connection c = bound.get();
        if (c == null) {
            return DriverManager.getConnection(url, user, password);
        }
        // Statements close their connection; the bound one must survive until commit
        return (Connection)
                Proxy.newProxyInstance(
                        Connection.class.getClassLoader(),
                        new Class<?>[] {Connection.class},
                        (proxy, method, args) -> {
                            if (method.getName().equals("close")) return null;
                            try {
                                return method.invoke(c, args);
                            } catch (InvocationTargetException e) {
                                throw e.getCause();
                            }
                        });
    }

    @Override
    public Connection getConnection(String username, String password) throws SQLException {
        return getConnection();
    }

    public PlatformTransactionManager transactionManager() {
        return new PlatformTransactionManager() {
            @Override
            public TransactionStatus getTransaction(TransactionDefinition definition) {
                if (bound.get() != null) return new Status(false);
                try {
                    Connection c = DriverManager.getConnection(url, user, password);
                    c.setAutoCommit(false);
                    bound.set(c);
                    return new Status(true);
                } catch (SQLException e) {
                    throw new TransactionException("Could not begin", e);
                }
            }

            @Override
            public void commit(TransactionStatus status) {
                finish((Status) status, !status.isRollbackOnly());
            }

            @Override
            public void rollback(TransactionStatus status) {
                finish((Status) status, false);
            }

            private void finish(Status status, boolean commit) {
                status.completed = true;
                if (!status.newTransaction) return;
                Connection c = bound.get();
                bound.remove();
                try (c) {
                    if (commit) c.commit();
                    else c.rollback();
                } catch (SQLException e) {
                    throw new TransactionException("Could not complete transaction", e);
                }
            }
        };
    }

    private static final class Status implements TransactionStatus {
        final boolean newTransaction;
        boolean rollbackOnly;
        boolean completed;

        Status(boolean newTransaction) {
            this.newTransaction = newTransaction;
        }

        @Override
        public boolean isNewTransaction() {
            return newTransaction;
        }

        @Override
        public boolean hasTransaction() {
            return true;
        }

        @Override
        public void setRollbackOnly() {
            rollbackOnly = true;
        }

        @Override
        public boolean isRollbackOnly() {
            return rollbackOnly;
        }

        @Override
        public boolean isCompleted() {
            return completed;
        }
    }

    @Override
    public PrintWriter getLogWriter() {
        return null;
    }

    @Override
    public void setLogWriter(PrintWriter out) {}

    @Override
    public void setLoginTimeout(int seconds) {}

    @Override
    public int getLoginTimeout() {
        return 0;
    }

    @Override
    public Logger getParentLogger() {
        return Logger.getGlobal();
    }

    @Override
    public <T> T unwrap(Class<T> iface) throws SQLException {
        throw new SQLException("Not a wrapper");
    }

    @Override
    public boolean isWrapperFor(Class<?> iface) {
        return false;
    }
}
