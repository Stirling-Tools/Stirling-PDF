# Quarkus migration - part 2 backlog

Living list kept during the Spring Boot 4.1.2 -> Quarkus 4.0.1 port. Part 1 is a full,
behaviour-preserving port; everything here is deliberately out of scope for it: code smells,
optimisations, and follow-ups that make more sense once the app runs on Quarkus.

## Configuration

- **`ApplicationProperties` is a 1,000+ line mutable POJO bound with Spring relaxed rules.** Part 1
  keeps it via a small reflective `RelaxedConfigBinder`. Part 2: move to `@ConfigMapping`
  interfaces per section (type-safe, validated at boot, no reflection) once nothing mutates it
  at runtime (admin settings UI currently writes back into it).
- **Settings are mutated at runtime and persisted to YAML by hand** (`GeneralUtils.saveKeyToSettings`
  style). A proper settings service with change events would remove scattered "restart required" logic.
- **`AppConfig` mixes unrelated concerns** (licence flags, analytics, runtime paths, browser opening).
  Split into focused producers.
- **`stirling.context-path` is runtime but Quarkus `quarkus.http.root-path` is build time.** Part 1
  emulates it with a reroute filter. Part 2: decide whether a build-time root path (with an env-specific
  image) is acceptable, which would drop the filter.

## Persistence

- **No schema migrations.** Spring used `ddl-auto=update`; part 1 keeps Hibernate
  `schema-management.strategy=update` for parity. Part 2: Flyway baseline + versioned migrations
  (the SaaS flavor already has partial Flyway work).
- **H2 pinned to 2.3.232** because 2.4+ changed the file format. Needs an export/import upgrade
  path before the pin can go.
- **One datasource + persistence unit per DB kind** (h2, postgresql) because Quarkus fixes `db-kind`
  at build time; the inactive unit still costs boot time. Part 2: per-DB images or a single unit.
- **Hibernate 8 adds two kinds of schema objects on databases created by main** (additive only):
  the `mcp_oauth_*` tables (Spring created them only with MCP on) and a second unique constraint on
  `users.username` (Hibernate 8 names the natural-id key differently). Harmless; a Flyway baseline
  should drop the duplicate constraint.
- **Repositories re-implement a Spring-Data-like API by hand.** Part 2: trim unused finder methods
  and move complex queries to named queries.

## Web / API

- **OpenAPI parity is filter-driven.** `SpringDocCompatFilter` drops `@HiddenApi` and runtime-inactive
  resources, sets method-name operationIds (named docs ignore `operation-id-strategy`) and strips
  SmallRye's auto 401/403 and summaries. Remaining drift: `*/*` vs explicit response media types,
  `_n` operationId suffix order, `@RequestParam` fields shown as form instead of query, and lazily
  bound indexed fields (`redactions`, `wetSignatures`, ...) missing from request schemas.
- **Swagger UI group names lost their spaces** ("File Processing" -> "Processing") because the Quarkus
  Gradle plugin passes config to a worker JVM and breaks on keys with spaces on Windows.
