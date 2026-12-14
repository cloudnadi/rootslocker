terraform {
  required_providers {
    aws = {
      source                = "hashicorp/aws"
      configuration_aliases = [aws.us_east_1]
    }
  }
}

# Two CloudFront distributions, both behind WAF and HTTPS-only:
#  - web: static Next.js export from a private S3 bucket (Origin Access Control)
#  - api: API Gateway HTTP API; adds the secret x-origin-verify header so the Lambdas can
#         reject any request that bypassed CloudFront/WAF. Nothing is cached on the API.

# Optional www.<web_domain> that answers with a permanent redirect (301) to the main domain. It shares the web
# distribution and certificate, so it adds no new distribution; the viewer-request function below does the redirect.
locals {
  www_domain  = var.www_redirect ? "www.${var.web_domain}" : ""
  web_aliases = compact([var.web_domain, local.www_domain])
}

data "aws_route53_zone" "zone" {
  name = var.hosted_zone_name
}

resource "aws_acm_certificate" "cert" {
  provider                  = aws.us_east_1
  domain_name               = var.web_domain
  subject_alternative_names = compact([var.api_domain, local.www_domain])
  validation_method         = "DNS"
  lifecycle {
    create_before_destroy = true
  }
}

# Keyed by the configured domain names (known at plan time) rather than by
# domain_validation_options, which can be unknown until the certificate exists.
locals {
  validation_options = { for o in aws_acm_certificate.cert.domain_validation_options : o.domain_name => o }
}

