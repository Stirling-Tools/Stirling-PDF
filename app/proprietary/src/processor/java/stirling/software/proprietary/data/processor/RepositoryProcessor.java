package stirling.software.proprietary.data.processor;

import java.io.IOException;
import java.io.Writer;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import javax.annotation.processing.AbstractProcessor;
import javax.annotation.processing.RoundEnvironment;
import javax.annotation.processing.SupportedAnnotationTypes;
import javax.lang.model.SourceVersion;
import javax.lang.model.element.Element;
import javax.lang.model.element.ElementKind;
import javax.lang.model.element.ExecutableElement;
import javax.lang.model.element.Modifier;
import javax.lang.model.element.PackageElement;
import javax.lang.model.element.TypeElement;
import javax.lang.model.element.VariableElement;
import javax.lang.model.type.ArrayType;
import javax.lang.model.type.DeclaredType;
import javax.lang.model.type.TypeKind;
import javax.lang.model.type.TypeMirror;
import javax.lang.model.util.ElementFilter;
import javax.tools.Diagnostic;

/**
 * Generates a CDI bean for every interface extending {@code JpaRepository}, replacing Spring Data's
 * runtime proxies. CRUD comes from {@code RepositoryBase}; other abstract methods run as derived
 * queries or {@code @Query}; methods of a {@code XxxCustom} fragment delegate to {@code
 * XxxCustomImpl}.
 */
@SupportedAnnotationTypes("*")
public class RepositoryProcessor extends AbstractProcessor {

    private static final String JPA_REPOSITORY = "stirling.software.proprietary.data.JpaRepository";
    private static final String BASE = "stirling.software.proprietary.data.support.RepositoryBase";
    private static final Set<String> QUERY_ANNOTATIONS =
            Set.of(
                    "stirling.software.proprietary.data.Query",
                    "stirling.software.proprietary.data.Lock",
                    "stirling.software.proprietary.data.EntityGraph");

    @Override
    public SourceVersion getSupportedSourceVersion() {
        return SourceVersion.latestSupported();
    }

    @Override
    public boolean process(Set<? extends TypeElement> annotations, RoundEnvironment round) {
        for (TypeElement type : ElementFilter.typesIn(allTypes(round.getRootElements()))) {
            if (type.getKind() != ElementKind.INTERFACE
                    || type.getQualifiedName().contentEquals(JPA_REPOSITORY)) {
                continue;
            }
            DeclaredType repo = findJpaRepository(type.asType());
            if (repo == null || !type.getTypeParameters().isEmpty()) {
                continue;
            }
            try {
                generate(type, repo);
            } catch (IOException | RuntimeException e) {
                processingEnv
                        .getMessager()
                        .printMessage(
                                Diagnostic.Kind.ERROR, "Repository generation failed: " + e, type);
            }
        }
        return false;
    }

    private static List<Element> allTypes(Set<? extends Element> roots) {
        List<Element> out = new ArrayList<>();
        for (Element e : roots) {
            out.add(e);
            for (Element inner : e.getEnclosedElements()) {
                if (inner.getKind().isInterface() || inner.getKind().isClass()) {
                    out.addAll(allTypes(Set.of(inner)));
                }
            }
        }
        return out;
    }

    private DeclaredType findJpaRepository(TypeMirror type) {
        for (TypeMirror sup : processingEnv.getTypeUtils().directSupertypes(type)) {
            if (sup instanceof DeclaredType d) {
                TypeElement e = (TypeElement) d.asElement();
                if (e.getQualifiedName().contentEquals(JPA_REPOSITORY)) {
                    return d;
                }
                DeclaredType deeper = findJpaRepository(sup);
                if (deeper != null) {
                    return deeper;
                }
            }
        }
        return null;
    }

    private boolean extendsJpaRepository(TypeElement e) {
        return e.getQualifiedName().contentEquals(JPA_REPOSITORY)
                || findJpaRepository(e.asType()) != null;
    }

