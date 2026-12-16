#!/usr/bin/env python3
"""Strip dead bytes from dependency jars in the jar-extract stage.

Drops signature files (paired with their manifest digest sections), embedded pom.xml files,
license texts (except jpdfium-natives jars, whose licenses/ tree the in-app license page
enumerates), INDEX.LIST, IDE-only Spring configuration metadata, GraalVM native-image
metadata, Maven/JAXB/JSP build descriptors, and OSGi/bnd plus build-only manifest attributes.
Also drops the unused ES/non-bundle builds from the swagger-ui webjar and the never-parsed
KernData sections from PDFBox AFM metrics. pom.properties is KEPT: it is read at runtime
(Jackson version reporting, webjars locator).

With --drop-versions, multi-release META-INF/versions/ entries are dropped too, except in
spring-core: its base VirtualThreadDelegate is a <21 stub that throws at construction, so
dropping versions/21 makes boot fail. Every other jar's base classes are complete fallbacks
(verified per jar by boot smoke). Without the flag, versions/ entries are KEPT and
the classloader honours them as designed. Jars with nothing to drop are left byte-identical so
layer digests stay stable across variants.

Usage: slim-jar-surgery.py <lib-dir> [--drop-versions]
"""

import re
import struct
import sys
import zipfile
from pathlib import Path

SIG_RE = re.compile(r"^META-INF/[^/]+\.(SF|RSA|DSA|EC|SIG)$", re.I)
POM_XML_RE = re.compile(r"^META-INF/maven/.*\/pom\.xml$", re.I)
LIC_BASE_RE = re.compile(
    r"^(LICENSE|LICENCE|NOTICE|DEPENDENCIES|COPYRIGHT|THIRD[-_]?PARTY[-_]?NOTICES?|AUTHORS|CONTRIBUTORS|COPYING|UNLICENSE)(\..*)?$",
    re.I,
)
SWAGGER_DROP_RE = re.compile(
    r"^META-INF/resources/webjars/swagger-ui/[^/]+/(swagger-ui-es-bundle(\.js)?(\.LICENSE\.txt)?|swagger-ui-es-bundle-core(\.js)?(\.LICENSE\.txt)?|swagger-ui\.js|[^/]+\.LICENSE\.txt)$"
)
# poi-ooxml-lite class-only subtree strips (keep every .xsb + index.xsb):
# vml-ms (no topdf refs; POI comment/signature APIs never invoked),
# etsi-sig/w3-xmldsig/xpackage (B1=0 class-level, dsig wrappers never invoked).
POI_LITE_DROP_PREFIXES = (
    "com/microsoft/schemas/vml/",
    "org/etsi/uri/x01903/",
    "org/w3/x2000/x09/",
    "org/openxmlformats/schemas/xpackage/",
    "org/apache/poi/schemas/vmldrawing/",
)
AFM_RE = re.compile(r"^org/apache/pdfbox/resources/afm/[^/]+\.afm$")
EPOCH = (1980, 2, 1, 0, 0, 0)
# Rewriting onnxruntime's jar loses more from re-deflate variance (~0.26 MB measured) than its
# 687-byte pom.xml is worth; the slim-onnxruntime.sh stage already rewrote it once.
SKIP_JARS = ("onnxruntime",)


def is_license(name: str) -> bool:
    if name.endswith(".class"):
        return False
    parts = name.split("/")
    if LIC_BASE_RE.match(parts[-1]):
        return True
    if any(p.upper() == "LICENSES" or p.upper().startswith("LICENSE-") for p in parts[:-1]):
        return True
    return parts[0].lower() == "licenses"


OSGI_MAIN_ATTRS = {
    "export-package",
    "import-package",
    "require-bundle",
    "fragment-host",
    "bundle-classpath",
    "private-package",
    "require-capability",
    "provide-capability",
    "dynamicimport-package",
}
# Remaining OSGi/bnd and build-tooling manifest attributes. The classpath launcher and Boot's
# nested-jar loader never read them; Implementation-*/Specification-* stay because libraries
# and actuator info report package versions from them.
OSGI_MAIN_PREFIXES = ("bundle-", "bnd-")
BUILD_MAIN_ATTRS = {
    "include-resource",
    "created-by",
    "built-by",
    "build-jdk",
    "build-jdk-spec",
    "build-java-version",
    "build-number",
    "build-id",
    "build-time",
    "build-date",
    "build-version",
    "build-tag",
    "tool",
    "archiver-version",
    "java-version",
    "java-vendor",
    "os-name",
    "os-arch",
    "os-version",
    "x-compile-source-jdk",
    "x-compile-target-jdk",
    "x-hubspot-target-jdk",
    "spdx-license-identifier",
    "originally-created-by",
    "extension-name",
    "module-email",
    "module-owner",
    "module-requires",
    "full-change",
    "change",
    "git-sha",
    "git-url",
    "git-descriptor",
    "git-commit-id",
    "git-commit-id-describe",
    "git-branch",
    "git-revision",
    "git-remote-origin-url",
    "x-basepom-git-commit-id",
    "x-basepom-build-id",
    "x-basepom-name",
    "gradle-version",
    "ant-version",
    "project-groupid",
    "project-name",
    "project-artifactid",
    "project-version",
    "scm-connection",
    "scm-url",
    "scm-revision",
    "comment",
    "version-for-revapi-comparision",
    "application-library-allowable-codebase",
    "caller-allowable-codebase",
    "trusted-library",
    "codebase",
    "permissions",
    "mode",
    "major-version",
    "dependencies",
}


