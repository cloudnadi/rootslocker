# HTTP API with one Lambda authorizer (customer pool for /me and /auth, admin pool for /admin;
# access tokens only, checked for revocation). /public/* is anonymous. Authorization is re-checked inside the Lambdas (defence in depth).

resource "aws_apigatewayv2_api" "this" {
  name          = var.name
  protocol_type = "HTTP"
  cors_configuration {
    allow_origins = var.allowed_origins
    allow_methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
    allow_headers = ["authorization", "content-type"]
    max_age       = 3600
  }
  tags = var.tags
}

# One Lambda authorizer for /me, /auth and /admin. It picks the pool from the route, verifies the
# ACCESS token and asks Cognito whether it was revoked (sign-out), so signed-out tokens get 401.
# The decision is cached per token for var.authorizer_cache_ttl seconds (= maximum revocation lag).
resource "aws_apigatewayv2_authorizer" "lambda" {
  api_id                            = aws_apigatewayv2_api.this.id
  name                              = "cognito-access-token"
  authorizer_type                   = "REQUEST"
  authorizer_uri                    = var.lambda_invoke_arns["authorizer"]
  authorizer_payload_format_version = "2.0"
  enable_simple_responses           = true
  identity_sources                  = ["$request.header.Authorization"]
  authorizer_result_ttl_in_seconds  = var.authorizer_cache_ttl
}

locals {
  integrations = {
    public   = var.lambda_invoke_arns["public-api"]
    customer = var.lambda_invoke_arns["customer-api"]
    admin    = var.lambda_invoke_arns["admin-api"]
  }
  # Greedy proxy routes per context; exact routes are resolved by the in-Lambda router.
  routes = {
    "ANY /public/{proxy+}" = { target = "public", auth = null }
    # Dedicated routes for the endpoints that e-mail, create tickets or call the paid AI classifier, so they can
    # have their own (much lower) throttling below. A method-specific route wins over the ANY proxy route.
    "POST /public/ship-check/classify" = { target = "public", auth = null }
    "POST /public/contact"             = { target = "public", auth = null }
    "POST /public/quote-requests"      = { target = "public", auth = null }
    "POST /public/sign-up"             = { target = "public", auth = null }
    "ANY /me"                          = { target = "customer", auth = "customer" }
    "ANY /me/{proxy+}"                 = { target = "customer", auth = "customer" }
    "ANY /auth/{proxy+}"               = { target = "customer", auth = "customer" }
    "ANY /admin/{proxy+}"              = { target = "admin", auth = "admin" }
    # CORS preflights carry no token, so they must not hit the JWT authorizers of the ANY
    # routes above (that returns 401 and the browser blocks the real request). A method-
    # specific route wins over ANY on the same path; API Gateway answers it from
    # cors_configuration and the Lambdas return 204 for OPTIONS as a fallback.
    "OPTIONS /me"              = { target = "customer", auth = null }
    "OPTIONS /me/{proxy+}"     = { target = "customer", auth = null }
    "OPTIONS /auth/{proxy+}"   = { target = "customer", auth = null }
    "OPTIONS /admin/{proxy+}"  = { target = "admin", auth = null }
    "OPTIONS /public/{proxy+}" = { target = "public", auth = null }
  }
}

locals {
  route_throttles = {
    "POST /public/ship-check/classify" = { rate = var.throttle_classify_rate, burst = var.throttle_classify_burst }
    "POST /public/contact"             = { rate = var.throttle_forms_rate, burst = var.throttle_forms_burst }
    "POST /public/quote-requests"      = { rate = var.throttle_forms_rate, burst = var.throttle_forms_burst }
    "POST /public/sign-up"             = { rate = var.throttle_forms_rate, burst = var.throttle_forms_burst } # e-mails a code
  }
}

resource "aws_apigatewayv2_integration" "fn" {
  for_each               = local.integrations
  api_id                 = aws_apigatewayv2_api.this.id
  integration_type       = "AWS_PROXY"
  integration_uri        = each.value
  payload_format_version = "2.0"
  timeout_milliseconds   = 29000
}

resource "aws_apigatewayv2_route" "r" {
  for_each           = local.routes
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = each.key
  target             = "integrations/${aws_apigatewayv2_integration.fn[each.value.target].id}"
  authorization_type = each.value.auth == null ? "NONE" : "CUSTOM"
  authorizer_id      = each.value.auth == null ? null : aws_apigatewayv2_authorizer.lambda.id
}

resource "aws_cloudwatch_log_group" "access" {
  name              = "/aws/apigateway/${var.name}"
  retention_in_days = var.log_retention_days
  kms_key_id        = var.kms_key_arn
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.this.id
  name        = "$default"
  auto_deploy = true
  depends_on  = [aws_apigatewayv2_route.r]

  default_route_settings {
    throttling_burst_limit = var.throttle_burst
    throttling_rate_limit  = var.throttle_rate
  }

  # Second layer behind WAF: a ceiling on the TOTAL traffic (all callers together) to the costly public routes.
  # Beyond it API Gateway answers 429 before the Lambda runs.
  dynamic "route_settings" {
    for_each = local.route_throttles
    content {
      route_key              = route_settings.key
      throttling_burst_limit = route_settings.value.burst
      throttling_rate_limit  = route_settings.value.rate
    }
  }

  # Access logs contain no request bodies or tokens.
  access_log_settings {
    destination_arn = aws_cloudwatch_log_group.access.arn
    format = jsonencode({
      requestId = "$context.requestId", ip = "$context.identity.sourceIp", method = "$context.httpMethod",
      route     = "$context.routeKey", status = "$context.status", latency = "$context.responseLatency",
      authError = "$context.authorizer.error", integrationError = "$context.integrationErrorMessage"
    })
  }
}

resource "aws_lambda_permission" "authorizer" {
  statement_id  = "AllowApiGatewayAuthorizer"
  action        = "lambda:InvokeFunction"
  function_name = var.lambda_function_names["authorizer"]
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.this.execution_arn}/authorizers/${aws_apigatewayv2_authorizer.lambda.id}"
}

resource "aws_lambda_permission" "api" {
  for_each      = local.integrations
  statement_id  = "AllowApiGateway"
  action        = "lambda:InvokeFunction"
  function_name = var.lambda_function_names["${each.key}-api"]
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.this.execution_arn}/*/*"
}

variable "name" { type = string }
variable "allowed_origins" { type = list(string) }
variable "lambda_invoke_arns" { type = map(string) }
variable "lambda_function_names" { type = map(string) }
variable "kms_key_arn" { type = string }
variable "throttle_classify_rate" {
  description = "Requests per second, all callers together, to POST /public/ship-check/classify (paid AI call)."
  type        = number
  default     = 5
}
variable "throttle_classify_burst" {
  type    = number
  default = 10
}
variable "throttle_forms_rate" {
  description = "Requests per second, all callers together, to each of POST /public/contact and /public/quote-requests."
  type        = number
  default     = 2
}
variable "throttle_forms_burst" {
  type    = number
  default = 5
}
variable "authorizer_cache_ttl" {
  description = "Seconds API Gateway caches an authorizer decision per token (0-3600)."
  type        = number
  default     = 30
}
variable "throttle_burst" {
  type    = number
  default = 200
}
variable "throttle_rate" {
  type    = number
  default = 100
}
variable "log_retention_days" {
  type    = number
  default = 90
}
variable "tags" {
  type    = map(string)
  default = {}
}

output "api_id" { value = aws_apigatewayv2_api.this.id }
output "api_endpoint_host" { value = replace(aws_apigatewayv2_api.this.api_endpoint, "https://", "") }
