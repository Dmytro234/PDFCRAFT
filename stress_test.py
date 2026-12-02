"""
PDFCraft Stress Test
====================
Runs concurrent load tests against all major API endpoints.

Usage:
    python stress_test.py [--url http://HOST:PORT] [--workers N] [--rounds N]

Defaults: url=http://localhost:5000, workers=8, rounds=3
"""

import argparse
import io
import json
import os
import queue
import statistics
import threading
import time
import urllib.parse
import uuid
from dataclasses import dataclass
from typing import Callable, Optional

import requests

# ── Fixtures ──────────────────────────────────────────────────────────────────

MINIMAL_PDF = b"""%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 44>>stream
BT /F1 14 Tf 72 750 Td (Stress Test Page) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
xref
0 6
0000000000 65535 f
0000000009 00000 n
0000000058 00000 n
0000000103 00000 n
0000000247 00000 n
0000000343 00000 n
trailer<</Size 6/Root 1 0 R>>
startxref
415
%%EOF"""

MINIMAL_HTML = b"<!DOCTYPE html><html><head><meta charset='utf-8'></head><body><h1>Stress Test</h1><p>Load test document.</p></body></html>"
MINIMAL_TXT  = b"PDFCraft stress test.\n" * 30
MALICIOUS_HTML = b"<html><body><script>alert(1)</script><img onerror='evil()' src=x></body></html>"
SAFE_HTML    = b"<html><body><h1>Safe</h1><p>No scripts here.</p></body></html>"

# ── Result tracking ───────────────────────────────────────────────────────────

@dataclass
class Result:
    scenario: str
    ok:       bool
    latency:  float   # seconds
    status:   int = 0
    note:     str = ""


class Bucket:
    def __init__(self):
        self._lock    = threading.Lock()
        self._results: list[Result] = []

    def add(self, r: Result):
        with self._lock:
            self._results.append(r)

    def by_scenario(self) -> dict[str, list[Result]]:
        with self._lock:
            out: dict[str, list[Result]] = {}
            for r in self._results:
                out.setdefault(r.scenario, []).append(r)
            return out


# ── HTTP wrappers ─────────────────────────────────────────────────────────────

def _post(url, bucket, name, ok_statuses=(200, 201), **kwargs) -> Optional[requests.Response]:
    t0 = time.perf_counter()
    try:
        r = requests.post(url, timeout=45, **kwargs)
        ok = r.status_code in ok_statuses
        bucket.add(Result(name, ok, time.perf_counter() - t0, r.status_code))
        return r
    except Exception as exc:
        bucket.add(Result(name, False, time.perf_counter() - t0, note=str(exc)[:80]))
        return None


def _get(url, bucket, name, ok_statuses=(200,), **kwargs) -> Optional[requests.Response]:
    t0 = time.perf_counter()
    try:
        r = requests.get(url, timeout=10, **kwargs)
        ok = r.status_code in ok_statuses
        bucket.add(Result(name, ok, time.perf_counter() - t0, r.status_code))
        return r
    except Exception as exc:
        bucket.add(Result(name, False, time.perf_counter() - t0, note=str(exc)[:80]))
        return None


# ── Scenarios ─────────────────────────────────────────────────────────────────

def s_health(base, bucket):
    """Simple health check — must always be 200."""
    _get(f"{base}/api/health", bucket, "health")


def s_upload_merge_download(base, bucket):
    """Upload 3 PDFs, merge, download, cleanup."""
    ids = []
    for i in range(3):
        r = _post(
            f"{base}/api/upload", bucket, "upload",
            ok_statuses=(200, 201, 429),   # 429 = rate-limited (correct)
            files=[("files", (f"p{i}.pdf", io.BytesIO(MINIMAL_PDF), "application/pdf"))],
        )
        if r and r.status_code == 200:
            data = r.json()
            if data:
                ids.append(data[0]["id"])

    if len(ids) < 2:
        return

    r = _post(
        f"{base}/api/process", bucket, "merge",
        ok_statuses=(200, 201, 429),   # 429 = rate-limited (correct)
        json={"file_ids": ids, "output_name": f"merged_{uuid.uuid4().hex[:6]}"},
    )
    if not (r and r.ok):
        return

    token = r.json().get("download_token", "")
    if not token:
        return

    _get(f"{base}/api/download/{token}", bucket, "download")
    try:
        requests.delete(f"{base}/api/cleanup/{token}", timeout=5)
    except Exception:
        pass


