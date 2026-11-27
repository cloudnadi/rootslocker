# Soak test from one EC2 instance

The 4-hour soak (PERF-EN-001) from a single small instance instead of GitHub Actions: about **$0.15 a run**
(t4g.small ≈ $0.02/h plus ≈ $0.005/h for the public IP, for about 5 hours), against roughly 2,600 Actions minutes.
Same traffic and same pass/fail report as the workflow (`../README.md`).

All traffic comes from one IP, and the WAF allows only 600 requests per IP per 5 minutes on `/public/*`, so for the
test the staging WAF exempts that one IP from its rate limits (`load_test_cidrs`). AWS's managed rule groups (common
attacks, bad inputs, IP reputation) still apply. Production ignores the setting.

## What you need

- AWS CLI v2, signed in to the **staging account**, allowed to create an S3 bucket, an IAM role and instance
  profile, a security group, an Elastic IP, SSM parameters and EC2 instances.
- Access to set Terraform variables for staging (the `TF_VARS` GitHub variable) and run the deploy.

## Run it

**1. Prepare (once).** Creates the results bucket, the instance role (Session Manager, read its own secrets and kit,
write results), a security group with no inbound rules and HTTPS-only outbound, and an Elastic IP. It also stores
the QA accounts as SSM parameters (passwords as SecureString) when they are set in your shell:

```bash
export QA_USER_SHOPPER1=qa_shopper1@rootslocker.com QA_PASS_SHOPPER1='…'   # and 2, 3
tests/perf/ec2/soak-ec2.sh prepare
```

It prints the Elastic IP, for example `203.0.113.10`.

**2. Exempt that IP in the staging WAF.** Add to staging's `TF_VARS`:

```hcl
load_test_cidrs = ["203.0.113.10/32"]
```

and deploy staging (or `terraform apply` in `infrastructure/envs/staging`). Only the WAF changes.

**3. Start.** Uploads `tests/perf` to the bucket, launches the instance and attaches the Elastic IP:

```bash
tests/perf/ec2/soak-ec2.sh start            # 100 users, 240 min, 10 min ramp-up
tests/perf/ec2/soak-ec2.sh start 20 20 2    # a 20-minute trial first is a good idea
```

The instance sends nothing until it sees the Elastic IP as its own address, then runs the test, uploads results
every 15 minutes and at the end, and **terminates itself**. A safety shutdown fires an hour after the planned end.

**4. Follow it.**

```bash
tests/perf/ec2/soak-ec2.sh status           # instance state, last log lines, latest interim report
aws ssm start-session --target i-… --region ap-south-1   # live: sudo tail -f /opt/soak/out/run.log
```

**5. Results.**

```bash
tests/perf/ec2/soak-ec2.sh fetch            # downloads to soak-results/<run>/ and prints the report
```

`soak-report.md` has the 15-minute windows and the PASS/FAIL line; `soak.html` is Locust's report. Also check
CloudWatch for the run's window: Lambda throttles and errors, DynamoDB throttled requests, API Gateway 5xx, and
whether Lambda duration or memory grows over the hours.

**6. Clean up, and put the WAF back.**

```bash
tests/perf/ec2/soak-ec2.sh cleanup          # terminate if still running, release the Elastic IP
tests/perf/ec2/soak-ec2.sh cleanup --all    # also delete the role, security group and stored QA secrets
```

Then set `load_test_cidrs = []` for staging and deploy, so the rate limits apply to every IP again. The results
bucket is kept and deletes results after 90 days.

## Notes

- Region and size: `AWS_REGION` (default ap-south-1, next to staging) and `SOAK_INSTANCE_TYPE` (default t4g.small;
  100 users use a fraction of one core). Without a default VPC, set `SOAK_SUBNET_ID` to a public subnet.
- No SSH: the instance has no key pair and no inbound rule; use Session Manager.
- The QA passwords live only in SSM Parameter Store and the instance's memory, never in user data or the bucket.
  If you change the QA passwords, run `prepare` again with the new ones.
- The release of the Elastic IP changes the address next time; repeat step 2 with the new IP.
