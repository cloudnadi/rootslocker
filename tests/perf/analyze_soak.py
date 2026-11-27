"""Merge soak-test histograms from one or more runners and judge the run.

    python3 analyze_soak.py --ramp-minutes 10 runner-*/histogram.json

Prints a Markdown report (also appended to $GITHUB_STEP_SUMMARY when set) and exits 1 when the run fails.

Pass criteria (after the ramp-up):
  1. Errors (connection failures, timeouts, HTTP 5xx and any other non-2xx/3xx response) below 1% in every
     15-minute window.
  2. No sustained slow-down: p95 of the last 60 minutes at most 20% (and at most 100 ms) above the first 60 minutes.
  3. No HTTP 5xx bursts: no single minute with more than 1% 5xx.
HTTP 429 is reported separately: it means the WAF or the app throttled the test, not that the service failed.
Percentiles come from fixed buckets, interpolated within a bucket, so treat them as accurate to roughly a bucket.
"""
import argparse
import datetime as dt
import json
import os
import sys


def load(paths):
    edges, minutes, events = None, {}, []
    for p in paths:
        d = json.load(open(p))
        if edges is None:
            edges = d["edges"]
        elif edges != d["edges"]:
            raise SystemExit(f"{p}: different bucket edges; runners must use the same locustfile")
        for k, v in d["minutes"].items():
            m = minutes.setdefault(int(k), {"n": 0, "fail": 0, "s429": 0, "s5xx": 0, "b": [0] * (len(edges) + 1)})
            for f in ("n", "fail", "s429", "s5xx"):
                m[f] += v[f]
            m["b"] = [a + b for a, b in zip(m["b"], v["b"])]
        events += [(t, f"{os.path.basename(os.path.dirname(p)) or p}: {msg}") for t, msg in d.get("events", [])]
    return edges or [], minutes, sorted(events)


def merge(rows, width):
    out = {"n": 0, "fail": 0, "s429": 0, "s5xx": 0, "b": [0] * width}
    for r in rows:
        for f in ("n", "fail", "s429", "s5xx"):
            out[f] += r[f]
        out["b"] = [a + b for a, b in zip(out["b"], r["b"])]
    return out


def pct(buckets, edges, q):
    total = sum(buckets)
    if not total:
        return None
    target, seen = q * total, 0
    for i, c in enumerate(buckets):
        if seen + c >= target and c:
            lo = edges[i - 1] if i > 0 else 0
            hi = edges[i] if i < len(edges) else edges[-1] * 2
            return lo + (hi - lo) * (target - seen) / c
        seen += c
    return float(edges[-1])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="+")
    ap.add_argument("--ramp-minutes", type=int, default=10)
    ap.add_argument("--window-minutes", type=int, default=15)
    a = ap.parse_args()
    edges, minutes, events = load(a.files)
    if not minutes:
        print("No data: no runner produced a histogram.")
        return 1
    width = len(edges) + 1
    keys = sorted(minutes)
    start = keys[0] + a.ramp_minutes * 60
    steady = [k for k in keys if k >= start]
    if not steady:
        print("Run shorter than the ramp-up; nothing to judge.")
        return 1
    lines, failures = [], []
    t = lambda k: dt.datetime.fromtimestamp(k, dt.timezone(dt.timedelta(hours=9))).strftime("%H:%M")
    every = merge([minutes[k] for k in keys], width)
    lines += ["# Soak test report", "",
              f"Runners: {len(a.files)} · {t(keys[0])}–{t(keys[-1] + 60)} JST ({(keys[-1] + 60 - keys[0]) // 60} min, of which {a.ramp_minutes} ramp-up)",
              f"Requests: {every['n']:,} · errors {every['fail']:,} ({every['fail'] / max(every['n'], 1):.2%}) · HTTP 5xx {every['s5xx']:,} · HTTP 429 {every['s429']:,}", "",
              f"| Window (JST) | Requests | Req/s | Errors | 5xx | 429 | p50 ms | p95 ms | p99 ms |", "|---|---|---|---|---|---|---|---|---|"]
    w = a.window_minutes * 60
    for ws in range(start, steady[-1] + 60, w):
        rows = [minutes[k] for k in steady if ws <= k < ws + w]
        if not rows:
            continue
        m = merge(rows, width)
        span = min(w, steady[-1] + 60 - ws)
        err = m["fail"] / max(m["n"], 1)
        p50, p95, p99 = (pct(m["b"], edges, q) for q in (0.5, 0.95, 0.99))
        lines.append(f"| {t(ws)}–{t(ws + span)} | {m['n']:,} | {m['n'] / span:.1f} | {err:.2%} | {m['s5xx']} | {m['s429']} | {p50:.0f} | {p95:.0f} | {p99:.0f} |")
        if err >= 0.01:
            failures.append(f"errors {err:.2%} in {t(ws)}–{t(ws + span)} (limit 1%)")
    burst = [k for k in steady if minutes[k]["s5xx"] > 0.01 * max(minutes[k]["n"], 1)]
    if burst:
        failures.append(f"HTTP 5xx above 1% in {len(burst)} minute(s), first at {t(burst[0])}")
    hour = 60 * 60
    first = merge([minutes[k] for k in steady if k < steady[0] + hour], width)
    last = merge([minutes[k] for k in steady if k >= steady[-1] + 60 - hour], width)
    p95a, p95b = pct(first["b"], edges, 0.95), pct(last["b"], edges, 0.95)
    lines += ["", f"p95 first hour {p95a:.0f} ms, last hour {p95b:.0f} ms ({(p95b / p95a - 1) if p95a else 0:+.0%})."]
    if (steady[-1] - steady[0]) >= 2 * hour and p95a and p95b > 1.2 * p95a and p95b - p95a > 100:
        failures.append(f"p95 drifted from {p95a:.0f} ms to {p95b:.0f} ms (limit +20% and +100 ms)")
    if every["s429"]:
        lines.append(f"Note: {every['s429']:,} HTTP 429 responses — the test was throttled (WAF per-IP limit or app limit). Use fewer users per runner.")
    if events:
        lines += ["", "Sign-in events:"] + [f"- {t(int(x))} {msg}" for x, msg in events]
    lines += ["", "**Result: " + ("FAIL** — " + "; ".join(failures) if failures else "PASS**"),
              "", "Also check CloudWatch for the same window: Lambda throttles and errors, DynamoDB throttled requests, API Gateway 5xx, and whether Lambda duration or memory grows over the run."]
    report = "\n".join(lines)
    print(report)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as f:
            f.write(report + "\n")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