def s_convert_html(base, bucket):
    """HTML -> PDF. Accept 200 and 429 (rate limit)."""
    _post(
        f"{base}/api/convert-v2", bucket, "convert-html",
        ok_statuses=(200, 201, 429),
        files=[("file", ("t.html", io.BytesIO(MINIMAL_HTML), "text/html"))],
    )


def s_convert_txt(base, bucket):
    """TXT -> PDF. Accept 200 and 429."""
    _post(
        f"{base}/api/convert-v2", bucket, "convert-txt",
        ok_statuses=(200, 201, 429),
        files=[("file", ("t.txt", io.BytesIO(MINIMAL_TXT), "text/plain"))],
    )


def s_threat_detection(base, bucket):
    """Malicious HTML must be blocked with 422. Rate limit (429) also acceptable."""
    t0 = time.perf_counter()
    try:
        r = requests.post(
            f"{base}/api/convert-v2", timeout=15,
            files=[("file", ("evil.html", io.BytesIO(MALICIOUS_HTML), "text/html"))],
        )
        # 422 = correctly blocked, 429 = rate-limited (secondary correct)
        ok   = r.status_code in (422, 429)
        note = "blocked" if r.status_code == 422 else ("rate-limited" if r.status_code == 429 else f"HTTP {r.status_code}")
        bucket.add(Result("threat-block", ok, time.perf_counter() - t0, r.status_code, note))
    except Exception as exc:
        bucket.add(Result("threat-block", False, time.perf_counter() - t0, note=str(exc)[:80]))


def s_invalid_pdf_upload(base, bucket):
    """Upload non-PDF bytes — must return 4xx, not 5xx/200."""
    _post(
        f"{base}/api/upload", bucket, "invalid-pdf",
        ok_statuses=(400, 415, 422, 429),
        files=[("files", ("fake.pdf", io.BytesIO(b"NOT A PDF AT ALL"), "application/pdf"))],
    )


def s_bad_process_ids(base, bucket):
    """Send malformed UUIDs to /api/process — must return 4xx."""
    _post(
        f"{base}/api/process", bucket, "bad-ids",
        ok_statuses=(400, 422, 429),
        json={"file_ids": ["not-a-uuid", "'; DROP TABLE files;--"]},
    )


def s_path_traversal_download(base, bucket):
    """
    Path traversal tokens sent to /api/download/<token>.
    Flask normalises the URL so ../../ collapses before reaching the route.
    Valid responses: 400 (bad token), 403 (blocked), 404 (not found), 200 (SPA fallback).
    We test that the server NEVER returns actual filesystem content.
    """
    tokens = [
        "not-a-uuid-at-all",
        "' OR '1'='1",
        "%00null",
        "a" * 200,   # oversized
    ]
    for tok in tokens:
        t0 = time.perf_counter()
        try:
            r = requests.get(f"{base}/api/download/{urllib.parse.quote(tok, safe='')}", timeout=5)
            # Any response except 200 with file content is fine.
            # 400/404 = token rejected. 403 = access denied. 200 = SPA index.html (safe).
            # We fail only if response contains actual file content (check Content-Type).
            content_type = r.headers.get("Content-Type", "")
            is_file      = "application/pdf" in content_type or "application/octet-stream" in content_type
            ok           = not is_file
            note         = "file-leaked!" if is_file else f"HTTP {r.status_code}"
            bucket.add(Result("path-traversal", ok, time.perf_counter() - t0, r.status_code, note))
        except Exception as exc:
            bucket.add(Result("path-traversal", False, time.perf_counter() - t0, note=str(exc)[:80]))


def s_rate_limit_burst(base, bucket):
    """Rapid-fire 20 health checks — server must stay alive throughout."""
    for _ in range(20):
        _get(f"{base}/api/health", bucket, "burst-health")


