"""Signed-in traffic for load tests: access tokens for the QA shopper accounts, refreshed while the test runs.

Signs in with Cognito SRP (the same flow as the website, no browser needed) and renews each access token every
20 minutes with its refresh token, because customer access tokens expire after 30 minutes. If a renewal fails the
account signs in again; if that fails too, the account is left out until the next round.

Accounts come from the environment: QA_USER_SHOPPER1..9 / QA_PASS_SHOPPER1..9 (any that are set).
Pool and client: SOAK_USER_POOL_ID / SOAK_CLIENT_ID (staging defaults; both are public values).
"""
import os
import random
import time

import gevent
from pycognito import Cognito

STAGING_POOL = "ap-south-1_q4nFh90v3"
STAGING_CLIENT = "18jvihers6mm38cifr5iioa5f0"
REFRESH_EVERY_S = 20 * 60


class TokenPool:
    def __init__(self, accounts, pool_id, client_id):
        self.pool_id, self.client_id = pool_id, client_id
        self.accounts = accounts  # [(email, password)]
        self.sessions = {}  # email -> Cognito
        self.tokens = {}  # email -> access token
        self.events = []  # (time, message) for the report

    @classmethod
    def from_env(cls):
        accounts = []
        for n in range(1, 10):
            u, p = os.environ.get(f"QA_USER_SHOPPER{n}"), os.environ.get(f"QA_PASS_SHOPPER{n}")
            if u and p:
                accounts.append((u, p))
        return cls(accounts, os.environ.get("SOAK_USER_POOL_ID", STAGING_POOL), os.environ.get("SOAK_CLIENT_ID", STAGING_CLIENT))

    def _sign_in(self, email, password):
        c = Cognito(self.pool_id, self.client_id, username=email, user_pool_region=self.pool_id.split("_")[0])
        c.authenticate(password=password)
        self.sessions[email] = c
        self.tokens[email] = c.access_token

    def start(self):
        for email, password in self.accounts:
            try:
                self._sign_in(email, password)
            except Exception as e:  # noqa: BLE001 - a bad account must not stop the test
                self.events.append((time.time(), f"sign-in failed for {email}: {type(e).__name__}"))
        if self.accounts:
            gevent.spawn(self._refresh_loop)
        return self

    def _refresh_loop(self):
        while True:
            gevent.sleep(REFRESH_EVERY_S)
            for email, password in self.accounts:
                try:
                    c = self.sessions[email]
                    c.renew_access_token()
                    self.tokens[email] = c.access_token
                except Exception:  # noqa: BLE001
                    try:
                        self._sign_in(email, password)
                        self.events.append((time.time(), f"refresh failed for {email}; signed in again"))
                    except Exception as e:  # noqa: BLE001
                        self.tokens.pop(email, None)
                        self.events.append((time.time(), f"refresh and sign-in failed for {email}: {type(e).__name__}"))

    def token(self):
        return random.choice(list(self.tokens.values())) if self.tokens else None
