# Ad-hoc DNS records in Route 53 hosted zones that already exist (see infrastructure/bootstrap for creating the zones).
#
# For records that are not part of an environment's stack: a domain-verification TXT, a partner's MX, a delegation (NS) to
# another account's zone, an A/AAAA/CNAME for a service run elsewhere, a CAA policy, and so on. List them in
# records.auto.tfvars; this stack creates, changes and removes exactly those records and nothing else.
# Own state file (rootslocker/dns/terraform.tfstate) in the account's state bucket, so it can be applied on its own.
terraform {
  required_version = ">= 1.11" # S3 native state locking (use_lockfile) is stable from 1.11
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.71"
    }
  }
  # Partial backend config: bucket, region and lock table come from backend.hcl (see backend.hcl.example).
  backend "s3" {
    key     = "rootslocker/dns/terraform.tfstate"
    encrypt = true
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "rootslocker", Stack = "dns" }
  }
}

variable "region" {
  type        = string
  default     = "ap-south-1"
  description = "Region of the Terraform state and API calls. Route 53 itself is global."
}

variable "zone_ids" {
  type        = map(string)
  default     = {}
  description = "Hosted zone id by zone name, for a zone that cannot be found by name (for example two zones share a name). Zones not listed here are looked up by name among public zones."
}

variable "records" {
  description = <<-EOT
    The records to manage. One entry per name and type.
      zone     the hosted zone's name, e.g. "rootslocker.com" (the zone must exist in this AWS account)
      name     the record name, in any of these forms: "@" (or "@.rootslocker.com", or the zone name itself) for the zone apex;
               a name relative to the zone ("www", "_dmarc", "*.app"); a full name already inside the zone ("www.rootslocker.com");
               or an absolute name ending in a dot
      type     A, AAAA, CAA, CNAME, DS, HTTPS, MX, NAPTR, NS, PTR, SPF, SRV, SSHFP, SVCB, TLSA or TXT
      ttl      seconds, default 300 (ignored for alias records)
      values   the record values, e.g. ["10 mail.example.com"] for MX, ["v=spf1 -all"] for TXT, ["0 issue \"letsencrypt.org\""] for CAA
      alias    instead of values, for an A, AAAA or CNAME alias to an AWS resource: { name = "...", zone_id = "...", evaluate_target_health = false }
      allow_overwrite  true to take over a record that already exists in the zone instead of failing
  EOT
  type = list(object({
    zone            = string
    name            = string
    type            = string
    ttl             = optional(number, 300)
    values          = optional(list(string), [])
    alias           = optional(object({ name = string, zone_id = string, evaluate_target_health = optional(bool, false) }))
    allow_overwrite = optional(bool, false)
  }))
  default = []

  validation {
    condition     = alltrue([for r in var.records : contains(["A", "AAAA", "CAA", "CNAME", "DS", "HTTPS", "MX", "NAPTR", "NS", "PTR", "SPF", "SRV", "SSHFP", "SVCB", "TLSA", "TXT"], r.type)])
    error_message = "type must be one of A, AAAA, CAA, CNAME, DS, HTTPS, MX, NAPTR, NS, PTR, SPF, SRV, SSHFP, SVCB, TLSA, TXT (SOA is managed by Route 53 and the apex NS is never changed here)."
  }
  validation {
    condition     = alltrue([for r in var.records : can(regex("^([a-z0-9]([a-z0-9-]*[a-z0-9])?\\.)+[a-z]{2,}$", r.zone))])
    error_message = "zone must be a lowercase domain name without a trailing dot, for example rootslocker.com."
  }
  validation {
    condition     = alltrue([for r in var.records : can(regex("^[A-Za-z0-9_*.-]+$", r.name)) || r.name == "@" || r.name == "@.${r.zone}"])
    error_message = "name must be \"@\" or \"@.<zone>\" (the zone apex), or a record name such as www, _dmarc, *.app, a full name inside the zone, or an absolute name ending in a dot."
  }
  validation {
    condition     = alltrue([for r in var.records : !(r.type == "NS" && contains(["@", "@.${r.zone}", r.zone, "${r.zone}."], r.name))])
    error_message = "Do not manage the apex NS record: Route 53 owns it and changing it breaks the zone. Delegating a subdomain (name = \"dev\", type = \"NS\") is fine."
  }
  validation {
    condition     = alltrue([for r in var.records : (r.alias == null ? length(r.values) > 0 : length(r.values) == 0)])
    error_message = "Each record needs either values or an alias, not both and not neither."
  }
  validation {
    condition     = alltrue([for r in var.records : r.alias == null || contains(["A", "AAAA", "CNAME"], r.type)])
    error_message = "An alias record must be of type A, AAAA or CNAME."
  }
  validation {
    condition     = alltrue([for r in var.records : r.ttl >= 0 && r.ttl <= 2147483647])
    error_message = "ttl must be between 0 and 2147483647 seconds."
  }
  validation {
    # "@", "@.zone" and "zone" are the same record, as are "www" and "www.zone": compare the full names.
    condition     = length(distinct([for r in var.records : "${contains(["@", "@.${r.zone}", r.zone, "${r.zone}."], r.name) ? r.zone : (endswith(r.name, ".") ? trimsuffix(r.name, ".") : (endswith(r.name, ".${r.zone}") ? r.name : "${r.name}.${r.zone}"))}|${r.type}"])) == length(var.records)
    error_message = "The same record appears twice (same zone, same full name, same type; \"@\", \"@.zone\" and the zone name are all the apex). Merge them into one entry with all the values in its values list, for example two TXT strings at the apex."
  }
}