def s_concurrent_uploads(base, bucket):
    """10 simultaneous upload attempts — must not crash Flask."""
    errors = []
    results = [None] * 5

    def do_upload(idx):
        try:
            r = requests.post(
                f"{base}/api/upload", timeout=20,
                files=[("files", (f"concurrent_{idx}.pdf",
                                  io.BytesIO(MINIMAL_PDF), "application/pdf"))],
            )
            results[idx] = r.status_code
        except Exception as exc:
            results[idx] = str(exc)

    threads = [threading.Thread(target=do_upload, args=(i,)) for i in range(5)]
    t0 = time.perf_counter()
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=25)
    elapsed = time.perf_counter() - t0

    # All responses should be HTTP (not connection errors)
    all_http = all(isinstance(r, int) for r in results)
    no_crash = all(r in (200, 201, 429, 400) for r in results if isinstance(r, int))
    ok = all_http and no_crash
    bucket.add(Result("concurrent-upload", ok, elapsed,
                       note=str(results) if not ok else "all responded"))


def s_oversized_json(base, bucket):
    """Send enormous JSON to /api/process — must not crash, must return 4xx."""
    huge = {"file_ids": ["x" * 100] * 500}
    _post(
        f"{base}/api/process", bucket, "oversized-json",
        ok_statuses=(400, 413, 422, 429),
        json=huge,
    )


# ── Scenario registry ─────────────────────────────────────────────────────────

SCENARIOS: list[tuple[str, Callable]] = [
    ("health",             s_health),
    ("upload+merge",       s_upload_merge_download),
    ("convert-html",       s_convert_html),
    ("convert-txt",        s_convert_txt),
    ("threat-detect",      s_threat_detection),
    ("invalid-pdf",        s_invalid_pdf_upload),
    ("bad-ids",            s_bad_process_ids),
    ("path-traversal",     s_path_traversal_download),
    ("burst",              s_rate_limit_burst),
    ("concurrent-upload",  s_concurrent_uploads),
    ("oversized-json",     s_oversized_json),
]


# ── Worker ────────────────────────────────────────────────────────────────────

def worker(base: str, bucket: Bucket, stop: threading.Event, q: queue.Queue):
    while not stop.is_set():
        try:
            _name, fn = q.get_nowait()
        except queue.Empty:
            break
        try:
            fn(base, bucket)
        except Exception:
            pass


# ── Report ────────────────────────────────────────────────────────────────────

G = "\033[92m"; R = "\033[91m"; Y = "\033[93m"; C = "\033[96m"; B = "\033[1m"; X = "\033[0m"

def pct(lats, p):
    s = sorted(lats)
    return s[min(int(len(s) * p / 100), len(s) - 1)] * 1000