def rewrite_manifest(data: bytes) -> bytes:
    """Unwrap logical lines, drop per-entry digest attributes (and sections that
    become name-only), and drop OSGi/build-only main-section attributes. Classpath
    launch never reads these; Implementation-*/Specification-*/Automatic-Module-Name/
    Multi-Release/Premain-Class stay. Lines are re-wrapped at 72 bytes."""
    text = data.decode("utf-8", errors="surrogateescape").replace("\r\n", "\n")
    sections = text.split("\n\n")
    out_sections: list[str] = []
    for idx, section in enumerate(sections):
        logical: list[str] = []
        for line in section.split("\n"):
            if line.startswith(" ") and logical:
                logical[-1] += line[1:]
            elif line:
                logical.append(line)
        attrs: list[tuple[str, str]] = []
        for line in logical:
            name, sep, value = line.partition(":")
            if not sep:
                continue
            attrs.append((name.strip(), value[1:] if value.startswith(" ") else value))
        if idx == 0:
            attrs = [
                a
                for a in attrs
                if a[0].lower() not in OSGI_MAIN_ATTRS
                and a[0].lower() not in BUILD_MAIN_ATTRS
                and not a[0].lower().startswith(OSGI_MAIN_PREFIXES)
            ]
        else:
            attrs = [
                a
                for a in attrs
                if not re.match(r".*-Digest(-Manifest)?$", a[0], re.I)
            ]
            if all(a[0].lower() == "name" for a in attrs):
                continue
        rendered: list[str] = []
        for name, value in attrs:
            raw = f"{name}: {value}".encode("utf-8", errors="surrogateescape")
            first = True
            while raw:
                limit = 72 if first else 71
                chunk, raw = raw[:limit], raw[limit:]
                rendered.append(("" if first else " ") + chunk.decode("utf-8", errors="surrogateescape"))
                first = False
        if rendered:
            out_sections.append("\n".join(rendered))
    return ("\n\n".join(out_sections) + "\n").replace("\n", "\r\n").encode(
        "utf-8", errors="surrogateescape"
    )


def strip_afm_kern(data: bytes) -> bytes:
    lines = data.decode("utf-8", errors="replace").splitlines(keepends=True)
    out = []
    in_kern = False
    for line in lines:
        if line.startswith("StartKernData"):
            in_kern = True
            continue
        if line.startswith("EndKernData"):
            in_kern = False
            continue
        if not in_kern:
            out.append(line)
    return "".join(out).encode("utf-8")


class ClassFormatError(Exception):
    pass


def _u2(data: bytes, pos: int) -> tuple[int, int]:
    return struct.unpack_from(">H", data, pos)[0], pos + 2


