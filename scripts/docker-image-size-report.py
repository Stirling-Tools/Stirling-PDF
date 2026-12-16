#!/usr/bin/env python3
"""Measure Docker images and render a markdown/JSON size report.

Measure mode runs `docker image inspect` for each `--image LABEL=TAG` pair.
Merge mode reads JSON reports written by earlier measure runs so a single job
can assemble a multi-image/multi-platform summary after artifacts download.
The JSON schema is also accepted by --baseline to compute deltas and flag
regressions.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

SCHEMA_VERSION = 1
DEFAULT_REGRESSION_PERCENT = 5.0
DEFAULT_REGRESSION_MIN_BYTES = 1024 * 1024


@dataclass(frozen=True)
class ImageSize:
    name: str
    tag: str
    dockerfile: str
    platform: str
    size_bytes: int
    layer_count: int
    image_id: str
    created: str

    def to_json(self) -> dict[str, object]:
        return {
            "name": self.name,
            "tag": self.tag,
            "dockerfile": self.dockerfile,
            "platform": self.platform,
            "size_bytes": self.size_bytes,
            "layer_count": self.layer_count,
            "image_id": self.image_id,
            "created": self.created,
        }


def format_size(size_bytes: int) -> str:
    value = float(size_bytes)
    if abs(value) >= 1024**3:
        return f"{value / 1024**3:.2f} GB"
    if abs(value) >= 1024**2:
        return f"{value / 1024**2:.1f} MB"
    if abs(value) >= 1024:
        return f"{value / 1024:.1f} KB"
    return f"{size_bytes} B"


def format_delta(delta_bytes: int, baseline_bytes: int) -> str:
    if delta_bytes == 0:
        return "0 B (0.0%)"
    sign = "+" if delta_bytes > 0 else "-"
    pct = 100.0 * delta_bytes / baseline_bytes if baseline_bytes else 0.0
    return f"{sign}{format_size(abs(delta_bytes))} ({pct:+.1f}%)"


def short_id(image_id: str) -> str:
    if not image_id:
        return "-"
    prefix = "sha256:"
    return image_id[len(prefix) : len(prefix) + 12] if image_id.startswith(prefix) else image_id[:12]


def parse_image_arg(value: str) -> tuple[str, str]:
    if "=" not in value:
        raise argparse.ArgumentTypeError(f"expected LABEL=TAG, got {value!r}")
    label, tag = value.split("=", 1)
    label = label.strip()
    tag = tag.strip()
    if not label or not tag:
        raise argparse.ArgumentTypeError(f"expected non-empty LABEL=TAG, got {value!r}")
    return label, tag


def inspect_image(name: str, tag: str, dockerfile: str) -> ImageSize:
    proc = subprocess.run(
        ["docker", "image", "inspect", tag],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        detail = proc.stderr.strip() or proc.stdout.strip() or "unknown error"
        raise RuntimeError(f"docker image inspect failed for {tag}: {detail}")
    try:
        payload = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"docker image inspect returned invalid JSON for {tag}: {exc}") from exc
    if not isinstance(payload, list) or not payload or not isinstance(payload[0], dict):
        raise RuntimeError(f"docker image inspect returned no image for {tag}")
    data: dict[str, Any] = payload[0]
    size = data.get("Size")
    if not isinstance(size, int):
        raise RuntimeError(f"docker image inspect returned no integer Size for {tag}")
    os_name = str(data.get("Os") or "unknown")
    arch = str(data.get("Architecture") or "unknown")
    variant = str(data.get("Variant") or "")
    platform = f"{os_name}/{arch}" + (f"/{variant}" if variant else "")
    diff_ids = data.get("RootFS", {}).get("Layers") or []
    return ImageSize(
        name=name,
        tag=tag,
        dockerfile=dockerfile,
        platform=platform,
        size_bytes=size,
        layer_count=len(diff_ids),
        image_id=str(data.get("Id") or ""),
        created=str(data.get("Created") or ""),
    )


def parse_report_file(path: Path) -> list[ImageSize]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise RuntimeError(f"failed to read report {path}: {exc}") from exc
    if not isinstance(data, dict) or not isinstance(data.get("images"), list):
        raise RuntimeError(f"report {path} is not a docker image size report")
    images: list[ImageSize] = []
    for raw in data["images"]:
        if not isinstance(raw, dict):
            raise RuntimeError(f"report {path} contains a non-object image entry")
        name = raw.get("name")
        platform = raw.get("platform")
        size = raw.get("size_bytes")
        if not isinstance(name, str) or not name:
            raise RuntimeError(f"report {path} image entry is missing a name")
        if not isinstance(platform, str) or not platform:
            raise RuntimeError(f"report {path} image {name} is missing a platform")
        if not isinstance(size, int):
            raise RuntimeError(f"report {path} image {name} is missing an integer size_bytes")
        images.append(
            ImageSize(
                name=name,
                tag=str(raw.get("tag") or ""),
                dockerfile=str(raw.get("dockerfile") or ""),
                platform=platform,
                size_bytes=size,
                layer_count=int(raw.get("layer_count") or 0),
                image_id=str(raw.get("image_id") or ""),
                created=str(raw.get("created") or ""),
            )
        )
    return images


def merge_reports(paths: list[Path]) -> list[ImageSize]:
    if not paths:
        raise RuntimeError("no JSON size reports found to merge")
    merged: dict[tuple[str, str], ImageSize] = {}
    for path in paths:
        for image in parse_report_file(path):
            merged[(image.name, image.platform)] = image
    if not merged:
        raise RuntimeError("JSON size reports contained no images")
    return sorted(merged.values(), key=lambda item: (item.name, item.platform))


def render_markdown(
    images: list[ImageSize],
    baseline: dict[tuple[str, str], ImageSize] | None,
    regression_percent: float,
    regression_min_bytes: int,
) -> tuple[str, int]:
    lines = ["### Docker image sizes", ""]
    if baseline is None:
        lines.append("Measured from the built images with `docker image inspect` (uncompressed `.Size`).")
    else:
        lines.append(
            "Measured from the built images with `docker image inspect` (uncompressed `.Size`). "
            f"Delta is versus baseline; \u26a0\ufe0f marks growth above {regression_percent:.1f}% "
            f"and at least {format_size(regression_min_bytes)}."
        )
    lines.append("")
    if baseline is None:
        lines.append("| Image | Dockerfile | Platform | Size | Layers | Image ID |")
        lines.append("|---|---|---|---:|---:|---|")
    else:
        lines.append("| Image | Dockerfile | Platform | Size | Delta vs baseline | Layers | Image ID |")
        lines.append("|---|---|---|---:|---:|---:|---|")

    regressions: list[str] = []
    for image in images:
        dockerfile = f"`{image.dockerfile}`" if image.dockerfile else "-"
        row = [
            image.name,
            dockerfile,
            image.platform,
            format_size(image.size_bytes),
        ]
        if baseline is not None:
            base = baseline.get((image.name, image.platform))
            if base is None:
                delta_cell = "-"
            else:
                delta = image.size_bytes - base.size_bytes
                delta_cell = format_delta(delta, base.size_bytes)
                regression = (
                    delta > 0
                    and delta >= regression_min_bytes
                    and 100.0 * delta / base.size_bytes > regression_percent
                    if base.size_bytes
                    else False
                )
                if regression:
                    delta_cell = f"\u26a0\ufe0f {delta_cell}"
                    regressions.append(f"{image.name} ({image.platform}) {delta_cell}")
            row.append(delta_cell)
        row.extend([str(image.layer_count) if image.layer_count else "-", short_id(image.image_id)])
        lines.append("| " + " | ".join(row) + " |")

    if baseline is not None:
        lines.append("")
        if regressions:
            lines.append(f"**Size regression(s) vs baseline:** {len(regressions)}")
        else:
            lines.append("No size regressions vs baseline.")
    return "\n".join(lines), len(regressions)


def write_json(path: Path, images: list[ImageSize]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "schema_version": SCHEMA_VERSION,
        "images": [image.to_json() for image in images],
    }
    path.write_text(json.dumps(payload, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def append_step_summary(markdown: str) -> None:
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if not summary_path:
        return
    path = Path(summary_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as handle:
        handle.write(markdown)
        if not markdown.endswith("\n"):
            handle.write("\n")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--image",
        action="append",
        default=[],
        type=parse_image_arg,
        metavar="LABEL=TAG",
        help="Docker image to measure (repeatable; measure mode).",
    )
    parser.add_argument(
        "--dockerfile",
        default="",
        help="Dockerfile path recorded in each measured image entry.",
    )
    parser.add_argument(
        "--merge-dir",
        type=Path,
        help="Directory of JSON reports to merge (merge mode).",
    )
    parser.add_argument(
        "--merge-file",
        action="append",
        default=[],
        type=Path,
        help="Additional JSON report file to merge (repeatable; merge mode).",
    )
    parser.add_argument(
        "--baseline",
        type=Path,
        help="Earlier JSON report used as the delta baseline.",
    )
    parser.add_argument(
        "--regression-percent",
        type=float,
        default=DEFAULT_REGRESSION_PERCENT,
        help="Percentage growth above baseline that counts as a regression.",
    )
    parser.add_argument(
        "--regression-min-bytes",
        type=int,
        default=DEFAULT_REGRESSION_MIN_BYTES,
        help="Minimum absolute growth above baseline that counts as a regression.",
    )
    parser.add_argument(
        "--fail-on-regression",
        action="store_true",
        help="Exit non-zero when a measured image is flagged as a regression.",
    )
    parser.add_argument("--json-out", type=Path, help="Write the JSON report to this path.")
    parser.add_argument("--markdown-out", type=Path, help="Write the markdown report to this path.")
    parser.add_argument(
        "--github-step-summary",
        action="store_true",
        help="Append the markdown report to $GITHUB_STEP_SUMMARY when set.",
    )
    parser.add_argument("--stdout", action="store_true", help="Print the markdown report to stdout.")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        merge_mode = args.merge_dir is not None or bool(args.merge_file)
        if merge_mode:
            if args.image:
                raise RuntimeError("--image cannot be combined with --merge-dir/--merge-file")
            paths: list[Path] = []
            if args.merge_dir is not None:
                paths.extend(sorted(args.merge_dir.glob("*.json")))
            paths.extend(args.merge_file)
            images = merge_reports(paths)
        else:
            if not args.image:
                raise RuntimeError("provide at least one --image LABEL=TAG or merge reports")
            images = [
                inspect_image(label, tag, args.dockerfile)
                for label, tag in args.image
            ]

        baseline: dict[tuple[str, str], ImageSize] | None = None
        if args.baseline is not None:
            baseline = {
                (image.name, image.platform): image
                for image in parse_report_file(args.baseline)
            }

        markdown, regression_count = render_markdown(
            images, baseline, args.regression_percent, args.regression_min_bytes
        )
        if args.json_out is not None:
            write_json(args.json_out, images)
        if args.markdown_out is not None:
            args.markdown_out.parent.mkdir(parents=True, exist_ok=True)
            args.markdown_out.write_text(markdown + "\n", encoding="utf-8")
        if args.github_step_summary:
            append_step_summary(markdown)
        if args.stdout or (args.json_out is None and args.markdown_out is None and not args.github_step_summary):
            print(markdown)
    except RuntimeError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    if args.fail_on_regression and regression_count:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