def print_report(bucket: Bucket, elapsed: float, workers: int):
    by_s = bucket.by_scenario()
    total  = sum(len(v) for v in by_s.values())
    errors = sum(1 for v in by_s.values() for r in v if not r.ok)

    print(f"\n{B}{'='*70}{X}")
    print(f"{B}  PDFCraft Stress Test — Results{X}")
    print(f"{'='*70}")
    print(f"  Duration  : {elapsed:.1f}s      Workers : {workers}")
    print(f"  Requests  : {total}          RPS     : {total/elapsed:.1f}")
    ec = G if errors == 0 else (Y if errors / total < 0.05 else R)
    print(f"  Failures  : {ec}{errors}{X} ({errors/total*100:.1f}%)")

    print(f"\n  {'Scenario':<22} {'N':>5} {'OK%':>6} {'p50':>7} {'p95':>7} {'p99':>7} {'max':>7}")
    print(f"  {'-'*22} {'-'*5} {'-'*6} {'-'*7} {'-'*7} {'-'*7} {'-'*7}")

    # Iterate every label actually recorded, not just the top-level scenario
    # registry names — a few scenarios (upload+merge, threat-detect, burst)
    # record their Results under more granular sub-labels internally (e.g.
    # "upload"/"merge"/"download"), so keying off SCENARIOS alone silently
    # dropped those rows from this table even though the data was captured
    # (it still counted toward the total and, for threat-block, the security
    # summary below — just invisible here).
    registry_names = [s[0] for s in SCENARIOS]
    other_names    = sorted(n for n in by_s if n not in registry_names)
    for name in registry_names + other_names:
        results = by_s.get(name)
        if not results:
            continue
        lats   = [r.latency for r in results]
        ok_pct = sum(1 for r in results if r.ok) / len(results) * 100
        color  = G if ok_pct >= 95 else (Y if ok_pct >= 80 else R)
        print(
            f"  {name:<22} {len(results):>5} "
            f"{color}{ok_pct:>5.1f}%{X} "
            f"{pct(lats,50):>7.0f} {pct(lats,95):>7.0f} {pct(lats,99):>7.0f} {max(lats)*1000:>7.0f}"
        )

    # Security summary
    SECURITY_SCENARIOS = {
        "threat-block":   "Malicious file blocked (422/429)",
        "path-traversal": "Path traversal rejected",
        "invalid-pdf":    "Invalid PDF rejected (4xx)",
        "bad-ids":        "Bad UUIDs rejected (4xx)",
        "oversized-json": "Oversized payload rejected",
    }
    print(f"\n  {C}Security:{X}")
    for key, label in SECURITY_SCENARIOS.items():
        results = by_s.get(key, [])
        if not results:
            print(f"    {label:<40} {Y}not run{X}")
            continue
        ok_pct = sum(1 for r in results if r.ok) / len(results) * 100
        icon   = f"{G}PASS{X}" if ok_pct >= 95 else (f"{Y}WARN{X}" if ok_pct >= 80 else f"{R}FAIL{X}")
        print(f"    {label:<40} {icon}  ({ok_pct:.0f}%)")

    # Failures detail
    failures = [(r.scenario, r.status, r.note) for v in by_s.values() for r in v if not r.ok]
    if failures:
        print(f"\n  {R}Failures (first 10):{X}")
        seen = set()
        for name, status, note in failures[:20]:
            key = (name, status)
            if key not in seen:
                seen.add(key)
                print(f"    [{name}] HTTP {status} {note}")

    # Verdict
    overall = total > 0 and errors / total < 0.05
    verdict = f"{G}{B}PASS{X}" if overall else f"{R}{B}FAIL{X}"
    print(f"\n  Verdict: {verdict}")
    print(f"{'='*70}\n")


# ── Main ──────────────────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(description="PDFCraft stress test")
    parser.add_argument("--url",     default="http://localhost:5000")
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--rounds",  type=int, default=3)
    args = parser.parse_args()
    base = args.url.rstrip("/")

    print(f"\n{B}PDFCraft Stress Test{X} -> {base}")
    print("Checking server... ", end="", flush=True)
    try:
        r = requests.get(f"{base}/api/health", timeout=5)
        print(f"{G}online{X} (HTTP {r.status_code})" if r.ok else f"{Y}HTTP {r.status_code}{X}")
    except Exception as exc:
        print(f"{R}OFFLINE - {exc}{X}")
        print("Start the Flask server:  python backend/app.py")
        return

    q: queue.Queue = queue.Queue()
    for _ in range(args.rounds):
        for item in SCENARIOS:
            q.put(item)

    print(f"Workers: {args.workers}   Scenarios: {len(SCENARIOS)}   "
          f"Rounds: {args.rounds}   Queue: {q.qsize()} tasks")
    print("Running... (Ctrl+C to abort)\n")

    bucket = Bucket()
    stop   = threading.Event()
    t0     = time.perf_counter()

    threads = [
        threading.Thread(target=worker, args=(base, bucket, stop, q), daemon=True)
        for _ in range(args.workers)
    ]
    for t in threads:
        t.start()

    try:
        for t in threads:
            t.join(timeout=300)
    except KeyboardInterrupt:
        stop.set()
        print("\nAborted by user.")

    print_report(bucket, time.perf_counter() - t0, args.workers)


if __name__ == "__main__":
    main()