def strip_class_lvtt(data: bytes) -> bytes:
    """Remove LocalVariableTable/LocalVariableTypeTable Code sub-attributes.

    Byte-identical outside the deleted sub-attributes (constant pool is not GC'd);
    returns the original object when nothing is dropped. Raises ClassFormatError
    on any structural surprise so the build fails loudly instead of shipping a
    corrupt class.
    """
    if b"LocalVariableTable" not in data and b"LocalVariableTypeTable" not in data:
        return data
    if data[:4] != b"\xca\xfe\xba\xbe":
        raise ClassFormatError("bad magic")
    pos = 8
    cp_count, pos = _u2(data, pos)
    utf8: dict[int, bytes] = {}
    i = 1
    while i < cp_count:
        tag = data[pos]
        pos += 1
        if tag == 1:
            ln, pos = _u2(data, pos)
            utf8[i] = data[pos : pos + ln]
            pos += ln
        elif tag in (5, 6):
            pos += 8
            i += 1
        elif tag in (3, 4):
            pos += 4
        elif tag in (7, 8, 16, 19, 20):
            pos += 2
        elif tag in (9, 10, 11, 12, 17, 18):
            pos += 4
        elif tag == 15:
            pos += 3
        else:
            raise ClassFormatError(f"unknown CP tag {tag}")
        i += 1
    pos += 6  # access, this, super
    icount, pos = _u2(data, pos)
    pos += 2 * icount

    def skip_members(p: int) -> int:
        count, p = _u2(data, p)
        for _ in range(count):
            p += 6
            acount, p = _u2(data, p)
            for _ in range(acount):
                p += 2
                alen = struct.unpack_from(">I", data, p)[0]
                p += 4 + alen
        return p

    pos = skip_members(pos)  # fields
    methods_start = pos
    mcount, pos = _u2(data, pos)
    rebuilt = bytearray(struct.pack(">H", mcount))
    dropped_any = False
    for _ in range(mcount):
        m_start = pos
        pos += 6
        acount, pos = _u2(data, pos)
        kept_attrs = []
        method_dropped = False
        for _ in range(acount):
            a_start = pos
            name_idx, pos = _u2(data, pos)
            alen = struct.unpack_from(">I", data, pos)[0]
            body_start = pos + 4
            body_end = body_start + alen
            if utf8.get(name_idx) == b"Code":
                cpos = body_start
                cpos += 2 + 2  # max_stack, max_locals
                code_len = struct.unpack_from(">I", data, cpos)[0]
                cpos += 4 + code_len
                exc_count, cpos = _u2(data, cpos)
                cpos += 8 * exc_count
                sub_count, cpos = _u2(data, cpos)
                subs = []
                for _ in range(sub_count):
                    s_start = cpos
                    s_name, cpos = _u2(data, cpos)
                    s_len = struct.unpack_from(">I", data, cpos)[0]
                    cpos += 4
                    if utf8.get(s_name) in (b"LocalVariableTable", b"LocalVariableTypeTable"):
                        method_dropped = True
                    else:
                        subs.append(data[s_start : cpos + s_len])
                    cpos += s_len
                if cpos != body_end:
                    raise ClassFormatError("Code attribute length mismatch")
                if method_dropped:
                    dropped_any = True
                    new_body = bytearray(data[body_start : body_start + 2 + 2 + 4 + code_len + 2 + 8 * exc_count])
                    new_body += struct.pack(">H", len(subs))
                    for s in subs:
                        new_body += s
                    kept_attrs.append(
                        struct.pack(">HI", name_idx, len(new_body)) + bytes(new_body)
                    )
                    pos = body_end
                    continue
            kept_attrs.append(data[a_start:body_end])
            pos = body_end
        rebuilt += data[m_start : m_start + 6]
        rebuilt += struct.pack(">H", len(kept_attrs))
        for a in kept_attrs:
            rebuilt += a
    if not dropped_any:
        return data
    return data[:methods_start] + bytes(rebuilt) + data[pos:]


