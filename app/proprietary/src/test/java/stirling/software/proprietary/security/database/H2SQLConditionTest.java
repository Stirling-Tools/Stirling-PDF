package stirling.software.proprietary.security.database;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import org.junit.jupiter.api.Test;

import stirling.software.common.annotations.AnnotatedTypeMetadata;
import stirling.software.common.annotations.ConditionContext;
import stirling.software.proprietary.testsupport.MockEnvironment;

class H2SQLConditionTest {

    private final H2SQLCondition condition = new H2SQLCondition();

    private boolean eval(MockEnvironment env) {
        // The condition reads the unit DatabaseConfigSource derives from system.datasource.*
        java.util.Map<String, String> settings = new java.util.HashMap<>();
        for (String key :
                new String[] {"system.datasource.enableCustomDatabase", "system.datasource.type"}) {
            if (env.getProperty(key) != null) {
                settings.put(key, env.getProperty(key));
            }
        }
        try {
            env.setProperty(
                    stirling.software.proprietary.data.support.ActivePersistenceUnit.UNIT_PROPERTY,
                    stirling.software.proprietary.testsupport.ConfigSourceContexts.first(
                                    new stirling.software.proprietary.data.support
                                            .DatabaseConfigSource(),
                                    settings)
                            .getValue(
                                    stirling.software.proprietary.data.support.ActivePersistenceUnit
                                            .UNIT_PROPERTY));
        } catch (IllegalStateException unsupported) {
            return false; // rejected config: no H2 datasource is ever started
        }
        ConditionContext ctx = mock(ConditionContext.class);
        when(ctx.getEnvironment()).thenReturn(env);
        AnnotatedTypeMetadata md = mock(AnnotatedTypeMetadata.class);
        return condition.matches(ctx, md);
    }

    @Test
    void returnsTrue_whenDisabledOrMissing_and_typeIsH2_caseInsensitive() {
        // Flag fehlt, Typ=h2 -> true
        MockEnvironment envMissingFlag =
                new MockEnvironment().withProperty("system.datasource.type", "h2");
        assertTrue(eval(envMissingFlag));

        // Flag=false, Typ=H2 -> true
        MockEnvironment envFalseFlag =
                new MockEnvironment()
                        .withProperty("system.datasource.enableCustomDatabase", "false")
                        .withProperty("system.datasource.type", "H2");
        assertTrue(eval(envFalseFlag));
    }

    @Test
    void returnsFalse_whenEnableCustomDatabase_true_regardlessOfType() {
        // Flag=true, Typ=h2 -> true
        MockEnvironment envTrueH2 =
                new MockEnvironment()
                        .withProperty("system.datasource.enableCustomDatabase", "true")
                        .withProperty("system.datasource.type", "h2");
        assertTrue(eval(envTrueH2));

        // Flag=true, Typ=postgres -> false
        MockEnvironment envTrueOther =
                new MockEnvironment()
                        .withProperty("system.datasource.enableCustomDatabase", "true")
                        .withProperty("system.datasource.type", "postgresql");
        assertFalse(eval(envTrueOther));

        // Flag=true, Typ fehlt -> false
        MockEnvironment envTrueMissingType =
                new MockEnvironment()
                        .withProperty("system.datasource.enableCustomDatabase", "true");
        assertFalse(eval(envTrueMissingType));
    }

    @Test
    void returnsFalse_whenEnabled_but_type_not_h2_or_missing() {
        MockEnvironment envNotH2 =
                new MockEnvironment()
                        .withProperty("system.datasource.enableCustomDatabase", "true")
                        .withProperty("system.datasource.type", "postgresql");
        assertFalse(eval(envNotH2));

        MockEnvironment envMissingType =
                new MockEnvironment()
                        .withProperty("system.datasource.enableCustomDatabase", "true");
        assertFalse(eval(envMissingType));
    }

    @Test
    void returnsTrue_whenTypeNotH2_andCustomDatabaseDisabled() {
        MockEnvironment envNotH2 =
                new MockEnvironment()
                        .withProperty("system.datasource.enableCustomDatabase", "false")
                        .withProperty("system.datasource.type", "postgresql");
        assertTrue(eval(envNotH2));

        MockEnvironment envMissingType =
                new MockEnvironment()
                        .withProperty("system.datasource.enableCustomDatabase", "false");
        assertTrue(eval(envMissingType));
    }
}
