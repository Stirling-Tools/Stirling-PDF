"""Prune OpenAI SDK generated resources/types unreachable from Stirling's runtime.

The OpenAI wheel ships every API surface (audio, batches, admin, realtime,
beta, evals, ...) plus eager `openai.types` re-export packages. The engine only
drives chat/responses/embeddings through pydantic-ai, so the rest is dead
weight in the engine venv (~10 MB raw).

Static closure over runtime imports (pydantic_ai, pydantic_graph, genai_prices
and the retained OpenAI modules) keeps only the type modules and resource
files actually reachable. Eager `openai.types[.sub]` __init__ re-exports are
rewritten to the requested symbols; attribute access like `chat.Foo` from
pydantic-ai modules is followed too. Fails loudly if the pinned SDK layout
changes.
"""

from __future__ import annotations

import ast
import sys
from collections import defaultdict
from pathlib import Path

PKG = "openai"
KEEP_RESOURCES = {
    "chat",
    "responses",
    "embeddings.py",
    "__init__.py",
}
# external code roots (directories whose .py files may import the SDK)
EXTERNAL_ROOTS = ["pydantic_ai", "pydantic_graph", "genai_prices"]


def main() -> None:
    sp = Path(sys.argv[1]).resolve()
    engine_src = Path(sys.argv[2]).resolve() if len(sys.argv) > 2 else None
    pkg_root = sp / PKG
    if not pkg_root.is_dir():
        # engine-anthropic flavour ships no OpenAI SDK.
        print("openai package not installed; skipping")
        return
    for expected in (
        pkg_root / "types" / "chat",
        pkg_root / "types" / "responses",
        pkg_root / "resources" / "chat",
        pkg_root / "resources" / "responses",
        pkg_root / "resources" / "embeddings.py",
    ):
        assert expected.exists(), f"OpenAI SDK layout changed, re-audit prune: {expected}"

    # map module name -> file
    all_mods: dict[str, Path] = {}
    for p in pkg_root.rglob("*.py"):
        rel = p.relative_to(sp).with_suffix("")
        parts = list(rel.parts)
        if parts[-1] == "__init__":
            parts.pop()
        all_mods[".".join(parts)] = p
    src_cache: dict[str, str] = {}
    tree_cache: dict[str, ast.Module] = {}

    def source(mod: str) -> str:
        if mod not in src_cache:
            src_cache[mod] = all_mods[mod].read_text(encoding="utf-8")
        return src_cache[mod]

    def tree(mod: str) -> ast.Module:
        if mod not in tree_cache:
            tree_cache[mod] = ast.parse(source(mod))
        return tree_cache[mod]

    def is_package(mod: str) -> bool:
        return mod in all_mods and all_mods[mod].name == "__init__.py"

    def is_hub(mod: str) -> bool:
        # eager re-export packages under openai.types
        return is_package(mod) and (mod == "openai.types" or mod.startswith("openai.types."))

    def resolve_base(mod: str, node: ast.ImportFrom) -> str:
        if node.level == 0:
            return node.module or ""
        pkg_parts = mod.split(".")
        if not is_package(mod):
            pkg_parts = pkg_parts[:-1]
        up = node.level - 1
        if up:
            pkg_parts = pkg_parts[:-up]
        base = ".".join(pkg_parts)
        if node.module:
            base = f"{base}.{node.module}" if base else node.module
        return base

    def runtime_imports(mod: str) -> list[ast.Import | ast.ImportFrom]:
        out: list[ast.Import | ast.ImportFrom] = []

        def walk(stmts: list[ast.stmt]) -> None:
            for n in stmts:
                if isinstance(n, (ast.Import, ast.ImportFrom)):
                    out.append(n)
                elif isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                    continue
                elif isinstance(n, ast.If):
                    if "TYPE_CHECKING" in ast.unparse(n.test):
                        continue
                    walk(n.body)
                    walk(n.orelse)
                elif isinstance(n, (ast.Try, ast.With)):
                    walk(n.body)
                    for h in getattr(n, "handlers", []):
                        walk(h.body)
                    walk(getattr(n, "orelse", []))
                    walk(getattr(n, "finalbody", []))
                elif isinstance(n, (ast.For, ast.AsyncFor, ast.While)):
                    walk(n.body)
                    walk(n.orelse)

        walk(tree(mod).body)
        return out

    # Hub export maps: for each hub package, exported name -> (base, alias, node)
    # and a list of non-import top-level statements to verify/preserve.
    exports: dict[str, dict[str, tuple[str, ast.alias, ast.ImportFrom]]] = {}
    hub_defined: dict[str, set[str]] = {}
    hub_odd: dict[str, list[str]] = {}
    for mod, path in sorted(all_mods.items()):
        if not is_hub(mod):
            continue
        emap: dict[str, tuple[str, ast.alias, ast.ImportFrom]] = {}
        defined: set[str] = set()
        odd: list[str] = []
        for n in tree(mod).body:
            if isinstance(n, ast.ImportFrom):
                base = resolve_base(mod, n)
                for a in n.names:
                    if a.name == "*":
                        odd.append("wildcard")
                        continue
                    ename = a.asname or a.name
                    emap[ename] = (base, a, n)
            elif isinstance(n, ast.Import):
                # ignore typing imports etc
                continue
            elif isinstance(n, ast.Expr) and isinstance(n.value, ast.Constant) and isinstance(n.value.value, str):
                continue
            elif isinstance(n, ast.Assign) and any(
                isinstance(t, ast.Name) and t.id == "__all__" for t in n.targets
            ):
                continue
            elif isinstance(n, (ast.Assign, ast.AnnAssign)):
                targets = n.targets if isinstance(n, ast.Assign) else [n.target]
                names = [t.id for t in targets if isinstance(t, ast.Name)]
                if names:
                    defined.update(names)
                else:
                    odd.append(type(n).__name__)
            elif isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                defined.add(n.name)
            else:
                odd.append(type(n).__name__)
        exports[mod] = emap
        hub_defined[mod] = defined
        if odd:
            hub_odd[mod] = odd

    needed_modules: set[str] = set()
    needed_exports: dict[str, set[str]] = defaultdict(set)
    needed_submodules: dict[str, set[str]] = defaultdict(set)
    missing: list[str] = []

    def require_packages(mod: str) -> None:
        parts = mod.split(".")
        for i in range(1, len(parts)):
            parent = ".".join(parts[:i])
            if parent in all_mods:
                needed_modules.add(parent)

    def request_symbol(mod: str, name: str) -> None:
        if mod not in all_mods:
            missing.append(f"{mod}.{name} (module missing)")
            return
        if is_hub(mod):
            if name in exports[mod]:
                needed_modules.add(mod)
                needed_exports[mod].add(name)
                base, alias, _ = exports[mod][name]
                if base == mod and f"{mod}.{alias.name}" in all_mods:
                    require_module(f"{mod}.{alias.name}")
                elif base in all_mods:
                    if is_hub(base):
                        request_symbol(base, alias.name)
                    else:
                        require_module(base)
                elif base.startswith(PKG + "."):
                    missing.append(f"{mod}.{name} -> {base}.{alias.name}")
                return
            child = f"{mod}.{name}"
            if child in all_mods:
                needed_modules.add(mod)
                needed_submodules[mod].add(name)
                require_module(child)
                return
            if name in hub_defined[mod]:
                needed_modules.add(mod)
                needed_exports[mod].add(name)
                return
            missing.append(f"{mod}.{name} (export missing)")
            return
        # regular package/module symbol request: module execution covers it
        require_module(mod)

    def require_module(mod: str) -> None:
        if mod in needed_modules:
            return
        if mod not in all_mods:
            missing.append(f"module {mod} missing")
            return
        needed_modules.add(mod)
        require_packages(mod)
        if is_hub(mod):
            return
        for node in runtime_imports(mod):
            if isinstance(node, ast.ImportFrom):
                base = resolve_base(mod, node)
                if not base:
                    continue
                for a in node.names:
                    if a.name == "*":
                        if base in all_mods:
                            require_module(base)
                        continue
                    if base in all_mods:
                        if is_hub(base):
                            request_symbol(base, a.name)
                        else:
                            require_module(base)
                    elif base.startswith(PKG + "."):
                        missing.append(f"{mod}: from {base} import {a.name}")
            else:
                for a in node.names:
                    name = a.name
                    if name == PKG or name.startswith(PKG + "."):
                        if name in all_mods:
                            require_module(name)
                        else:
                            # could be importing submodule of openai? ensure exists
                            missing.append(f"{mod}: import {name}")

    # Root 1: all non-types/resources openai modules kept as-is.
    # (Only process runtime imports; do not mark module needed unless imports add it.)
    core_mods = [
        m
        for m in all_mods
        if not m.startswith("openai.types") and not m.startswith("openai.resources")
    ]
    # Actually require_module on every core module would add all to needed_modules,
    # but we only prune under types/resources so that's fine.
    for m in sorted(core_mods):
        require_module(m)

    # Root 2: all files in retained resource subtrees.
    resources_dir = pkg_root / "resources"
    require_module("openai.resources")
    for entry in sorted(resources_dir.iterdir()):
        if entry.name not in KEEP_RESOURCES:
            continue
        if entry.is_dir():
            paths = list(entry.rglob("*.py"))
        elif entry.suffix == ".py":
            paths = [entry]
        else:
            continue
        for p in paths:
            rel = p.relative_to(sp).with_suffix("")
            parts = list(rel.parts)
            if parts[-1] == "__init__":
                parts.pop()
            require_module(".".join(parts))

    # Root 3: external code imports (pydantic_ai etc + engine src)
    scan_dirs = [sp / d for d in EXTERNAL_ROOTS if (sp / d).is_dir()]
    if engine_src and engine_src.is_dir():
        scan_dirs.append(engine_src)
    for root in scan_dirs:
        for p in root.rglob("*.py"):
            try:
                t = ast.parse(p.read_text(encoding="utf-8"))
            except Exception:
                continue
            # aliases bound to openai module objects (used for `chat.X` style access)
            module_aliases: dict[str, str] = {}
            for n in ast.walk(t):
                if isinstance(n, ast.ImportFrom):
                    base = n.module or ""
                    if n.level:
                        # external relative imports cannot target openai
                        continue
                    if base == PKG or base.startswith(PKG + "."):
                        if base in all_mods:
                            if is_hub(base):
                                for a in n.names:
                                    if a.name == "*":
                                        continue
                                    request_symbol(base, a.name)
                                    target = f"{base}.{a.name}"
                                    if target in all_mods and is_package(target):
                                        module_aliases[a.asname or a.name] = target
                            else:
                                require_module(base)
                        else:
                            missing.append(f"{p}: from {base} import ...")
                elif isinstance(n, ast.Import):
                    for a in n.names:
                        if a.name == PKG or a.name.startswith(PKG + "."):
                            if a.name in all_mods:
                                require_module(a.name)
                                if is_package(a.name):
                                    local = a.asname or a.name.split(".")[0]
                                    module_aliases[local] = a.name
                            else:
                                missing.append(f"{p}: import {a.name}")
            for n in ast.walk(t):
                if isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name):
                    target = module_aliases.get(n.value.id)
                    if target and is_hub(target):
                        request_symbol(target, n.attr)

    if missing:
        print("MISSING RESOLUTIONS:", file=sys.stderr)
        for m in sorted(set(missing)):
            print(" ", m, file=sys.stderr)
        raise SystemExit(2)

    if hub_odd:
        print("ODD HUB FILES:", hub_odd, file=sys.stderr)
        raise SystemExit(3)

    # Delete unreferenced types modules and rewrite hub inits.
    types_root = pkg_root / "types"
    for p in sorted(types_root.rglob("*.py")):
        rel = p.relative_to(sp).with_suffix("")
        parts = list(rel.parts)
        if parts[-1] == "__init__":
            parts.pop()
        mod = ".".join(parts)
        if mod in needed_modules:
            continue
        p.unlink()

    for mod in sorted(exports):
        if mod not in needed_modules:
            continue
        lines: list[str] = []
        emitted: set[tuple[str, str, str | None]] = set()
        for name in sorted(needed_exports[mod]):
            if name in hub_defined[mod]:
                continue
            base, alias, node = exports[mod][name]
            rel = "." * node.level + (node.module or "")
            key = (rel, alias.name, alias.asname)
            if key in emitted:
                continue
            emitted.add(key)
            imp = alias.name if not alias.asname or alias.asname == alias.name else f"{alias.name} as {alias.asname}"
            lines.append(f"from {rel} import {imp}")
        for sub in sorted(needed_submodules[mod]):
            lines.append(f"from . import {sub}")
        # Preserve original source ordering? not required.
        all_mods[mod].write_text(
            "# Pruned to runtime-imported symbols.\n" + "\n".join(sorted(lines)) + ("\n" if lines else ""),
            encoding="utf-8",
        )
        # Remove from needed export maps handled.

    # Delete unreferenced resource modules (keep any pulled in by retained core imports).
    for p in sorted(resources_dir.rglob("*.py")):
        rel = p.relative_to(sp).with_suffix("")
        parts = list(rel.parts)
        if parts[-1] == "__init__":
            parts.pop()
        mod = ".".join(parts)
        if mod in needed_modules:
            continue
        p.unlink()

    # Drop wheel-shipped docs/metadata files in the pruned subtrees.
    for root in (types_root, resources_dir):
        for p in sorted(root.rglob("*")):
            if p.is_file() and p.suffix != ".py":
                p.unlink()

    # Remove empty directories under types/resources (except needed module dirs)
    for d in sorted(types_root.rglob("*"), reverse=True):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()
    for d in sorted(resources_dir.rglob("*"), reverse=True):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()

    kept_types = [m for m in needed_modules if m.startswith("openai.types")]
    kept_resources = [m for m in needed_modules if m.startswith("openai.resources")]
    assert kept_types and kept_resources
    print(f"kept types modules: {len(kept_types)}, resources modules: {len(kept_resources)}")
    print(f"kept total openai .py: {len(list(pkg_root.rglob('*.py')))}")
    print(f"types bytes: {sum(p.stat().st_size for p in types_root.rglob('*') if p.is_file())}")
    print(f"resources bytes: {sum(p.stat().st_size for p in resources_dir.rglob('*') if p.is_file())}")
    print(f"openai total bytes: {sum(p.stat().st_size for p in pkg_root.rglob('*') if p.is_file())}")


if __name__ == "__main__":
    main()