PICNIC_RE = re.compile(r"^org/bouncycastle/pqc/legacy/picnic/lowmcL[135]\.bin\.properties$")
# Bytecode/CP-verified dead in this app (Docker boot smoke gates the lot):
# jakarta.servlet-api: only the EE11 (6.1) schema set resolves from embedded Jetty's
# webdefault/catalog; pre-6.1 XSDs/DTD are reachable only from a deployed web.xml.
SERVLET_KEEP_RE = re.compile(r"(_6_1\.xsd|jakartaee_11\.xsd|jsp_4_0\.xsd)$")
# commons-codec Beider-Morse rule files: no caller of language.bm in the app.
CODEC_BM_RE = re.compile(r"^org/apache/commons/codec/language/(bm/[^/]+\.txt|dmrules\.txt)$")
# spring-data-commons: only the newest repository XSD resolves.
DATA_XSD_RE = re.compile(
    r"^org/springframework/data/repository/config/spring-repository-(?!2\.1\.xsd$)[^/]*\.xsd$"
)
# bcprov packages with zero external references and no internal reachability
# (BCPQC provider is never registered; its orphaned $Mappings packages included).
BCPROV_DEAD_PREFIXES = (
    "org/bouncycastle/crypto/bls/",
    "org/bouncycastle/crypto/agreement/owl/",
    "org/bouncycastle/crypto/agreement/jpake/",
    "org/bouncycastle/crypto/agreement/ecjpake/",
    "org/bouncycastle/crypto/agreement/srp/",
    "org/bouncycastle/crypto/hash2curve/",
    "org/bouncycastle/crypto/threshold/",
    "org/bouncycastle/crypto/hpke/",
    "org/bouncycastle/crypto/commitments/",
    "org/bouncycastle/util/test/",
    "org/bouncycastle/math/ec/tools/",
    "org/bouncycastle/i18n/",
    "org/bouncycastle/pqc/crypto/xwing/",
    "org/bouncycastle/pqc/jcajce/provider/kyber/",
    "org/bouncycastle/pqc/jcajce/provider/sphincsplus/",
    "org/bouncycastle/pqc/jcajce/provider/dilithium/",
    "org/bouncycastle/asn1/x509/sigi/",
    "org/bouncycastle/jce/netscape/",
    "org/bouncycastle/internal/asn1/microsoft/",
)
# Guava subpackages with no external or closure references (reflect/eventbus/html
# and the generated public-suffix tables; net/InternetDomainName stays unloaded).
GUAVA_DEAD_PREFIXES = (
    "com/google/common/reflect/",
    "com/google/common/eventbus/",
    "com/google/common/html/",
    "com/google/thirdparty/",
)
# jetty-xml: XmlConfiguration only runs on a jetty-web.xml that embedded Boot never has.
JETTY_XML_DROP_RE = re.compile(
    r"^org/eclipse/jetty/xml/(XmlConfiguration[^/]*|configure_[^/]*\.dtd|catalog-configure\.xml)$"
)
# commons-compress: POI reaches only archivers/zip (+ utils and the four
# zip-method CompressorInputStreams). Everything else is factory-only dead data.
COMPRESS_DROP_PREFIXES = (
    "org/apache/commons/compress/archivers/arj/",
    "org/apache/commons/compress/archivers/sevenz/",
    "org/apache/commons/compress/archivers/tar/",
    "org/apache/commons/compress/archivers/dump/",
    "org/apache/commons/compress/archivers/cpio/",
    "org/apache/commons/compress/archivers/ar/",
    "org/apache/commons/compress/archivers/jar/",
    "org/apache/commons/compress/archivers/examples/",
    "org/apache/commons/compress/compressors/lzma/",
    "org/apache/commons/compress/compressors/snappy/",
    "org/apache/commons/compress/compressors/pack200/",
    "org/apache/commons/compress/compressors/brotli/",
    "org/apache/commons/compress/compressors/gzip/",
    "org/apache/commons/compress/compressors/lz4/",
    "org/apache/commons/compress/compressors/lz77support/",
    "org/apache/commons/compress/compressors/lzw/",
    "org/apache/commons/compress/compressors/z/",
    "org/apache/commons/compress/compressors/deflate/",
    "org/apache/commons/compress/harmony/",
    "org/apache/commons/compress/parallel/",
)
COMPRESS_DROP_FILES = {
    "org/apache/commons/compress/compressors/CompressorStreamFactory.class",
    "org/apache/commons/compress/archivers/ArchiveStreamFactory.class",
}
# Tier-1 subtree strips (no kept/loaded class references into them; Docker boot
# smoke gates the lot):
# byte-buddy agent/build plugin packages: Hibernate loads neither (0 in -verbose:class
# trace); core runtime/description/dynamic stays.
BYTEBUDDY_DROP_PREFIXES = (
    "net/bytebuddy/agent/",
    "net/bytebuddy/build/",
)
# commons-collections4/text subpackages with zero loaded-class referrers
# (StringEscapeUtils etc. stay).
COLLECTIONS4_DROP_PREFIXES = (
    "org/apache/commons/collections4/bloomfilter/",
    "org/apache/commons/collections4/properties/",
    "org/apache/commons/collections4/splitmap/",
    "org/apache/commons/collections4/trie/",
)
TEXT_DROP_PREFIXES = (
    "org/apache/commons/text/diff/",
    "org/apache/commons/text/io/",
    "org/apache/commons/text/numbers/",
)
# ZXing is QR-only in this app (AutoSplit POSSIBLE_FORMATS=QR_CODE; Stamp writes QR).
# Non-QR format packages and MultiFormatReader are unreachable after the QRCodeReader swap.
ZXING_DROP_PREFIXES = (
    "com/google/zxing/oned/",
    "com/google/zxing/pdf417/",
    "com/google/zxing/datamatrix/",
    "com/google/zxing/maxicode/",
    "com/google/zxing/aztec/",
    "com/google/zxing/multi/",
)
# opensaml-saml-impl Tier-1-lite: subpackages 100% dead for Stirling's POST-binding RP
# path (SAML1, ECP, Shibboleth profile/binding pipelines, metadata resolver/generator,
# ext/* registries). Their ObjectProvider configs are stubbed empty below (the
# initializer throws on a missing listed resource but loads an empty XMLTooling doc
# cleanly); the 4 retained configs (saml2-protocol/assertion/metadata/delegation) and
# every class they or Spring/Coveo instantiate stay. metadata/resolver and
# metadata/criteria stay whole (DOMMetadataResolver + EvaluableProtocolRoleDescriptorCriterion
# hazards). SAML-enabled boot is the gate.
SAML_IMPL_DROP_PREFIXES = (
    "org/opensaml/saml/saml1/",
    "org/opensaml/saml/saml2/profile/",
    "org/opensaml/saml/saml2/binding/",
    "org/opensaml/saml/saml2/ecp/",
    "org/opensaml/saml/saml2/wssecurity/",
    "org/opensaml/saml/common/binding/",
    "org/opensaml/saml/common/profile/",
    "org/opensaml/saml/ext/saml2mdui/",
    "org/opensaml/saml/ext/saml2mdrpi/",
    "org/opensaml/saml/ext/saml2mdquery/",
    "org/opensaml/saml/ext/samlec/",
    "org/opensaml/saml/ext/saml2alg/",
    "org/opensaml/saml/ext/saml2cb/",
    "org/opensaml/saml/ext/saml2mdattr/",
    "org/opensaml/saml/ext/saml2aslo/",
    "org/opensaml/saml/ext/reqattr/",
    "org/opensaml/saml/ext/samlpthrpty/",
    "org/opensaml/saml/ext/saml1md/",
    "org/opensaml/saml/ext/saml2mdreqinit/",
    "org/opensaml/saml/ext/idpdisco/",
    "org/opensaml/metadata/generator/",
)
SAML_IMPL_STUB_CONFIGS = {
    "saml1-assertion-config.xml",
    "saml1-metadata-config.xml",
    "saml1-protocol-config.xml",
    "saml2-metadata-ui-config.xml",
    "saml2-ecp-config.xml",
    "saml2-metadata-rpi-config.xml",
    "saml2-metadata-query-config.xml",
    "saml-ec-gss-config.xml",
    "saml2-metadata-algorithm-config.xml",
    "saml2-channel-binding-config.xml",
    "saml2-metadata-attr-config.xml",
    "saml2-protocol-aslo-config.xml",
    "saml2-protocol-thirdparty-config.xml",
    "saml2-req-attr-config.xml",
    "saml2-metadata-idp-discovery-config.xml",
    "saml2-metadata-reqinit-config.xml",
}
SAML_STUB_XML = (
    b'<?xml version="1.0" encoding="UTF-8"?>\n'
    b'<XMLTooling xmlns="http://www.opensaml.org/xmltooling-config"/>\n'
)
# Actuator Tier A: default-off endpoint payloads + their
# autoconfigurations. Health/info/audit-SPI/exchanges+mappings data types stay
# (proprietary's CustomAuditEventRepository implements the audit SPI, and
# spring-boot-servlet references the exchange/mapping types). Anything setting
# management.endpoints.web.exposure.include beyond health/info/prometheus
# loses those endpoints -- the Enterprise filter already 404s them below Pro.
ACTUATOR_DROP_PREFIXES = (
    "org/springframework/boot/actuate/beans/",
    "org/springframework/boot/actuate/scheduling/",
    "org/springframework/boot/actuate/sbom/",
    "org/springframework/boot/actuate/env/",
    "org/springframework/boot/actuate/logging/",
    "org/springframework/boot/actuate/startup/",
    "org/springframework/boot/actuate/management/",
    "org/springframework/boot/actuate/endpoint/jmx/",
    "org/springframework/boot/actuate/context/properties/",
)
ACTUATOR_DROP_FILES = {
    "org/springframework/boot/actuate/audit/AuditEventsEndpoint.class",
    "org/springframework/boot/actuate/audit/InMemoryAuditEventRepository.class",
    "org/springframework/boot/actuate/context/ShutdownEndpoint.class",
    "org/springframework/boot/actuate/web/exchanges/HttpExchangesEndpoint.class",
    "org/springframework/boot/actuate/web/mappings/MappingsEndpoint.class",
}
ACTUATOR_ACONFIG_DROP_PREFIXES = (
    "org/springframework/boot/actuate/autoconfigure/endpoint/jmx/",
    "org/springframework/boot/actuate/autoconfigure/condition/",
    "org/springframework/boot/actuate/autoconfigure/logging/",
    "org/springframework/boot/actuate/autoconfigure/startup/",
    "org/springframework/boot/actuate/autoconfigure/management/",
    "org/springframework/boot/actuate/autoconfigure/env/",
    "org/springframework/boot/actuate/autoconfigure/context/properties/",
    "org/springframework/boot/actuate/autoconfigure/scheduling/",
    "org/springframework/boot/actuate/autoconfigure/sbom/",
    "org/springframework/boot/actuate/autoconfigure/beans/",
)
ACTUATOR_ACONFIG_DROP_FILES = {
    "org/springframework/boot/actuate/autoconfigure/audit/AuditEventsEndpointAutoConfiguration.class",
    "org/springframework/boot/actuate/autoconfigure/context/ShutdownEndpointAutoConfiguration.class",
    "org/springframework/boot/actuate/autoconfigure/web/exchanges/HttpExchangesEndpointAutoConfiguration.class",
    "org/springframework/boot/actuate/autoconfigure/web/mappings/MappingsEndpointAutoConfiguration.class",
}
# Micrometer exports whose registry jars are absent
# (@ConditionalOnClass can never match). export/properties and the export-root
# condition classes stay: kept prometheus/simple autoconfigurations reference
# them (CP-verified), unlike the measured Tier-B jar that deleted them.
METRICS_EXPORT_DROP_PREFIXES = tuple(
    f"org/springframework/boot/micrometer/metrics/autoconfigure/export/{reg}/"
    for reg in (
        "appoptics", "atlas", "datadog", "dynatrace", "elastic", "ganglia",
        "graphite", "humio", "influx", "jmx", "kairos", "newrelic", "otlp",
        "stackdriver", "statsd",
    )
)
AUTOCONFIG_IMPORTS = "META-INF/spring/org.springframework.boot.autoconfigure.AutoConfiguration.imports"
AUTOCONFIG_METADATA = "META-INF/spring-autoconfigure-metadata.properties"