resource "aws_route53_record" "validation" {
  for_each        = toset(compact([var.web_domain, var.api_domain, local.www_domain]))
  zone_id         = data.aws_route53_zone.zone.zone_id
  name            = local.validation_options[each.key].resource_record_name
  type            = local.validation_options[each.key].resource_record_type
  records         = [local.validation_options[each.key].resource_record_value]
  ttl             = 300
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "cert" {
  provider                = aws.us_east_1
  certificate_arn         = aws_acm_certificate.cert.arn
  validation_record_fqdns = [for r in aws_route53_record.validation : r.fqdn]
}

resource "aws_cloudfront_origin_access_control" "web" {
  name                              = "${var.name_prefix}-web"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# /path and /path/ → /path/index.html (Next.js static export with trailingSlash).
# Moved pages answer with a permanent redirect (301) here, so visitors and search engines never see the
# "This page has moved" placeholder that the static export keeps as a fallback (frontend RedirectTo).
# Hidden admin entry (instead of a WAF IP allow-list, which costs extra). With `admin_entry_path` set:
#   - /<admin_entry_path>/ sets an HttpOnly cookie on /admin and redirects to /admin/;
#   - /admin and /admin/* without that cookie get a plain 404, so crawlers and scanners never see the portal.
# The admin API stays protected by Cognito sign-in (and MFA) whatever happens here. Empty path = no gate.
locals {
  admin_gate_enabled = trimspace(var.admin_entry_path) != ""
  admin_entry_key    = "/${trim(trimspace(var.admin_entry_path), "/")}"
}

resource "aws_cloudfront_function" "rewrite" {
  name    = "${var.name_prefix}-rewrite"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = <<-JS
    var MOVED = {
      '/pricing': '/plans-pricing/',
      '/shop': '/personal-shopper/',
      '/international-shipping': '/shipping-calculator/'
    };
    var WWW_HOST = '${local.www_domain}';
    var MAIN_HOST = '${var.web_domain}';
    function query(req) {
      return Object.keys(req.querystring).map(function (k) { return k + '=' + req.querystring[k].value; }).join('&');
    }
    var ADMIN_GATE = ${local.admin_gate_enabled ? "true" : "false"};
    var ADMIN_ENTRY = '${local.admin_gate_enabled ? local.admin_entry_key : ""}';
    var ADMIN_TOKEN = '${var.admin_gate_token}';
    var NOT_FOUND = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Not found</title></head><body><h1>We couldn\u2019t find that page</h1><p><a href="/">Go to the home page</a></p></body></html>';
    function handler(event) {
      var req = event.request;
      var uri = req.uri;
      var host = req.headers.host ? req.headers.host.value.toLowerCase() : '';
      if (WWW_HOST && host === WWW_HOST) {
        var q = query(req);
        return { statusCode: 301, statusDescription: 'Moved Permanently', headers: { location: { value: 'https://' + MAIN_HOST + uri + (q ? '?' + q : '') } } };
      }
      var key = uri.length > 1 && uri.endsWith('/') ? uri.slice(0, -1) : uri;
      if (ADMIN_GATE) {
        if (key === ADMIN_ENTRY) {
          return {
            statusCode: 302,
            statusDescription: 'Found',
            headers: { location: { value: '/admin/' }, 'cache-control': { value: 'no-store' }, 'x-robots-tag': { value: 'noindex, nofollow' } },
            cookies: { rl_admin_gate: { value: ADMIN_TOKEN, attributes: 'Path=/admin; Max-Age=15552000; Secure; HttpOnly; SameSite=Lax' } }
          };
        }
        if (key === '/admin' || uri.indexOf('/admin/') === 0) {
          var c = req.cookies && req.cookies.rl_admin_gate;
          if (!c || c.value !== ADMIN_TOKEN) {
            return {
              statusCode: 404,
              statusDescription: 'Not Found',
              headers: { 'content-type': { value: 'text/html; charset=utf-8' }, 'cache-control': { value: 'no-store' }, 'x-robots-tag': { value: 'noindex, nofollow' } },
              body: { encoding: 'text', data: NOT_FOUND }
            };
          }
        }
      }
      if (MOVED[key]) {
        var qs = query(req);
        return { statusCode: 301, statusDescription: 'Moved Permanently', headers: { location: { value: MOVED[key] + (qs ? '?' + qs : '') } } };
      }
      if (uri.endsWith('/')) req.uri = uri + 'index.html';
      else if (uri.split('/').pop().indexOf('.') === -1) req.uri = uri + '/index.html';
      return req;
    }
  JS
}

resource "aws_cloudfront_response_headers_policy" "web" {
  name = "${var.name_prefix}-security-headers"
  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 63072000
      include_subdomains         = true
      preload                    = true
      override                   = true
    }
    content_type_options {
      override = true
    }
    frame_options {
      frame_option = "DENY"
      override     = true
    }
    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }
    content_security_policy {
      override = true
      # Next.js static export hydrates with inline scripts, hence 'unsafe-inline' for scripts in this header: one header cannot list
      # the hash of every page's inline data script. Each page therefore also carries its own script-hash policy in a <meta> tag
      # (frontend/scripts/add-csp-hashes.mjs, added by `npm run build`); a browser enforces both, so an inline script that is not in
      # the page's own list is blocked. Keep the script hosts below in step with SCRIPT_SRC_HOSTS in frontend/scripts/csp-lib.mjs
      # (a unit test compares them).
      # Razorpay Checkout: script from checkout.razorpay.com, iframe from api.razorpay.com.
      # Google Tag Manager / Analytics (Google's CSP guidance for GA4): scripts from www.googletagmanager.com, hits to
      # *.google-analytics.com and *.analytics.google.com. Tags from other vendors added in the GTM container are blocked
      # until their hosts are added here.
      # OpenAI (ChatGPT ads) Pixel (OpenAI's CSP guidance): SDK script and per-pixel config from bzrcdn.openai.com, events to
      # bzr.openai.com by fetch/sendBeacon, with an image fallback.
      content_security_policy = join("; ", [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' https://checkout.razorpay.com https://challenges.cloudflare.com https://www.googletagmanager.com https://bzrcdn.openai.com",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: https://${var.uploads_bucket_regional_domain} https://*.razorpay.com https://*.google-analytics.com https://*.googletagmanager.com https://bzr.openai.com",
        "font-src 'self'",
        "connect-src 'self' https://${var.api_domain} https://cognito-idp.${var.region}.amazonaws.com https://${var.uploads_bucket_regional_domain} https://api.razorpay.com https://lumberjack.razorpay.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com https://bzr.openai.com https://bzrcdn.openai.com",
        "frame-src https://api.razorpay.com https://checkout.razorpay.com https://challenges.cloudflare.com",
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "object-src 'none'",
      ])
    }
  }
  custom_headers_config {
    items {
      header   = "Permissions-Policy"
      value    = "camera=(), microphone=(), geolocation=()"
      override = true
    }
  }
}

data "aws_cloudfront_cache_policy" "optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_cache_policy" "disabled" {
  name = "Managed-CachingDisabled"
}

# API origin request policy. It must NOT forward the viewer's Host header: API Gateway answers 403 "Forbidden" when
# Host is not one of its own names (Managed-AllViewerAndCloudFrontHeaders-2022-06 forwards Host and broke the API).
# Managed-AllViewerExceptHostHeader is safe but does not forward CloudFront-Viewer-Address, which the API reads as
# the caller's IP for per-IP limits. So: an explicit allow-list (CloudFront allows at most 10 headers).
resource "aws_cloudfront_origin_request_policy" "api" {
  name = "${var.name_prefix}-api-origin"
  headers_config {
    header_behavior = "whitelist"
    headers {
      items = [
        "authorization", "content-type", "accept", "origin", "referer", "user-agent",
        "access-control-request-method", "access-control-request-headers",
        "x-razorpay-signature", # payment webhook HMAC
        "cloudfront-viewer-address",
      ]
    }
  }
  cookies_config {
    cookie_behavior = "none"
  }
  query_strings_config {
    query_string_behavior = "all"
  }
}

