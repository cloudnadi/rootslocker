"""RootsLocker load and soak traffic (Locust).

The same mix as the QA load tests of 17-27 Nov 2026: anonymous visitors browsing public pages and calling the public
API those pages call, plus signed-in customers loading /me and /me/dashboard (when QA accounts are given).

Besides Locust's own CSV/HTML, every request is counted in a per-minute histogram written to SOAK_HIST
(default out/histogram.json, rewritten every minute and at the end). Histograms from several runners can be added
together exactly, which is what analyze_soak.py does.

Environment: SOAK_WEB_URL, SOAK_API_URL (staging defaults), QA_USER_SHOPPER1..9 / QA_PASS_SHOPPER1..9, SOAK_HIST,
SOAK_CA_BUNDLE (only behind a TLS-inspecting proxy).
"""
import bisect
import json
import os
import random
import time
from collections import defaultdict

import gevent
from locust import HttpUser, between, events, task

from cognito_tokens import TokenPool

WEB = os.environ.get("SOAK_WEB_URL", "https://stg.rootslocker.com").rstrip("/")
API = os.environ.get("SOAK_API_URL", "https://api.stg.rootslocker.com").rstrip("/")
if "rootslocker.com" in WEB and not WEB.startswith("https://stg."):
    raise SystemExit("This traffic is for staging only (SOAK_WEB_URL must be https://stg.rootslocker.com).")

PAGES = ["/", "/plans-pricing/", "/shipping-calculator/", "/can-i-ship-this/", "/faq/", "/how-it-works/", "/gift-hampers/", "/login/"]
SLUGS = ["terms", "privacy", "shipping-policy"]

# Response-time buckets (ms): upper edges; the last bucket is everything slower.
EDGES = [25, 50, 75, 100, 150, 200, 250, 300, 400, 500, 600, 750, 1000, 1250, 1500, 2000, 3000, 5000, 10000, 30000]
HIST = defaultdict(lambda: {"n": 0, "fail": 0, "s429": 0, "s5xx": 0, "b": [0] * (len(EDGES) + 1)})
HIST_PATH = os.environ.get("SOAK_HIST", "out/histogram.json")
TOKENS = TokenPool.from_env()


def _dump():
    os.makedirs(os.path.dirname(HIST_PATH) or ".", exist_ok=True)
    tmp = HIST_PATH + ".tmp"
    with open(tmp, "w") as f:
        json.dump({"edges": EDGES, "minutes": {str(k): v for k, v in sorted(HIST.items())}, "events": TOKENS.events}, f)
    os.replace(tmp, HIST_PATH)


@events.init.add_listener
def _start(environment, **_):
    TOKENS.start()

    def every_minute():
        while True:
            gevent.sleep(60)
            _dump()

    gevent.spawn(every_minute)


@events.request.add_listener
def _count(request_type, name, response_time, response_length, response=None, exception=None, **_):
    h = HIST[int(time.time() // 60) * 60]
    h["n"] += 1
    h["b"][bisect.bisect_left(EDGES, response_time or 0)] += 1
    code = getattr(response, "status_code", 0) or 0
    if exception:
        h["fail"] += 1
    if code == 429:
        h["s429"] += 1
    elif code >= 500:
        h["s5xx"] += 1


@events.quitting.add_listener
def _final(environment, **_):
    _dump()


class Visitor(HttpUser):
    """A visitor who may be signed in: public pages and API, plus /me and /me/dashboard when QA accounts are set."""
    host = WEB
    wait_time = between(2, 6)

    def on_start(self):
        # Only for running behind a TLS-inspecting proxy (e.g. a corporate network); GitHub runners need nothing.
        if os.environ.get("SOAK_CA_BUNDLE"):
            self.client.verify = os.environ["SOAK_CA_BUNDLE"]

    @task(5)
    def page(self):
        self.client.get(random.choice(PAGES), name="page")

    @task(4)
    def config(self):
        self.client.get(f"{API}/public/config", name="/public/config")

    @task(2)
    def content(self):
        self.client.get(f"{API}/public/content/{random.choice(SLUGS)}", name="/public/content/*")

    @task(2)
    def estimate(self):
        body = {"weightGrams": random.choice([1000, 2000, 5000]), "country": random.choice(["US", "GB", "AE", "AU"])}
        self.client.post(f"{API}/public/shipping-estimate", json=body, name="/public/shipping-estimate")

    @task(1)
    def options(self):
        self.client.get(f"{API}/public/ship-check/options", name="/public/ship-check/options")

    @task(4)
    def me(self):
        t = TOKENS.token()
        if t:
            self.client.get(f"{API}/me", headers={"authorization": f"Bearer {t}"}, name="/me")

    @task(3)
    def dashboard(self):
        t = TOKENS.token()
        if t:
            self.client.get(f"{API}/me/dashboard", headers={"authorization": f"Bearer {t}"}, name="/me/dashboard")

    @task(1)
    def health(self):
        self.client.get(f"{API}/public/health", name="/public/health")