    private void generate(TypeElement iface, DeclaredType repo) throws IOException {
        var elements = processingEnv.getElementUtils();
        var types = processingEnv.getTypeUtils();
        PackageElement pkg = elements.getPackageOf(iface);
        String pkgName = pkg.getQualifiedName().toString();
        String ifaceName = iface.getQualifiedName().toString();
        String simple =
                ifaceName.substring(pkgName.isEmpty() ? 0 : pkgName.length() + 1).replace('.', '_');
        String implName = simple + "_DataImpl";
        String entity = repo.getTypeArguments().get(0).toString();
        String id = repo.getTypeArguments().get(1).toString();

        Map<String, String> fragments = new LinkedHashMap<>();
        List<String> methods = new ArrayList<>();
        List<String> handles = new ArrayList<>();
        for (ExecutableElement m : ElementFilter.methodsIn(elements.getAllMembers(iface))) {
            TypeElement owner = (TypeElement) m.getEnclosingElement();
            if (!m.getModifiers().contains(Modifier.ABSTRACT)
                    || m.getModifiers().contains(Modifier.STATIC)
                    || owner.getQualifiedName().contentEquals("java.lang.Object")
                    || owner.getQualifiedName().contentEquals(JPA_REPOSITORY)) {
                continue;
            }
            boolean crudOverride = overridesCrud(m, iface);
            boolean annotated =
                    m.getAnnotationMirrors().stream()
                            .anyMatch(
                                    a ->
                                            QUERY_ANNOTATIONS.contains(
                                                    a.getAnnotationType().toString()));
            if (crudOverride && !annotated) {
                continue;
            }
            if (!extendsJpaRepository(owner)) {
                String field =
                        fragments.computeIfAbsent(
                                owner.getQualifiedName().toString(),
                                k -> "fragment" + fragments.size());
                String fragmentCall = field + "." + m.getSimpleName() + "(" + argNames(m) + ")";
                String fragmentBody;
                if (!m.getThrownTypes().isEmpty()) {
                    fragmentBody = (isVoid(m) ? "" : "return ") + fragmentCall + ";";
                } else if (isVoid(m)) {
                    fragmentBody = "fragmentRun(() -> " + fragmentCall + ");";
                } else {
                    fragmentBody = "return fragment(() -> " + fragmentCall + ");";
                }
                methods.add(signature(m) + " {\n        " + fragmentBody + "\n    }\n");
                continue;
            }
            String handle = "M" + handles.size();
            StringBuilder lookup =
                    new StringBuilder(
                            "method(" + ifaceName + ".class, \"" + m.getSimpleName() + "\"");
            for (VariableElement p : m.getParameters()) {
                lookup.append(", ").append(types.erasure(p.asType())).append(".class");
            }
            lookup.append(")");
            handles.add(
                    "    private static final java.lang.reflect.Method "
                            + handle
                            + " = "
                            + lookup
                            + ";\n");
            String call =
                    "invoke("
                            + handle
                            + (m.getParameters().isEmpty() ? "" : ", " + argNames(m))
                            + ")";
            String body;
            if (isVoid(m)) {
                body = call + ";";
            } else {
                body = "return (" + boxedOrSelf(m.getReturnType()) + ") " + call + ";";
            }
            methods.add(
                    "    @SuppressWarnings(\"unchecked\")\n"
                            + signature(m)
                            + " {\n        "
                            + body
                            + "\n    }\n");
        }

        StringBuilder src = new StringBuilder();
        if (!pkgName.isEmpty()) {
            src.append("package ").append(pkgName).append(";\n\n");
        }
        src.append("@javax.annotation.processing.Generated(\"")
                .append(getClass().getName())
                .append("\")\n");
        src.append("@jakarta.enterprise.context.ApplicationScoped\n");
        src.append("public class ")
                .append(implName)
                .append(" extends ")
                .append(BASE)
                .append("<")
                .append(entity)
                .append(", ")
                .append(id)
                .append("> implements ")
                .append(ifaceName)
                .append(" {\n\n");
        handles.forEach(src::append);
        src.append("\n");
        for (Map.Entry<String, String> f : fragments.entrySet()) {
            src.append("    @jakarta.inject.Inject ")
                    .append(fragmentImpl(f.getKey(), iface))
                    .append(" ")
                    .append(f.getValue())
                    .append(";\n");
        }
        src.append("\n    public ")
                .append(implName)
                .append("() {\n        super(")
                .append(types.erasure(repo.getTypeArguments().get(0)))
                .append(".class);\n    }\n\n");
        methods.forEach(m -> src.append(m).append("\n"));
        src.append("}\n");

        try (Writer w =
                processingEnv
                        .getFiler()
                        .createSourceFile(
                                (pkgName.isEmpty() ? "" : pkgName + ".") + implName, iface)
                        .openWriter()) {
            w.write(src.toString());
        }
    }