resource "aws_cloudfront_distribution" "web" {
  enabled             = true
  is_ipv6_enabled     = true
  aliases             = local.web_aliases
  default_root_object = "index.html"
  price_class         = var.price_class
  web_acl_id          = var.web_acl_arn
  comment             = "${var.name_prefix} web"

  origin {
    origin_id                = "web"
    domain_name              = var.web_bucket_regional_domain
    origin_access_control_id = aws_cloudfront_origin_access_control.web.id
  }

  default_cache_behavior {
    target_origin_id           = "web"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD", "OPTIONS"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.optimized.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.web.id
    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.rewrite.arn
    }
  }

  custom_error_response {
    error_code         = 403
    response_code      = 404
    response_page_path = "/404.html"
  }

  logging_config {
    bucket = var.logs_bucket_domain
    prefix = "cloudfront/web/"
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.cert.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }

  tags = var.tags
}

resource "aws_cloudfront_distribution" "api" {
  enabled         = true
  is_ipv6_enabled = true
  aliases         = [var.api_domain]
  price_class     = var.price_class
  web_acl_id      = var.web_acl_arn
  comment         = "${var.name_prefix} api"

  origin {
    origin_id   = "api"
    domain_name = var.api_endpoint_host
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
    custom_header {
      name  = "x-origin-verify"
      value = var.origin_verify_secret
    }
  }

  default_cache_behavior {
    target_origin_id         = "api"
    viewer_protocol_policy   = "https-only"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.disabled.id
    origin_request_policy_id = aws_cloudfront_origin_request_policy.api.id
  }

  logging_config {
    bucket = var.logs_bucket_domain
    prefix = "cloudfront/api/"
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.cert.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }

  tags = var.tags
}

# Only this distribution may read the web bucket.
data "aws_iam_policy_document" "web_bucket" {
  statement {
    actions   = ["s3:GetObject"]
    resources = ["${var.web_bucket_arn}/*"]
    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.web.arn]
    }
  }
}

resource "aws_s3_bucket_policy" "web" {
  bucket = var.web_bucket
  policy = data.aws_iam_policy_document.web_bucket.json
}

resource "aws_route53_record" "alias" {
  for_each = { for k, v in {
    web = { name = var.web_domain, dist = aws_cloudfront_distribution.web }
    api = { name = var.api_domain, dist = aws_cloudfront_distribution.api }
    www = { name = local.www_domain, dist = aws_cloudfront_distribution.web } # only when www_redirect
  } : k => v if v.name != "" }
  zone_id = data.aws_route53_zone.zone.zone_id
  name    = each.value.name
  type    = "A"
  alias {
    name                   = each.value.dist.domain_name
    zone_id                = each.value.dist.hosted_zone_id
    evaluate_target_health = false
  }
}

variable "name_prefix" { type = string }
variable "region" { type = string }
variable "hosted_zone_name" { type = string }
variable "web_domain" { type = string }
variable "www_redirect" {
  description = "Also serve www.<web_domain> and redirect it (301) to web_domain. Use when web_domain is the apex."
  type        = bool
  default     = false
}
variable "api_domain" { type = string }
variable "web_bucket" { type = string }
variable "web_bucket_arn" { type = string }
variable "web_bucket_regional_domain" { type = string }
variable "uploads_bucket_regional_domain" { type = string }
variable "logs_bucket_domain" { type = string }
variable "api_endpoint_host" { type = string }
variable "web_acl_arn" { type = string }
variable "admin_entry_path" {
  description = "Secret path that unlocks the admin portal in this browser, e.g. \"team-4f9k2q\". Empty = /admin/ is open to all (sign-in still required)."
  type        = string
  default     = ""
  validation {
    condition     = trimspace(var.admin_entry_path) == "" || (can(regex("^/?[A-Za-z0-9_-]{8,64}/?$", trimspace(var.admin_entry_path))) && !startswith(lower(trim(trimspace(var.admin_entry_path), "/")), "admin"))
    error_message = "admin_entry_path must be 8-64 letters, digits, - or _ (no other slashes) and must not start with \"admin\"."
  }
}
variable "admin_gate_token" {
  description = "Cookie value set by the admin entry path (generated in the stack)."
  type        = string
  sensitive   = true
  default     = ""
}
variable "origin_verify_secret" {
  type      = string
  sensitive = true
}
variable "price_class" {
  type    = string
  default = "PriceClass_200" # includes India and Japan edge locations
}
variable "tags" {
  type    = map(string)
  default = {}
}

output "web_distribution_id" { value = aws_cloudfront_distribution.web.id }
output "api_distribution_id" { value = aws_cloudfront_distribution.api.id }
output "web_url" { value = "https://${var.web_domain}" }
output "api_url" { value = "https://${var.api_domain}" }
