#!/usr/bin/env bash
# Soak test from one EC2 instance against staging (PERF-EN-001). Run from the repository root with AWS CLI v2 and
# credentials for the staging account. Step by step in tests/perf/ec2/README.md.
#
#   tests/perf/ec2/soak-ec2.sh prepare            # once: bucket, IAM role, security group, QA secrets, Elastic IP
#   (add the printed IP to load_test_cidrs for staging and terraform apply)
#   tests/perf/ec2/soak-ec2.sh start [users] [minutes] [ramp]   # default 100 users, 240 min, 10 min ramp
#   tests/perf/ec2/soak-ec2.sh status             # instance state and the latest interim report
#   tests/perf/ec2/soak-ec2.sh fetch              # download results of the latest run and print the report
#   tests/perf/ec2/soak-ec2.sh cleanup [--all]    # terminate, release the Elastic IP (--all: also role, SG, secrets)
#
# Settings (environment): AWS_REGION (default ap-south-1), SOAK_INSTANCE_TYPE (default t4g.small),
# SOAK_SUBNET_ID (default: a default-VPC subnet), SOAK_YES=1 to skip the confirmation in start.
set -euo pipefail

NAME=rootslocker-soak
REGION=${AWS_REGION:-ap-south-1}
TYPE=${SOAK_INSTANCE_TYPE:-t4g.small}
PARAM_PREFIX=/rootslocker/soak
KIT_DIR="$(cd "$(dirname "$0")/.." && pwd)"   # tests/perf
aws() { command aws --region "$REGION" "$@"; }
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
BUCKET="$NAME-$ACCOUNT-$REGION"
say() { echo "• $*"; }
die() { echo "✗ $*" >&2; exit 1; }

eip_alloc() { aws ec2 describe-addresses --filters "Name=tag:Name,Values=$NAME" --query 'Addresses[0].AllocationId' --output text; }
eip_ip() { aws ec2 describe-addresses --filters "Name=tag:Name,Values=$NAME" --query 'Addresses[0].PublicIp' --output text; }
running() { aws ec2 describe-instances --filters "Name=tag:Name,Values=$NAME" "Name=instance-state-name,Values=pending,running,stopping" --query 'Reservations[].Instances[].InstanceId' --output text; }
latest_run() { aws s3 cp "s3://$BUCKET/results/LATEST" - 2>/dev/null || die "no run started yet"; }
subnet() {
  if [ -n "${SOAK_SUBNET_ID:-}" ]; then echo "$SOAK_SUBNET_ID"; return; fi
  local s
  s=$(aws ec2 describe-subnets --filters Name=default-for-az,Values=true --query 'Subnets[0].SubnetId' --output text)
  [ "$s" != "None" ] || die "no default VPC subnet; set SOAK_SUBNET_ID to a public subnet"
  echo "$s"
}

prepare() {
  # Results bucket: private, encrypted, results kept 90 days.
  if ! aws s3api head-bucket --bucket "$BUCKET" 2>/dev/null; then
    aws s3api create-bucket --bucket "$BUCKET" --create-bucket-configuration "LocationConstraint=$REGION" >/dev/null
    aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
    aws s3api put-bucket-lifecycle-configuration --bucket "$BUCKET" --lifecycle-configuration '{"Rules":[{"ID":"expire","Status":"Enabled","Filter":{"Prefix":""},"Expiration":{"Days":90}}]}'
    say "created bucket $BUCKET"
  fi

  # QA accounts as SecureStrings (from QA_USER_SHOPPERn / QA_PASS_SHOPPERn if set in this shell).
  for n in 1 2 3; do
    u="QA_USER_SHOPPER$n"; p="QA_PASS_SHOPPER$n"
    if [ -n "${!u:-}" ] && [ -n "${!p:-}" ]; then
      aws ssm put-parameter --name "$PARAM_PREFIX/$u" --type String --value "${!u}" --overwrite >/dev/null
      aws ssm put-parameter --name "$PARAM_PREFIX/$p" --type SecureString --value "${!p}" --overwrite >/dev/null
      say "stored $u in Parameter Store"
    fi
  done
  aws ssm get-parameter --name "$PARAM_PREFIX/QA_USER_SHOPPER1" >/dev/null 2>&1 || say "no QA accounts stored: the soak will be anonymous traffic only (export QA_USER_SHOPPER1.. / QA_PASS_SHOPPER1.. and run prepare again)"

  # Instance role: Session Manager, read its own parameters and kit, write its results. Nothing else.
  if ! command aws iam get-role --role-name "$NAME" >/dev/null 2>&1; then
    command aws iam create-role --role-name "$NAME" --description "RootsLocker soak-test load generator" \
      --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}' >/dev/null
    command aws iam attach-role-policy --role-name "$NAME" --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore
    command aws iam create-instance-profile --instance-profile-name "$NAME" >/dev/null
    command aws iam add-role-to-instance-profile --instance-profile-name "$NAME" --role-name "$NAME"
    say "created IAM role and instance profile $NAME"
  fi
  command aws iam put-role-policy --role-name "$NAME" --policy-name soak --policy-document "$(cat <<JSON
{"Version":"2012-10-17","Statement":[
 {"Effect":"Allow","Action":"ssm:GetParameter","Resource":"arn:aws:ssm:$REGION:$ACCOUNT:parameter$PARAM_PREFIX/*"},
 {"Effect":"Allow","Action":"s3:ListBucket","Resource":"arn:aws:s3:::$BUCKET"},
 {"Effect":"Allow","Action":"s3:GetObject","Resource":"arn:aws:s3:::$BUCKET/kit/*"},
 {"Effect":"Allow","Action":["s3:PutObject","s3:GetObject"],"Resource":"arn:aws:s3:::$BUCKET/results/*"}]}
