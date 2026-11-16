# Ad-hoc DNS records

`infrastructure/dns` manages DNS records that are **not** part of an environment's stack: a domain-verification TXT, a partner's MX, a delegation (NS) to another account's zone, an A/AAAA/CNAME for a service run elsewhere, a CAA policy, and so on. It works on hosted zones that already exist (create them with the [bootstrap](deployment.md#2-bootstrap-once-per-aws-account), `hosted_zone_names`), manages exactly the records you list, and touches nothing else in the zone.

It has its **own state file** (`rootslocker/dns/terraform.tfstate` in the account's state bucket, see [terraform-state.md](terraform-state.md)), so it can be applied on its own and never interferes with an environment's deploy. Run it in the AWS account that owns the zone.

## Add or change records

1. Edit `infrastructure/dns/records.auto.tfvars` (committed; it holds no secrets). `records.auto.tfvars.example` shows every type.
2. Plan, read it, apply:
   ```bash
   cd infrastructure/dns
   cp backend.hcl.example backend.hcl        # first time only: fill in the account id
   terraform init -backend-config=backend.hcl
   terraform plan
   terraform apply
   ```

Each entry is one name and type:

| Field | Meaning |
|---|---|
| `zone` | the hosted zone's name, e.g. `rootslocker.com` (lowercase, no trailing dot) |
| `name` | `"@"` for the apex, a name relative to the zone (`www`, `_dmarc`, `*.app`), or an absolute name ending in a dot |
| `type` | A, AAAA, CAA, CNAME, DS, HTTPS, MX, NAPTR, NS, PTR, SPF, SRV, SSHFP, SVCB, TLSA, TXT |
| `ttl` | seconds, default 300 (ignored for alias records) |
| `values` | the values, one string each: `"10 mail.example.com"` (MX), `"v=spf1 -all"` (TXT), `"0 issue \"amazon.com\""` (CAA) |
| `alias` | instead of `values`, for an A, AAAA or CNAME alias to an AWS resource: `{ name = "...", zone_id = "...", evaluate_target_health = false }` |
| `allow_overwrite` | `true` to take over a record that already exists in the zone instead of failing |

Several values of one record (two MX hosts, two TXT strings) go in the same entry's `values` list; the same zone, name and type may appear only once. TXT text can be plain; split text over 255 characters into several strings.

Terraform checks the entries before planning and refuses: an unknown type, a zone name that is not a lowercase domain, an entry with both or neither of `values` and `alias`, an alias on a type other than A, AAAA or CNAME, a duplicate, and **the zone's apex NS record** (Route 53 owns it; changing it breaks the zone). Delegating a subdomain (`name = "dev"`, `type = "NS"`) is allowed.

## Things to know

- **Removing an entry deletes that record.** Always read the plan.
- **A record that already exists** makes `apply` fail ("already exists"). Either set `allow_overwrite = true` on that entry, or import it so Terraform manages it as it is:
  `terraform import 'aws_route53_record.this["rootslocker.com|status|A"]' <zone id>_status.rootslocker.com_A`
- **Two zones with the same name** in the account (or a private zone) cannot be found by name: give the id in `zone_ids = { "rootslocker.com" = "Z0123…" }` (in `records.auto.tfvars` or a `-var`).
- Several zones can be managed together: each entry names its own `zone`.
- Records owned by another stack (an environment's web, api and mail records, the SES records) must **not** be listed here; two stacks owning the same record fight over it.
- The `records` output lists everything this stack manages.
