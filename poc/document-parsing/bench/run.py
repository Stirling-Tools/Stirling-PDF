"""Runs each engine config over a corpus, sampling CPU and peak memory of the process tree.
Usage: run.py <corpus> <results.json> <outputs> [repeats] [filter]; env DOCBENCH_RUST/PDFIUM/JAVA/JAVA_ARGS."""

import json
import os
import statistics
import subprocess
import sys
import threading
import time
from pathlib import Path

import psutil

HERE = Path(__file__).resolve().parent
RUST = os.environ["DOCBENCH_RUST"]
PDFIUM = os.environ["DOCBENCH_PDFIUM"]
JAVA = os.environ["DOCBENCH_JAVA"]
JAVA_ARGS = os.environ["DOCBENCH_JAVA_ARGS"]
NODE = HERE / "node" / "bench.mjs"


def cmd(kind, mode, threads, outdir, files):
    if kind == "rust":
        return [RUST, mode, str(threads), outdir, PDFIUM, *files]
    if kind == "node":
        return ["node", str(NODE), mode, str(threads), outdir, *files]
    return [JAVA, f"@{JAVA_ARGS}", "-Xss8m", "Bench", mode, str(threads), outdir, *files]


# (label, kind, mode, threads per process, processes)
CONFIGS = [
    ("rust pdfium 1 copy, locked", "rust", "pdfium-locked", 1, 1),
    ("rust pdfium 1 copy, locked", "rust", "pdfium-locked", 16, 1),
    ("rust pdfium N copies", "rust", "pdfium-multi", 4, 1),
    ("rust pdfium N copies", "rust", "pdfium-multi", 8, 1),
    ("rust pdfium N copies", "rust", "pdfium-multi", 16, 1),
    ("rust pdfium process pool", "rust", "pdfium-locked", 1, 16),
    ("rust pdfium N copies, 16-page jobs", "rust", "pdfium-multi", 16, 1, {"DOCBENCH_PAGES": "16"}),
    ("rust pdfium 1 copy, locked, 16-page jobs", "rust", "pdfium-locked", 16, 1, {"DOCBENCH_PAGES": "16"}),
    ("rust pdf_oxide", "rust", "oxide", 1, 1),
    ("rust pdf_oxide", "rust", "oxide", 16, 1),
    ("rust pdf-inspector", "rust", "inspector", 1, 1),
    ("rust pdf-inspector", "rust", "inspector", 16, 1),
    ("rust pdf-extract", "rust", "extract", 16, 1),
    ("node pdf.js text", "node", "text", 1, 1),
    ("node pdf.js text", "node", "text", 16, 1),
    ("node fast parser", "node", "fast", 1, 1),
    ("node fast parser", "node", "fast", 16, 1),
    ("java jpdfium text", "java", "text", 1, 1),
    ("java jpdfium text", "java", "text", 16, 1),
    ("java jpdfium text, JVM pool", "java", "text", 1, 16),
    ("java basic converter", "java", "basic", 16, 1),
    ("java advanced converter", "java", "advanced", 1, 1),
    ("java advanced converter", "java", "advanced", 16, 1),
    ("java advanced, JVM pool", "java", "advanced", 1, 16),
]


def split(files, n):
    # Greedy by size so each process gets a similar share.
    buckets = [[] for _ in range(n)]
    sizes = [0] * n
    for f in sorted(files, key=lambda p: -os.path.getsize(p)):
        i = sizes.index(min(sizes))
        buckets[i].append(f)
        sizes[i] += os.path.getsize(f)
    return [b for b in buckets if b]


def run_once(kind, mode, threads, procs, files, outdir, env=None):
    t0 = time.perf_counter()
    ps = [
        subprocess.Popen(cmd(kind, mode, threads, outdir, part), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                         env={**os.environ, **(env or {})})
        for part in split(files, procs)
    ]
    cpu, peak, stop = {}, [0], threading.Event()

    def sample():
        while not stop.is_set():
            total = 0
            for p in ps:
                try:
                    root = psutil.Process(p.pid)
                    for q in [root, *root.children(recursive=True)]:
                        try:
                            m = q.memory_info().rss
                            t = q.cpu_times()
                            total += m
                            cpu[q.pid] = t.user + t.system
                        except psutil.Error:
                            pass
                except psutil.Error:
                    pass
            peak[0] = max(peak[0], total)
            time.sleep(0.02)

    th = threading.Thread(target=sample)
    th.start()
    outs = [p.communicate()[0] for p in ps]
    wall = time.perf_counter() - t0
    stop.set()
    th.join()
    rows, codes = [], [p.returncode for p in ps]
    for o in outs:
        line = next((l for l in o.splitlines() if l.startswith("{")), None)
        if line:
            rows += json.loads(line)["files"]
    pages = sum(r.get("pages", 0) for r in rows)
    errors = [r["file"] for r in rows if "error" in r]
    return {
        "wall_s": wall,
        "pages": pages,
        "pages_per_s": pages / wall,
        "cpu_s": sum(cpu.values()),
        "peak_rss_mb": peak[0] / 2**20,
        "errors": errors,
        "crashed": any(c != 0 for c in codes) or len(rows) < len(files),
        "files": rows,
    }


def main():
    corpus, results, outputs = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
    repeats = int(sys.argv[4]) if len(sys.argv) > 4 else 3
    filt = sys.argv[5] if len(sys.argv) > 5 else ""
    files = sorted(str(p) for p in corpus.glob("*.pdf"))
    out = json.loads(results.read_text()) if results.exists() else []
    for label, kind, mode, threads, procs, *extra in CONFIGS:
        env = extra[0] if extra else None
        if filt and filt not in label:
            continue
        key = f"{label} | {threads}t x {procs}p"
        od = outputs / f"{kind}-{mode}"
        od.mkdir(parents=True, exist_ok=True)
        runs = [run_once(kind, mode, threads, procs, files, str(od) if r == 0 and not env else "-", env) for r in range(repeats)]
        med = sorted(runs, key=lambda r: r["wall_s"])[len(runs) // 2]
        entry = {
            "config": key, "label": label, "kind": kind, "mode": mode, "threads": threads, "procs": procs,
            "corpus": corpus.name, "files_n": len(files), "repeats": repeats,
            "wall_s": [round(r["wall_s"], 3) for r in runs],
            "pages": med["pages"], "pages_per_s": round(med["pages_per_s"], 1),
            "cpu_s": round(med["cpu_s"], 2), "cores_busy": round(med["cpu_s"] / med["wall_s"], 2),
            "peak_rss_mb": round(statistics.median(r["peak_rss_mb"] for r in runs), 1),
            "errors": med["errors"], "crashed_runs": sum(r["crashed"] for r in runs),
            "files": med["files"],
        }
        out = [e for e in out if not (e["config"] == key and e["corpus"] == corpus.name)] + [entry]
        results.write_text(json.dumps(out, indent=1))
        print(f"{key:55s} {entry['pages_per_s']:8.1f} p/s  cpu {entry['cpu_s']:7.1f}s  "
              f"busy {entry['cores_busy']:5.2f}  rss {entry['peak_rss_mb']:7.1f}MB  err {len(entry['errors'])} crash {entry['crashed_runs']}",
              flush=True)


if __name__ == "__main__":
    main()