def _drops_file_with_inner(name: str, files: set[str]) -> bool:
    if name in files:
        return True
    return any(
        f.endswith(".class") and name.startswith(f[: -len(".class")] + "$") for f in files
    )


def actuator_drop(name: str, jar_kind: str) -> bool:
    if jar_kind == "actuator":
        return name.startswith(ACTUATOR_DROP_PREFIXES) or _drops_file_with_inner(
            name, ACTUATOR_DROP_FILES
        )
    if jar_kind == "actuator-autoconfigure":
        return name.startswith(ACTUATOR_ACONFIG_DROP_PREFIXES) or _drops_file_with_inner(
            name, ACTUATOR_ACONFIG_DROP_FILES
        )
    if jar_kind == "micrometer-metrics":
        return name.startswith(METRICS_EXPORT_DROP_PREFIXES)
    return False


def compress_drop(name: str) -> bool:
    if name.startswith(COMPRESS_DROP_PREFIXES) or name in COMPRESS_DROP_FILES:
        return True
    # Output streams in the kept zip-method subtrees: ZipArchiveOutputStream
    # never selects them (DEFLATED only via POI).
    return "/compressors/" in name and name.endswith("CompressorOutputStream.class") or (
        "/compressors/" in name and "CompressorOutputStream$" in name
    )