    /**
     * Spring's lookup: {@code <Fragment>Impl} next to the fragment, else {@code <Repository>Impl}.
     */
    private String fragmentImpl(String fragment, TypeElement repo) {
        var elements = processingEnv.getElementUtils();
        TypeElement impl = elements.getTypeElement(fragment + "Impl");
        if (impl != null) {
            return impl.getQualifiedName().toString();
        }
        impl = elements.getTypeElement(repo.getQualifiedName() + "Impl");
        if (impl != null) {
            return impl.getQualifiedName().toString();
        }
        throw new IllegalStateException(
                "No implementation class for repository fragment " + fragment);
    }

    private boolean overridesCrud(ExecutableElement m, TypeElement iface) {
        TypeElement crud = processingEnv.getElementUtils().getTypeElement(JPA_REPOSITORY);
        for (ExecutableElement c : ElementFilter.methodsIn(crud.getEnclosedElements())) {
            if (c.getSimpleName().equals(m.getSimpleName())
                    && c.getParameters().size() == m.getParameters().size()
                    && processingEnv.getElementUtils().overrides(m, c, iface)) {
                return true;
            }
        }
        return false;
    }

    private static boolean isVoid(ExecutableElement m) {
        return m.getReturnType().getKind() == TypeKind.VOID;
    }

    private String boxedOrSelf(TypeMirror t) {
        if (t.getKind().isPrimitive()) {
            return t.toString();
        }
        return t.toString();
    }

    private static String argNames(ExecutableElement m) {
        List<String> names = new ArrayList<>();
        for (int i = 0; i < m.getParameters().size(); i++) {
            names.add("a" + i);
        }
        return String.join(", ", names);
    }

    private String signature(ExecutableElement m) {
        StringBuilder sb = new StringBuilder("    @Override\n    public ");
        if (!m.getTypeParameters().isEmpty()) {
            List<String> tps = new ArrayList<>();
            m.getTypeParameters()
                    .forEach(
                            tp -> {
                                String bounds =
                                        tp.getBounds().stream()
                                                .map(Object::toString)
                                                .filter(b -> !b.equals("java.lang.Object"))
                                                .reduce((a, b) -> a + " & " + b)
                                                .orElse("");
                                tps.add(
                                        tp.getSimpleName()
                                                + (bounds.isEmpty() ? "" : " extends " + bounds));
                            });
            sb.append("<").append(String.join(", ", tps)).append("> ");
        }
        sb.append(m.getReturnType()).append(" ").append(m.getSimpleName()).append("(");
        List<? extends VariableElement> ps = m.getParameters();
        for (int i = 0; i < ps.size(); i++) {
            if (i > 0) sb.append(", ");
            TypeMirror t = ps.get(i).asType();
            if (m.isVarArgs() && i == ps.size() - 1 && t instanceof ArrayType at) {
                sb.append(at.getComponentType()).append("...");
            } else {
                sb.append(t);
            }
            sb.append(" a").append(i);
        }
        sb.append(")");
        if (!m.getThrownTypes().isEmpty()) {
            sb.append(" throws ");
            List<String> thrown = new ArrayList<>();
            m.getThrownTypes().forEach(t -> thrown.add(t.toString()));
            sb.append(String.join(", ", thrown));
        }
        return sb.toString();
    }
}
