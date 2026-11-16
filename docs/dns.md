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
| `name` | the record name, in any of these forms: the zone apex as `"@"`, `"@.rootslocker.com"` or the zone name itself; a name relative to the zone (`www`, `_dmarc`, `*.app`); a full name already inside the zone (`www.rootslocker.com`); or an absolute name ending in a dot. They all give the same result: `"@"` and `"rootslocker.com"` are one record, and the zone name is never added twice |
| `type` | A, AAAA, CAA, CNAME, DS, HTTPS, MX, NAPTR, NS, PTR, SPF, SRV, SSHFP, SVCB, TLSA, TXT |
| `ttl` | seconds, default 300 (ignored for alias records) |
| `values` | the values, one string each: `"10 mail.example.com"` (MX), `"v=spf1 -all"` (TXT), `"0 issue \"amazon.com\""` (CAA) |
| `alias` | instead of `values`, for an A, AAAA or CNAME alias to an AWS resource: `{ name = "...", zone_id = "...", evaluate_target_health = false }` |
| `allow_overwrite` | `true` to take over a record that already exists in the zone instead of failing |

Several values of one record (two MX hosts, two TXT strings) go in the same entry's `values` list; the same record (same zone, full name and type, however the name is written) may appear only once. TXT text can be plain; split text over 255 characters into several strings.

Terraform checks the entries before planning and refuses: an unknown type, a zone name that is not a lowercase domain, an entry with both or neither of `values` and `alias`, an alias on a type other than A, AAAA or CNAME, a duplicate, and **the zone's apex NS record** (Route 53 owns it; changing it breaks the zone), however the apex is written. Delegating a subdomain (`name = "dev"`, `type = "NS"`) is allowed.

## Things to know

- **Removing an entry deletes that record.** Always read the plan.
- **A record that already exists** makes `apply` fail ("already exists"). Either set `allow_overwrite = true` on that entry, or import it so Terraform manages it as it is:
  `terraform import 'aws_route53_record.this["rootslocker.com|status|A"]' <zone id>_status.rootslocker.com_A`
- **Two zones with the same name** in the account (or a private zone) cannot be found by name: give the id in `zone_ids = { "rootslocker.com" = "Z0123…" }` (in `records.auto.tfvars` or a `-var`).
- Several zones can be managed together: each entry names its own `zone`.
- Records owned by another stack (an environment's web, api and mail records, the SES records) must **not** be listed here; two stacks owning the same record fight over it.
- The `records` output lists everything this stack manages.

## DNSSEC (optional, production first)

DNSSEC signs a zone's answers so validating resolvers can detect forged records. The bootstrap can set it up for the zones it creates; it is **off by default** (`dnssec_zone_names = []`). The risk to respect: once the DS record is published at the registrar, a wrong or missing key makes the domain **fail to resolve** for validating resolvers (Google, Cloudflare, many ISPs). Enable it for production after launch, when the DNS records are final. Dev and staging can stay unsigned. The dev and staging subdomains delegated to another account are fine under a signed parent as long as no DS record is published for them.

What it creates (per zone): an asymmetric ECC KMS key **in us-east-1** (Route 53 requires that region) whose key policy lets only Route 53 sign, a key-signing key, and the zone's signing switch. The KMS key and the signing resources have `prevent_destroy`.

**Turn it on**

1. Add the zone (it must also be in `hosted_zone_names`) and apply the bootstrap in the account that owns the zone:
   ```bash
   terraform apply -var 'environments=["production"]' \
     -var 'hosted_zone_names=["rootslocker.com"]' \
     -var 'dnssec_zone_names=["rootslocker.com"]'
   ```
2. Check the zone signs correctly **before** touching the registrar:
   ```bash
   aws route53 get-dnssec --hosted-zone-id <zone id>          # ServeSignature should be SIGNING
   dig +dnssec DNSKEY rootslocker.com @<one of the zone's name servers>
   ```
3. Read the DS values from the bootstrap output `dnssec_ds_records` and publish them at the registrar. For a domain registered with Route 53 Domains (the API is in us-east-1):
   ```bash
   aws route53domains associate-delegation-signer-to-domain --region us-east-1 --domain-name rootslocker.com \
     --signing-attributes Algorithm=13,Flags=257,PublicKey=<public_key from the output>
   ```
   At another registrar, enter the key tag, algorithm 13 (ECDSAP256SHA256), digest type 2 (SHA-256) and the digest.
4. Wait for the registrar's DS TTL, then check it validates: `delv rootslocker.com SOA @1.1.1.1` (look for "fully validated") or an online checker such as dnsviz.net. Do the mail and web checks from the production checklist again.
5. Add a CloudWatch alarm (in **us-east-1**, namespace `AWS/Route53`, dimension `HostedZoneId`) on `DNSSECInternalFailure` and `DNSSECKeySigningKeysNeedingAction`, so a signing problem pages someone before users notice.

**Turn it off, in this order** (the other order causes the outage): remove the DS record at the registrar, wait for its TTL, then remove the zone from `dnssec_zone_names` and the `prevent_destroy` lines, and apply. Never delete the KMS key while a DS record is published.

**Do not** move the domain to another DNS provider, rotate keys or change the zone's name servers while a DS record is published without a plan: remove the DS record first.