JSON
)"

  # Security group: no inbound at all (Session Manager needs none); outbound HTTPS only.
  local vpc sg
  vpc=$(aws ec2 describe-subnets --subnet-ids "$(subnet)" --query 'Subnets[0].VpcId' --output text)
  sg=$(aws ec2 describe-security-groups --filters "Name=group-name,Values=$NAME" "Name=vpc-id,Values=$vpc" --query 'SecurityGroups[0].GroupId' --output text)
  if [ "$sg" = "None" ]; then
    sg=$(aws ec2 create-security-group --group-name "$NAME" --description "RootsLocker soak test: outbound HTTPS only" --vpc-id "$vpc" --query GroupId --output text)
    aws ec2 revoke-security-group-egress --group-id "$sg" --ip-permissions '[{"IpProtocol":"-1","IpRanges":[{"CidrIp":"0.0.0.0/0"}]}]' >/dev/null
    aws ec2 authorize-security-group-egress --group-id "$sg" --ip-permissions '[{"IpProtocol":"tcp","FromPort":443,"ToPort":443,"IpRanges":[{"CidrIp":"0.0.0.0/0"}]}]' >/dev/null
    say "created security group $sg"
  fi

  # The fixed address the WAF exempts.
  if [ "$(eip_alloc)" = "None" ]; then
    aws ec2 allocate-address --domain vpc --tag-specifications "ResourceType=elastic-ip,Tags=[{Key=Name,Value=$NAME}]" >/dev/null
    say "allocated an Elastic IP"
  fi
  echo
  echo "Elastic IP: $(eip_ip)"
  echo "Next: set load_test_cidrs = [\"$(eip_ip)/32\"] for staging (TF_VARS), terraform apply, then: $0 start"
}

start() {
  local users=${1:-100} minutes=${2:-240} ramp=${3:-10}
  [ "$minutes" -ge 5 ] && [ "$minutes" -le 600 ] || die "minutes must be 5-600"
  [ -z "$(running)" ] || die "a soak instance is already running ($(running)); use status or cleanup"
  local alloc ip sg sub ami run_id
  alloc=$(eip_alloc); ip=$(eip_ip)
  [ "$alloc" != "None" ] || die "no Elastic IP: run prepare first"
  sub=$(subnet)
  sg=$(aws ec2 describe-security-groups --filters "Name=group-name,Values=$NAME" "Name=vpc-id,Values=$(aws ec2 describe-subnets --subnet-ids "$sub" --query 'Subnets[0].VpcId' --output text)" --query 'SecurityGroups[0].GroupId' --output text)
  [ "$sg" != "None" ] || die "no security group: run prepare first"
  if [ "${SOAK_YES:-}" != 1 ]; then
    echo "About to send $users users for $minutes min (ramp $ramp) from $ip to staging."
    echo "The WAF must exempt $ip/32 (load_test_cidrs for staging), or most requests will be rate limited."
    read -r -p "Is that applied? [y/N] " ok; [ "$ok" = y ] || [ "$ok" = Y ] || die "stopped"
  fi
  run_id=$(date -u +%Y%m%d-%H%M)
  aws s3 sync "$KIT_DIR" "s3://$BUCKET/kit/" --delete --exclude ".venv/*" --exclude "out/*" --exclude "*__pycache__*" --only-show-errors
  echo "$run_id" | aws s3 cp - "s3://$BUCKET/results/LATEST" --only-show-errors
  ami=$(aws ssm get-parameter --name /aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64 --query Parameter.Value --output text)
  local userdata
  userdata=$(cat <<EOF
#!/bin/bash
set -euxo pipefail
shutdown -h +$((minutes + 60))   # safety net: never outlive the test by more than an hour
cat > /etc/soak.env <<ENV
BUCKET=$BUCKET
REGION=$REGION
RUN_ID=$run_id
USERS=$users
DURATION=$minutes
RAMP=$ramp
EXPECTED_IP=$ip
PARAM_PREFIX=$PARAM_PREFIX
ENV
mkdir -p /opt/soak
aws s3 sync s3://$BUCKET/kit/ /opt/soak/ --region $REGION --only-show-errors
bash /opt/soak/ec2/run-soak.sh
EOF
)
  local iid
  iid=$(aws ec2 run-instances --image-id "$ami" --instance-type "$TYPE" --subnet-id "$sub" --security-group-ids "$sg" \
    --iam-instance-profile "Name=$NAME" --instance-initiated-shutdown-behavior terminate \
    --metadata-options HttpTokens=required,HttpEndpoint=enabled \
    --block-device-mappings 'DeviceName=/dev/xvda,Ebs={VolumeSize=8,VolumeType=gp3,Encrypted=true,DeleteOnTermination=true}' \
    --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=$NAME},{Key=RunId,Value=$run_id}]" \
    --user-data "$userdata" --query 'Instances[0].InstanceId' --output text)
  say "launched $iid ($TYPE), run $run_id"
  aws ec2 wait instance-running --instance-ids "$iid"
  aws ec2 associate-address --allocation-id "$alloc" --instance-id "$iid" >/dev/null
  say "attached $ip; the test starts once the instance sees that address"
  say "follow it: $0 status   (interim report every 15 min)   ·   watch live: aws ssm start-session --target $iid --region $REGION, then: sudo tail -f /opt/soak/out/run.log"
  say "results: s3://$BUCKET/results/$run_id/ ; the instance terminates itself when done"
}

