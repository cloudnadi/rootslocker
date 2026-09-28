# Verified sending domain with DKIM, custom MAIL FROM and a configuration set for
# bounce/complaint tracking. New AWS accounts start in the SES sandbox — request
# production access before launch (see docs/deployment.md).

data "aws_route53_zone" "zone" {
  name = var.hosted_zone_name
}

resource "aws_sesv2_email_identity" "domain" {
  email_identity         = var.mail_domain
  configuration_set_name = aws_sesv2_configuration_set.this.configuration_set_name
}

resource "aws_route53_record" "dkim" {
  count   = 3
  zone_id = data.aws_route53_zone.zone.zone_id
  name    = "${aws_sesv2_email_identity.domain.dkim_signing_attributes[0].tokens[count.index]}._domainkey.${var.mail_domain}"
  type    = "CNAME"
  ttl     = 600
  records = ["${aws_sesv2_email_identity.domain.dkim_signing_attributes[0].tokens[count.index]}.dkim.amazonses.com"]
}

resource "aws_sesv2_email_identity_mail_from_attributes" "this" {
  email_identity         = aws_sesv2_email_identity.domain.email_identity
  mail_from_domain       = "bounce.${var.mail_domain}"
  behavior_on_mx_failure = "USE_DEFAULT_VALUE"
}

resource "aws_route53_record" "mail_from_mx" {
  zone_id = data.aws_route53_zone.zone.zone_id
  name    = "bounce.${var.mail_domain}"
  type    = "MX"
  ttl     = 600
  records = ["10 feedback-smtp.${var.region}.amazonses.com"]
}

resource "aws_route53_record" "mail_from_spf" {
  zone_id = data.aws_route53_zone.zone.zone_id
  name    = "bounce.${var.mail_domain}"
  type    = "TXT"
  ttl     = 600
  records = ["v=spf1 include:amazonses.com ~all"]
}

resource "aws_sesv2_configuration_set" "this" {
  configuration_set_name = var.name
  delivery_options {
    tls_policy = "REQUIRE"
  }
  reputation_options {
    reputation_metrics_enabled = true
  }
  suppression_options {
    suppressed_reasons = ["BOUNCE", "COMPLAINT"]
  }
}

resource "aws_sesv2_configuration_set_event_destination" "cloudwatch" {
  configuration_set_name = aws_sesv2_configuration_set.this.configuration_set_name
  event_destination_name = "cloudwatch"
  event_destination {
    enabled              = true
    matching_event_types = ["BOUNCE", "COMPLAINT", "REJECT", "DELIVERY"]
    cloud_watch_destination {
      dimension_configuration {
        dimension_name          = "event"
        dimension_value_source  = "MESSAGE_TAG"
        default_dimension_value = "notification"
      }
    }
  }
}

data "aws_caller_identity" "current" {}

variable "name" { type = string }
variable "region" { type = string }
variable "hosted_zone_name" { type = string }
variable "mail_domain" { type = string }

output "identity_arn" { value = "arn:aws:ses:${var.region}:${data.aws_caller_identity.current.account_id}:identity/${var.mail_domain}" }
output "configuration_set" { value = aws_sesv2_configuration_set.this.configuration_set_name }