locals {
  # The record's full name: the apex ("@", "@.zone", "zone"), an absolute name (trailing dot), a name already inside the zone,
  # or a name relative to the zone.
  full_name = {
    for r in var.records : "${r.zone}|${r.name}|${r.type}" => (
      contains(["@", "@.${r.zone}", r.zone, "${r.zone}."], r.name) ? r.zone : (
        endswith(r.name, ".") ? trimsuffix(r.name, ".") : (endswith(r.name, ".${r.zone}") ? r.name : "${r.name}.${r.zone}")
      )
    )
  }
  # Stable key per record as written (zone, name, type): adding or removing one never renumbers the others, and the keys never
  # change if the naming rules do. The same record written two ways ("@" and "rootslocker.com") is refused by the validation above.
  keyed      = { for r in var.records : "${r.zone}|${r.name}|${r.type}" => r }
  fqdn       = local.full_name
  zone_names = toset([for r in var.records : r.zone])
}

# Zones given by id are not looked up.
data "aws_route53_zone" "zone" {
  for_each     = { for z in local.zone_names : z => z if !contains(keys(var.zone_ids), z) }
  name         = each.value
  private_zone = false
}

locals {
  zone_id = { for z in local.zone_names : z => try(var.zone_ids[z], data.aws_route53_zone.zone[z].zone_id) }
}

resource "aws_route53_record" "this" {
  for_each        = local.keyed
  zone_id         = local.zone_id[each.value.zone]
  name            = local.fqdn[each.key]
  type            = each.value.type
  ttl             = each.value.alias == null ? each.value.ttl : null
  records         = each.value.alias == null ? each.value.values : null
  allow_overwrite = each.value.allow_overwrite

  dynamic "alias" {
    for_each = each.value.alias == null ? [] : [each.value.alias]
    content {
      name                   = alias.value.name
      zone_id                = alias.value.zone_id
      evaluate_target_health = alias.value.evaluate_target_health
    }
  }
}

output "records" {
  description = "Every record managed here, for review."
  value = {
    for k, r in aws_route53_record.this : r.fqdn => {
      type   = r.type
      ttl    = r.ttl
      values = r.records
      alias  = r.alias
    }...
  }
}
