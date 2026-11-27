#!/usr/bin/env bash
# Runs ON the soak-test instance (started by soak-ec2.sh through user data). Installs Locust, waits until the
# instance's Elastic IP is attached (the WAF exemption is for that IP only), reads the QA accounts from SSM Parameter
# Store, runs the soak, uploads results to S3 every 15 minutes and at the end, then shuts down (which terminates the
# instance). Settings come from /etc/soak.env, written by the user data.
set -euo pipefail
# shellcheck disable=SC1091
source "${SOAK_ENV_FILE:-/etc/soak.env}" # BUCKET REGION RUN_ID USERS DURATION RAMP EXPECTED_IP PARAM_PREFIX
export AWS_DEFAULT_REGION="$REGION"
KIT=${SOAK_KIT:-/opt/soak}
OUT="$KIT/out"
DEST="s3://$BUCKET/results/$RUN_ID"
mkdir -p "$OUT"
log() { echo "$(date -u +%FT%TZ) $*" | tee -a "$OUT/run.log"; }
upload() {
  cp /var/log/cloud-init-output.log "$OUT/" 2>/dev/null || true
  aws s3 sync "$OUT" "$DEST/" --only-show-errors || true
}
report() { "$KIT/.venv/bin/python" "$KIT/analyze_soak.py" --ramp-minutes "$RAMP" "$OUT/histogram.json" > "$OUT/soak-report.md" 2>&1; }
finish() {
  status=$?
  log "finished (exit $status)"
  upload
  shutdown -h now # instance-initiated shutdown terminates the instance
}
trap finish EXIT

log "run $RUN_ID: $USERS users, $DURATION min, ramp $RAMP min"
dnf -y -q install python3.11 python3.11-pip
cd "$KIT"
python3.11 -m venv .venv
.venv/bin/pip install --quiet -r requirements.txt

# QA shopper accounts for the signed-in traffic (optional).
for n in 1 2 3; do
  u=$(aws ssm get-parameter --name "$PARAM_PREFIX/QA_USER_SHOPPER$n" --query Parameter.Value --output text 2>/dev/null || true)
  p=$(aws ssm get-parameter --name "$PARAM_PREFIX/QA_PASS_SHOPPER$n" --with-decryption --query Parameter.Value --output text 2>/dev/null || true)
  if [ -n "$u" ] && [ -n "$p" ]; then export "QA_USER_SHOPPER$n=$u" "QA_PASS_SHOPPER$n=$p"; fi
done
if [ -n "${QA_USER_SHOPPER1:-}" ]; then log "QA accounts loaded"; else log "no QA accounts in $PARAM_PREFIX: anonymous traffic only"; fi

# Do not send a single request before the Elastic IP (the address the WAF exempts) is attached.
imds() { curl -sf -H "X-aws-ec2-metadata-token: $(curl -sf -X PUT http://169.254.169.254/latest/api/token -H 'X-aws-ec2-metadata-token-ttl-seconds: 60')" "http://169.254.169.254/latest/meta-data/$1"; }
ip=""
for _ in $(seq 1 60); do
  ip=$(imds public-ipv4 || true)
  [ "$ip" = "$EXPECTED_IP" ] && break
  sleep 5
done
if [ "$ip" != "$EXPECTED_IP" ]; then log "Elastic IP $EXPECTED_IP not attached (public IP is '$ip'); not starting"; exit 1; fi
log "sending from $ip"

# Interim report and upload every 15 minutes, so progress can be followed and a lost instance still leaves data.
( while sleep "${SOAK_REPORT_EVERY:-900}"; do report || true; upload; done ) &

rate=$(python3.11 -c "print(f'{$USERS / max($RAMP * 60, 1):.4f}')")
export SOAK_HIST="$OUT/histogram.json"
log "starting Locust (spawn rate $rate users/s)"
.venv/bin/locust -f locustfile.py --headless --users "$USERS" --spawn-rate "$rate" --run-time "${DURATION}m" \
  --stop-timeout 30 --csv "$OUT/soak" --csv-full-history --html "$OUT/soak.html" --only-summary > "$OUT/locust.log" 2>&1 || true
if report; then log "RESULT: PASS"; else log "RESULT: FAIL (see soak-report.md)"; fi