status() {
  local run iid
  run=$(latest_run)
  iid=$(running)
  echo "Run $run · instance: ${iid:-none running (finished or not started)}"
  aws s3 cp "s3://$BUCKET/results/$run/run.log" - 2>/dev/null | tail -n 5 || true
  echo
  aws s3 cp "s3://$BUCKET/results/$run/soak-report.md" - 2>/dev/null || echo "(no interim report yet: the first one comes 15 min after the start)"
}

fetch() {
  local run dir
  run=$(latest_run)
  dir="soak-results/$run"
  aws s3 sync "s3://$BUCKET/results/$run/" "$dir/" --only-show-errors
  say "downloaded to $dir (soak.html, soak_stats_history.csv, histogram.json, soak-report.md)"
  [ -f "$dir/soak-report.md" ] && cat "$dir/soak-report.md"
}

cleanup() {
  local iid alloc assoc
  iid=$(running)
  if [ -n "$iid" ]; then
    # shellcheck disable=SC2086
    aws ec2 terminate-instances --instance-ids $iid >/dev/null && say "terminating $iid"
  fi
  alloc=$(eip_alloc)
  if [ "$alloc" != "None" ]; then
    assoc=$(aws ec2 describe-addresses --allocation-ids "$alloc" --query 'Addresses[0].AssociationId' --output text)
    [ "$assoc" = "None" ] || aws ec2 disassociate-address --association-id "$assoc"
    aws ec2 release-address --allocation-id "$alloc" && say "released the Elastic IP"
  fi
  if [ "${1:-}" = "--all" ]; then
    # shellcheck disable=SC2086 # several ids, one per word
    [ -z "$iid" ] || aws ec2 wait instance-terminated --instance-ids $iid
    local sg
    for sg in $(aws ec2 describe-security-groups --filters "Name=group-name,Values=$NAME" --query 'SecurityGroups[].GroupId' --output text); do aws ec2 delete-security-group --group-id "$sg" && say "deleted security group $sg"; done
    if command aws iam get-role --role-name "$NAME" >/dev/null 2>&1; then
      command aws iam remove-role-from-instance-profile --instance-profile-name "$NAME" --role-name "$NAME" || true
      command aws iam delete-instance-profile --instance-profile-name "$NAME" || true
      command aws iam delete-role-policy --role-name "$NAME" --policy-name soak || true
      command aws iam detach-role-policy --role-name "$NAME" --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore || true
      command aws iam delete-role --role-name "$NAME" && say "deleted IAM role $NAME"
    fi
    for n in 1 2 3; do aws ssm delete-parameters --names "$PARAM_PREFIX/QA_USER_SHOPPER$n" "$PARAM_PREFIX/QA_PASS_SHOPPER$n" >/dev/null 2>&1 || true; done
    say "deleted QA secrets; the results bucket $BUCKET is kept (it empties itself after 90 days)"
  fi
  echo "Now empty load_test_cidrs for staging and terraform apply, so the WAF limits apply to every IP again."
}

case "${1:-}" in
  prepare) prepare ;;
  start) shift; start "$@" ;;
  status) status ;;
  fetch) fetch ;;
  cleanup) shift; cleanup "$@" ;;
  *) sed -n '2,15p' "$0"; exit 1 ;;
esac
