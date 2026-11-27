# Load and soak tests (staging)

The QA load-test traffic in `locustfile.py`, and a GitHub Actions workflow that runs it for hours: the endurance test
**PERF-EN-001** (100 users for 4 hours) from the QA plan.

The traffic is anonymous visitors on public pages and the public API they call, plus signed-in customers loading
`/me` and `/me/dashboard` with the QA shopper accounts. It only targets staging; the locustfile refuses any other
rootslocker.com site.

## One-time setup

Add six repository secrets (Settings → Secrets and variables → Actions → New repository secret):

| Secret | Value |
| --- | --- |
| `QA_USER_SHOPPER1` / `QA_PASS_SHOPPER1` | qa_shopper1@rootslocker.com and its password |
| `QA_USER_SHOPPER2` / `QA_PASS_SHOPPER2` | qa_shopper2@rootslocker.com and its password |
| `QA_USER_SHOPPER3` / `QA_PASS_SHOPPER3` | qa_shopper3@rootslocker.com and its password |

Without them the test still runs, with anonymous traffic only. If you change these passwords, update the secrets.

## Running it

Actions → **Soak test (staging)** → **Run workflow**:

| Input | Default | Notes |
| --- | --- | --- |
| Total simulated users | 100 | |
| Test length (minutes) | 240 | includes the ramp-up; at most 330 (GitHub stops a job after 6 h) |
| Ramp-up minutes | 10 | left out of the pass/fail judgement |
| Users per runner | 10 | keep at 10 or below (see below) |

Try a short run first, for example 20 users for 20 minutes (2 runners, about 45 runner-minutes), to check the
secrets and the report before spending 4 hours.

When it finishes, the **Report** job shows a table of 15-minute windows (requests, errors, 5xx, 429, p50/p95/p99)
and a PASS or FAIL line in the run summary. The `soak-report` artifact keeps the report; each `soak-runner-N`
artifact keeps that runner's Locust HTML report and CSV history.

## Pass criteria (after the ramp-up)

1. Errors below 1% in every 15-minute window (failed connections, timeouts and non-2xx/3xx responses).
2. No sustained slow-down: p95 of the last hour at most 20% (and 100 ms) above the first hour.
3. No minute with more than 1% HTTP 5xx.

HTTP 429 is listed separately: it means the test was throttled (WAF or app limit), not that the service failed.

Also look at CloudWatch for the run's window, since the test cannot see inside AWS: Lambda throttles and errors,
DynamoDB throttled requests, API Gateway 5xx, and whether Lambda duration or memory grows over the hours.

## Why several runners

The WAF allows 600 requests per IP per 5 minutes to `/public/*`. Ten users on one runner send about 350, so the
workflow gives every 10 users their own runner, and each runner has its own IP. Putting 100 users on one machine
would mostly measure WAF blocks. To use one machine instead, exempt its IP with `load_test_cidrs` (as the EC2
option does).

## Cost

The repository is private, so runner time counts against the organisation's GitHub Actions minutes. A 4-hour,
100-user run uses about 10 runners × 4.5 h ≈ 2,600 minutes.

## Cheaper: one EC2 instance

`tests/perf/ec2/` runs the same soak from a single small instance for about $0.15 a run, with the staging WAF
exempting that instance's IP during the test. Step by step in `tests/perf/ec2/README.md`.

## Running locally

```bash
cd tests/perf
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
export QA_USER_SHOPPER1=… QA_PASS_SHOPPER1=…        # optional, for signed-in traffic
.venv/bin/locust -f locustfile.py --headless -u 10 -r 1 -t 10m --csv out/soak --html out/soak.html
.venv/bin/python analyze_soak.py --ramp-minutes 1 out/histogram.json
```

Behind a TLS-inspecting proxy, set `SOAK_CA_BUNDLE` (and `AWS_CA_BUNDLE`) to the proxy's CA file.