- **Idle timeout is 20 minutes (was Jetty's 5).** Vert.x closes a connection with an in-flight
  request at the idle timeout, so it now follows `SYSTEM_CONNECTIONTIMEOUTMILLISECONDS`. Idle
  keep-alive sockets therefore live longer; long jobs should move to the async job API.
- **`FormOrQueryParams` name binding** emulates Spring's `@RequestParam` (query or form). It forces a
  form read on every bound resource; part 2 should pick one transport per endpoint and document it.

- **Health JSON shape differs**: SmallRye returns `{"status","checks":[...]}` (with the DB check's
  name) where Spring returned `{"groups","status"}`; readiness now includes the DB check. Probes use
  only the status code. Only `health` and `prometheus` honour `management.endpoints.web.exposure.include`.

- **Docker ships the fast-jar** (`/app/quarkus-run.jar`); the Leyden AOT cache only covers classes on
  the JDK's built-in loaders, so Quarkus' RunnerClassLoader limits its benefit. Worth measuring.

- **Missing required params return a validation 400**, not Spring's `MissingServletRequestParameter`
  ProblemDetail (`parameterName`/`actionRequired`). Required primitives were boxed with `@NotNull`.

- **JAX-RS differs from Spring MVC in ways the compiler cannot catch**: a class `@Path` that is a
  strict prefix of another class's path loses those requests (405); absent `List` form fields bind
  as empty, not null; non-file multipart parts pick a reader from their own content type. Part 1
  fixed the known cases; part 2 should add a startup check for prefix-shadowed resources.

- **Uploads read fully into memory in many tools** (`getBytes()` on multi-GB files). Quarkus already
  spools uploads to disk; services should work on `Path`/streams.
- **Request DTOs carry `FileUpload` fields plus a `MultipartFile` adapter getter** because Quarkus REST
  cannot bind custom `FileUpload` subtypes. Part 2: drop the adapter and use `FileUpload` directly.
- **`InternalApiClient` calls the app's own HTTP endpoints** (pipelines, policies). Calling the
  services in-process would remove serialisation, auth plumbing and a network hop.
- **Static SPA served by a catch-all JAX-RS resource.** Part 2: serve from `META-INF/resources`
  with Quarkus static handling + a 404 -> index.html route, which supports range/caching natively.

- **`ResponseEntity`/`HttpHeaders`/`MediaType` are project shims** that a response filter unwraps.
  Part 2: move controllers to `RestResponse<T>` / `Response` and delete the shims.
- **Endpoint discovery reflects over CDI bean classes at startup** (`EndpointRegistry`) to replace
  Spring's handler mapping. Part 2: collect it at build time from Jandex via a small extension.
- **`x-stirling-io` is attached by matching OpenAPI path strings to resource methods.** A stable
  `operationId` strategy would make the join exact.
- **Optional beans (`@Autowired(required=false)`) became `Instance<T>` resolved once at construction.**
  Part 2: use `Instance<T>` at call sites, or split the optional features into clear SPIs.
- **Spring MVC `HandlerInterceptor`s run through a JAX-RS filter bridge** plus one master servlet
  filter that orders all `Filter` beans. Part 2: rewrite the interceptors as plain
  `ContainerRequestFilter`s and drop the bridge.
- **Spring-style runtime conditions** (`@ConditionalOnProperty`, `@Conditional`, `@ConditionalOnClass`)
  are interceptor bindings: an inactive bean still gets constructed, but its init callbacks,
  scheduled and observer methods are skipped and its REST methods 404. Part 2: move to build-time
  `@IfBuildProperty` where the switch never changes at runtime, or `@LookupIfProperty` + `Instance`.
- **CDI producers cannot be switched off by config**, so runtime choices (local vs S3 file store,
  in-process vs Valkey backplane) are made inside one `@Alternative` producer. Part 2: a small
  selector per SPI.
- **`@Async` is a project interceptor** on virtual threads. Part 2: `ManagedExecutor` or
  SmallRye Fault Tolerance `@Asynchronous` with context propagation.
- **`JobQueue` lifecycle** used `SmartLifecycle` phases; now Startup/Shutdown observer priorities.
  Worth an explicit shutdown-ordering test.
- **Spring Security is re-implemented as project shims** (`common.security.web`): firewall, CORS,
  header writer, form login, remember-me, bearer tokens, filter-chain proxy. They mirror Spring
  7.1.2 behaviour but are ours to maintain. Part 2: decide per piece whether Quarkus Security
  (`HttpAuthenticationMechanism`, `quarkus.http.auth.permission`) can replace it.
- **Method-security denials now answer 401/403.** Main's `GlobalExceptionHandler` caught
  `RuntimeException` first, so `@PreAuthorize` failures there likely surfaced as 500.
- **Security headers are written before the response is produced** rather than on commit, so a
  controller that sets its own cache headers drops the no-cache trio up front. Same visible result,
  simpler code; revisit if a streaming endpoint needs to change headers late.
- **`/q/*` and the OpenAPI document are Vert.x routes** and bypass the servlet security chain, so
  they get no security headers or CORS. Health is public as before; metrics is gated separately.
- **Quarkus REST in servlet mode NPEs on paths no resource class matches** (4.0.1). A small router
  sends those, and existing static files, to Undertow's `DefaultServlet`. Worth an upstream issue.
- **`@DefaultBean` is deprecated for removal** in Quarkus 4; the in-process cluster defaults use it.
- **Main produced an unused `SessionRegistryImpl` bean**; it was dropped.
- **Valkey health check reads one node's `maxmemory-policy` in cluster mode**; Spring's prefixed
  keys meant the eviction warning never fired there before.
- **`@ExceptionHandler` methods are wrapped, not rewritten.** Each keeps its body and gains a
  generated `@ServerExceptionMapper` sibling that calls it through `ExceptionResponses.toResponse`.
  Part 2: fold them into one mapper each. Handlers that wrote the servlet response themselves
  (void) carry a TODO; `@ControllerAdvice` classes are now plain `@ApplicationScoped` beans.
- **Main's `SecurityExceptionHandler` answered `AccessDeniedException` with 403** at highest
  precedence, so the 500 suspicion above may not hold. Its generated mapper keeps that priority.
- **MCP schemas lost Spring's `required` flag.** The codemod drops `required` from
  `@RequestParam`/`@RequestPart`, so a missing field now arrives as null instead of a 400, and the
  MCP tool schema only marks a field required when it has `@NotNull`/`@NotBlank`/`@NotEmpty`.
- **`Beans.empty()` stands in for an empty CDI `Instance`**, and `Beans.orderedStream` replaces
  Spring's `ObjectProvider.orderedStream()` (inactive beans filtered, `@Order` sorted).

## Security (SAML / OAuth2)

- The SAML SP (`security/saml2/sp`) and OAuth2 client (`security/oauth2/client`) are our own
  ports of Spring Security 7.1 behaviour (Apache-2.0). Keep them in step with upstream fixes, or
  swap to a maintained library if one appears for Quarkus servlet apps.
- SAML AuthnRequest HTTP-Redirect binding is not implemented; our registration pins HTTP-POST.
- No SAML decryption support (same as main, which configured no decryption keys).
- Consider a signature algorithm allow-list (reject SHA-1 signatures from the IdP).
- Context-path stripping is hand-rolled in three SAML classes; reuse
  `RequestMatcher.pathWithinApplication`.
- `commons-codec` is pinned to 1.22.1: 1.23.0 (Quarkus BOM) strict Base64 rejects OpenSAML's
  chunked KeyInfo certificates, breaking every SAML signature check. Drop the pin once Shibboleth
  supports it.
- Missing required request params now get a Hibernate Validator 400 body, not Spring's
  `MissingServletRequestParameterException` shape.

## Dead code removed in part 1

- `ErrorUtils` (Spring MVC `Model`/`ModelAndView` helpers, unused since the React UI).
- `YamlPropertySourceFactory` (unused; settings load through a SmallRye config source).
- `AuditDashboardWebController` (`GET /audit` returned a Thymeleaf view name with no template or
  view resolver, so it could never render).

## Dependencies

- `io.quarkus.arc.DefaultBean` and `BcryptUtil.bcryptHash` are deprecated for removal in Quarkus 4.
  Move to their replacements before Quarkus 5.

- `com.coveo:saml-client` - check whether anything still uses it once SAML is on OpenSAML 5.
- Jackson 2 BOM still imported alongside Jackson 3 for transitive users; audit and drop.

## Docker / AOT

- AOT training in `scripts/init-without-ocr.sh` boots, waits for the ready log line, then SIGTERMs;
  `quarkus.appcds.generate` does not exit with a `@QuarkusMain` that calls `Quarkus.run`. Training
  against the fast-jar layout (`/app/quarkus-run.jar`) is untested, and the cache speed-up is unmeasured.
- Background AOT training still runs as root, not the runtime user.
- Dockerfile image label keywords still say "Spring Boot".

## Binding gaps vs Spring

- Query-string and indexed (`redactions[0].x`) form binding are not general; only handled where a
  controller reads `FormFields`. A generic binder would remove the per-controller code.
- Lenient Spring conversions (blank to null, comma lists) differ per param type; audit with the
  differential harness rather than per endpoint.
- Trailing-slash URLs no longer match (Spring 6 also dropped this, but check clients).
- `spring.jpa.hibernate.ddl-auto=create-drop` is translated to Quarkus `drop-and-create`; drop the
  legacy key spelling once deployments move to `quarkus.hibernate-orm.*`.
- Bad enum query values (e.g. `status=BANANA` on `/api/v1/file-run-events`) now answer 400; Spring
  answered 500. Kept as the stricter behaviour.
- `TransactionSynchronizationManager` registers regular (not interposed) JTA syncs so Agroal frees
  the tx connection before `afterCommit` work; revisit if a sync needs to run after Hibernate's flush.

- One `UT000002: The response has already been started` ERROR on `/api/v1/notifications` right after
  a re-login (live Playwright): Undertow saw a committed exchange when RESTEasy began. The filters in
  that trace all return after writing, so the cause is unknown; trace it if it recurs.

- Error-path differences found by the live probes (ours vs Spring): trailing-slash URLs answer 200
  (Spring 404); blank int/float fields are ignored (Spring 400); padded ints like " 4 " fail (Spring
  trims); bad booleans (`deleteAll=zzz`, query `inline=zzz`) are ignored (Spring 400); a file part
  with no filename is accepted (Spring 400); a file sent as a text field gives 500 (Spring 400); an
  empty JSON body gives a bodyless 400; an empty `Content-Type:` header gives 400 (Spring 415). A
  generic lenient binder shared by all controllers would close these together.

## Performance

- **Multipart parsing costs about 4 ms per MB** (4.7 MB upload: ~37 ms vs Spring's ~13 ms to a 400).
  JFR puts half the samples in RESTEasy Reactive's byte-at-a-time `MultipartParser$ParseState.entity`.
  Raise upstream or contribute a faster boundary search; big uploads pay it linearly.
- **Two nodes booting together on an empty Postgres race the DDL** (duplicate constraint/insert
  warnings, both recover). Same `update` strategy as Spring; Flyway would remove it.

## Licensing

- **`org.jboss:jboss-transaction-spi` is forced to 9.0.0.Final** (root `build.gradle`). The Quarkus 4.0.1
  BOM pins 8.0.0.Final, which is LGPL-2.1 (its POM inherits "Public Domain" from jboss-parent). 9.0.0 is
  the same public API relicensed to Apache-2.0 (JBTM-3764). Drop the force once the Quarkus BOM moves to 9.x.

## Tooling

- JaCoCo needs the Quarkus JaCoCo extension (or agent config) for `@QuarkusTest` coverage; plain
  unit-test coverage still works.
- The management interface logs an OpenAPI warning at boot; silence or serve it on the main port.

## Process

- Codemod misses `x.getIfAvailable()` when `x` is a field it did not track
  (`StirlingSecurityTool` was fixed by hand); grep for leftovers after each rerun.

- PR size limit workflow (`.github/scripts/pr-size.ts`) will flag a migration this size; agree an
  exemption label.