SEC_XSD_DROP_RE = re.compile(
    r"^org/springframework/security/config/spring-security-(?!7\.1\.xsd$)[0-9][^/]*\.xsd$"
)
SEC_RNC_RE = re.compile(r"^org/springframework/security/config/.*\.rnc$")
HIBERNATE_XSD_KEEP = {"orm_3_2.xsd", "mapping-7.0.xsd"}


def referenced_license_files(notice: bytes) -> set[str]:
    text = notice.decode("utf-8", errors="replace")
    # Any filename-shaped token counts as a reference (prose mentions vary:
    # "(see X)", "- See X", "IJG in X"); only real basenames in the tree match.
    return set(re.findall(r"[A-Za-z0-9_][A-Za-z0-9_.-]*", text))


def process_jar(path: Path, drop_versions: bool, drop_lvt: bool = False) -> int:
    """Rewrite jar in place if anything is dropped; return compressed bytes saved."""
    if any(path.name.startswith(prefix) for prefix in SKIP_JARS):
        return 0
    keep_licenses = path.name.startswith("jpdfium-natives-")
    is_swagger = path.name.startswith("swagger-ui-")
    is_pdfbox = path.name.startswith("pdfbox-")
    is_bcprov = path.name.startswith("bcprov-")
    is_sec_config = path.name.startswith("spring-security-config-")
    is_hibernate = path.name.startswith("hibernate-core-")
    is_vips_natives = path.name.startswith("jpdfium-natives-vips-")
    is_core_natives = keep_licenses and not is_vips_natives
    is_spring_core = path.name.startswith("spring-core-")
    is_spring_beans = path.name.startswith("spring-beans-")
    is_spring_context = path.name.startswith("spring-context-")
    is_servlet_api = path.name.startswith("jakarta.servlet-api-")
    is_codec = path.name.startswith("commons-codec-")
    is_data_commons = path.name.startswith("spring-data-commons-")
    is_guava = path.name.startswith("guava-")
    is_jetty_security = path.name.startswith("jetty-security-")
    is_jetty_xml = path.name.startswith("jetty-xml-")
    is_batik_svgdom = path.name.startswith("batik-svg-dom-")
    is_compress = path.name.startswith("commons-compress-")
    is_context_support = path.name.startswith("spring-context-support-")
    is_poi_lite = path.name.startswith("poi-ooxml-lite-")
    is_bytebuddy = path.name.startswith("byte-buddy-")
    is_collections4 = path.name.startswith("commons-collections4-")
    is_text = path.name.startswith("commons-text-")
    is_zxing = False  # set from jar contents below (artifact is literally core-*.jar)
    is_saml_impl = path.name.startswith("opensaml-saml-impl-")
    jar_kind = (
        "actuator-autoconfigure"
        if path.name.startswith("spring-boot-actuator-autoconfigure-")
        else "actuator"
        if re.match(r"spring-boot-actuator-\d", path.name)
        else "micrometer-metrics"
        if path.name.startswith("spring-boot-micrometer-metrics-")
        else ""
    )
    # The vips natives jar duplicates the core natives jar's licenses/ tree byte-for-byte;
    # the in-app license page enumerates NOTICE.txt from the first classpath hit.
    drop_vips_licenses = is_vips_natives and any(
        p.name.startswith("jpdfium-natives-") and not p.name.startswith("jpdfium-natives-vips-")
        for p in path.parent.glob("jpdfium-natives-*.jar")
    )
    drop_versions_for_jar = drop_versions and not path.name.startswith("spring-core-")
    zin = zipfile.ZipFile(path)
    is_zxing = any(n.startswith("com/google/zxing/") for n in zin.namelist()[:50])
    # Precompute (imports/metadata may precede the classes in zip order).
    deleted_fqcns = {
        info.filename[: -len(".class")].replace("/", ".")
        for info in zin.infolist()
        if jar_kind and actuator_drop(info.filename, jar_kind) and info.filename.endswith(".class")
    }
    license_refs = None
    dropped_xsd_basenames: set[str] = set()
    if is_core_natives and "licenses/NOTICE.txt" in zin.namelist():
        license_refs = referenced_license_files(zin.read("licenses/NOTICE.txt"))
    if is_sec_config or is_data_commons:
        # Precompute: spring.schemas may precede the .xsd entries in zip order.
        dropped_xsd_basenames = {
            info.filename.rsplit("/", 1)[-1]
            for info in zin.infolist()
            if SEC_XSD_DROP_RE.match(info.filename) or DATA_XSD_RE.match(info.filename)
        }
    entries = []
    saved = 0
    changed = False
    for info in zin.infolist():
        name = info.filename
        # Build/IDE/dev-time metadata only; a classpath launch never reads these.
        drop_entry = (
            SIG_RE.match(name)
            or POM_XML_RE.match(name)
            or name == "META-INF/INDEX.LIST"
            or name in (
                "META-INF/spring-configuration-metadata.json",
                "META-INF/additional-spring-configuration-metadata.json",
                "META-INF/spring.tooling",
                "META-INF/spring-devtools.properties",
                "META-INF/sun-jaxb.episode",
                "META-INF/maven/plugin.xml",
            )
            or name.startswith("META-INF/native-image/")
            or (name.startswith("META-INF/") and name.endswith(".tld"))
            or (not keep_licenses and is_license(name))
            or (is_swagger and SWAGGER_DROP_RE.match(name))
            or (drop_versions_for_jar and name.startswith("META-INF/versions/"))
            or "reachability-metadata.json" in name
            or (is_bcprov and PICNIC_RE.match(name))
            or (is_sec_config and (SEC_XSD_DROP_RE.match(name) or SEC_RNC_RE.match(name)))
            or (
                is_hibernate
                and name.startswith("org/hibernate/")
                and name.endswith(".xsd")
                and name.rsplit("/", 1)[-1] not in HIBERNATE_XSD_KEEP
            )
            or name.endswith("__Javadoc.json")
            or name == "module-info.class"
            or (is_poi_lite and name.endswith(".class") and name.startswith(POI_LITE_DROP_PREFIXES))
            or (
                is_servlet_api
                and name.startswith("jakarta/servlet/resources/")
                and (name.endswith(".xsd") or name.endswith(".dtd"))
                and not SERVLET_KEEP_RE.search(name)
            )
            or (is_codec and CODEC_BM_RE.match(name))
            or (is_data_commons and DATA_XSD_RE.match(name))
            or (is_bcprov and name.startswith(BCPROV_DEAD_PREFIXES))
            or (is_guava and name.startswith(GUAVA_DEAD_PREFIXES))
            or (is_jetty_security and name.startswith("org/eclipse/jetty/security/jaas/"))
            or (is_jetty_xml and JETTY_XML_DROP_RE.match(name))
            or (
                is_batik_svgdom
                and name.startswith("org/apache/batik/dom/svg/resources/")
                and name.endswith(".dtd")
            )
            # Spring AOT packages stay: aot.factories registers their classes
            # (BeanRegistrationExcludeFilter) and load at boot; dropping them is a
            # startup CNFE. Tier-A strict-dead spring subtrees (zero CP referrers
            # outside): cglib bean/introspection utils, resilience annotations,
            # JMX client access, service-loader factory bean, quartz (jar absent).
            or (
                is_spring_core
                and (
                    name.startswith("org/springframework/cglib/beans/")
                    or name.startswith("org/springframework/cglib/util/")
                    or name.startswith("org/springframework/core/retry/support/")
                    or name.startswith("org/springframework/core/metrics/jfr/")
                )
            )
            or (
                is_spring_context
                and (
                    name.startswith("org/springframework/resilience/")
                    or name.startswith("org/springframework/jmx/access/")
                )
            )
            or (is_spring_beans and name.startswith("org/springframework/beans/factory/serviceloader/"))
            or (is_context_support and name.startswith("org/springframework/scheduling/quartz/"))
            or (is_compress and compress_drop(name))
            or (is_bytebuddy and name.startswith(BYTEBUDDY_DROP_PREFIXES))
            or (is_collections4 and name.startswith(COLLECTIONS4_DROP_PREFIXES))
            or (is_text and name.startswith(TEXT_DROP_PREFIXES))
            or (
                is_zxing
                and (
                    name.startswith(ZXING_DROP_PREFIXES)
                    or name == "com/google/zxing/MultiFormatReader.class"
                    or name.startswith("com/google/zxing/MultiFormatReader$")
                )
            )
            or (is_saml_impl and name.startswith(SAML_IMPL_DROP_PREFIXES))
            or (is_saml_impl and name.startswith("templates/"))
            or (jar_kind and actuator_drop(name, jar_kind))
            or (drop_vips_licenses and name.startswith("licenses/"))
            or (
                license_refs is not None
                and name.startswith("licenses/")
                and name != "licenses/NOTICE.txt"
                and name.rsplit("/", 1)[-1] not in license_refs
            )
        )
        if drop_entry:
            if (is_sec_config or is_data_commons) and name.endswith(".xsd"):
                dropped_xsd_basenames.add(name.rsplit("/", 1)[-1])
            saved += info.compress_size
            changed = True
            continue
        data = zin.read(name)
        if is_saml_impl and name.rsplit("/", 1)[-1] in SAML_IMPL_STUB_CONFIGS:
            saved += info.compress_size
            data = SAML_STUB_XML
            changed = True
        elif name == "META-INF/MANIFEST.MF":
            stripped = rewrite_manifest(data)
            if stripped != data:
                saved += info.compress_size
                data = stripped
                changed = True
        elif is_pdfbox and AFM_RE.match(name):
            stripped = strip_afm_kern(data)
            if stripped != data:
                saved += len(data) - len(stripped)
                data = stripped
                changed = True
        elif jar_kind and deleted_fqcns and name == AUTOCONFIG_IMPORTS:
            kept = [
                line
                for line in data.decode("utf-8").splitlines()
                if line.strip() not in deleted_fqcns
            ]
            stripped = ("\n".join(kept) + "\n").encode("utf-8")
            if stripped != data:
                saved += info.compress_size
                data = stripped
                changed = True
        elif jar_kind and deleted_fqcns and name == AUTOCONFIG_METADATA:
            kept = [
                line
                for line in data.decode("utf-8").splitlines()
                if line.split("=", 1)[0].strip() not in deleted_fqcns
            ]
            stripped = ("\n".join(kept) + "\n").encode("utf-8")
            if stripped != data:
                saved += info.compress_size
                data = stripped
                changed = True
        elif (
            (is_sec_config or is_data_commons)
            and name == "META-INF/spring.schemas"
            and dropped_xsd_basenames
        ):
            text = data.decode("utf-8", errors="replace")
            kept = [
                line
                for line in text.splitlines(keepends=True)
                if not any(base in line for base in dropped_xsd_basenames)
            ]
            stripped = "".join(kept).encode("utf-8")
            if stripped != data:
                saved += info.compress_size
                data = stripped
                changed = True
        elif drop_lvt and name.endswith(".class"):
            if b"LocalVariableTable" in data or b"LocalVariableTypeTable" in data:
                try:
                    stripped = strip_class_lvtt(data)
                except ClassFormatError as e:
                    raise SystemExit(f"{path}!{name}: {e}") from e
                if stripped is not data:
                    saved += len(data) - len(stripped)
                    data = stripped
                    changed = True
        entries.append((info, data))
    zin.close()
    if not changed:
        return 0
    tmp = path.with_suffix(".jar.tmp")
    with zipfile.ZipFile(tmp, "w") as zout:
        for info, data in entries:
            zi = zipfile.ZipInfo(info.filename, date_time=EPOCH)
            zi.compress_type = info.compress_type
            zi.external_attr = info.external_attr
            zi.internal_attr = info.internal_attr
            zi.create_system = info.create_system
            zout.writestr(zi, data)
    # Never-grow guard: if re-deflate variance ate the savings, keep the original jar.
    if tmp.stat().st_size >= path.stat().st_size:
        tmp.unlink()
        return 0
    tmp.replace(path)
    return saved


def main() -> int:
    lib_dir = Path(sys.argv[1])
    drop_versions = "--drop-versions" in sys.argv[2:]
    drop_lvt = "--drop-lvt" in sys.argv[2:]
    total = 0
    rewritten = 0
    for jar in sorted(lib_dir.glob("*.jar")):
        saved = process_jar(jar, drop_versions, drop_lvt)
        if saved:
            rewritten += 1
            total += saved
            print(f"{jar.name}: -{saved} compressed bytes")
    print(f"jar surgery: rewrote {rewritten} jars, dropped ~{total} compressed bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
