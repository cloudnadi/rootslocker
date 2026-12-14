# One module, two instances: the CUSTOMER pool and a separate ADMIN pool (MFA required,
# no self sign-up, role groups). Keeping staff identities in their own pool means a
# customer token can never satisfy the admin API's JWT authorizer.

resource "aws_cognito_user_pool" "this" {
  name                     = var.name
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]
  deletion_protection      = var.deletion_protection ? "ACTIVE" : "INACTIVE"
  mfa_configuration        = var.mfa
  # Threat protection (advanced security) is only available on the PLUS feature plan.
  user_pool_tier = var.advanced_security ? "PLUS" : "ESSENTIALS"

  # A changed e-mail only takes effect after the new address is verified.
  user_attribute_update_settings {
    attributes_require_verification_before_update = ["email"]
  }

  dynamic "software_token_mfa_configuration" {
    for_each = var.mfa == "OFF" ? [] : [1]
    content {
      enabled = true
    }
  }

  # Customers sign up through the API (POST /public/sign-up), never Cognito's own SignUp: that answers "User already
  # exists" for a taken email to anyone holding the public client id (BUG-012). The pool keeps the sign-up attributes.
  admin_create_user_config {
    allow_admin_create_user_only = !(var.self_signup && var.cognito_sign_up_api)
  }

  password_policy {
    minimum_length                   = 12
    require_lowercase                = true
    require_uppercase                = true
    require_numbers                  = true
    require_symbols                  = true
    temporary_password_validity_days = 3
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  user_pool_add_ons {
    advanced_security_mode = var.advanced_security ? "ENFORCED" : "OFF"
  }

  dynamic "email_configuration" {
    for_each = var.use_ses_email ? [1] : []
    content {
      email_sending_account = "DEVELOPER"
      source_arn            = var.ses_identity_arn
      from_email_address    = var.email_from
    }
  }

  # Codes Cognito sends itself (forgot password, a changed email address): the branded layout of the app's own
  # emails (backend/src/lib/email-layout.ts), with the environment in the subject and a banner outside production.
  verification_message_template {
    default_email_option = "CONFIRM_WITH_CODE"
    email_subject        = "${var.environment_label != "" ? "[${var.environment_label}] " : ""}Your RootsLocker verification code"
    email_message = templatefile("${path.module}/verification-email.html.tftpl", {
      environment_label = var.environment_label
      app_url           = trimsuffix(var.app_url, "/")
    })
  }

  schema {
    name                = "email"
    attribute_data_type = "String"
    required            = true
    mutable             = true
    string_attribute_constraints {
      min_length = 3
      max_length = 254
    }
  }

  schema {
    name                = "name"
    attribute_data_type = "String"
    required            = false
    mutable             = true
    string_attribute_constraints {
      min_length = 1
      max_length = 120
    }
  }

  dynamic "schema" {
    for_each = var.self_signup ? ["country", "currency"] : []
    content {
      name                = schema.value
      attribute_data_type = "String"
      mutable             = true
      string_attribute_constraints {
        min_length = 2
        max_length = 3
      }
    }
  }

  dynamic "lambda_config" {
    for_each = var.enable_post_confirmation ? [1] : []
    content {
      post_confirmation = var.post_confirmation_lambda_arn
    }
  }

  lifecycle {
    ignore_changes = [schema] # Cognito schema attributes cannot be modified after creation.
  }

  tags = var.tags
}

# Public SPA client: SRP auth only, no client secret, short-lived tokens.
resource "aws_cognito_user_pool_client" "web" {
  name                          = "${var.name}-web"
  user_pool_id                  = aws_cognito_user_pool.this.id
  generate_secret               = false
  explicit_auth_flows           = ["ALLOW_USER_SRP_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]
  prevent_user_existence_errors = "ENABLED"
  enable_token_revocation       = true
  access_token_validity         = var.access_token_minutes
  id_token_validity             = var.id_token_minutes
  refresh_token_validity        = var.refresh_token_days
  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }
  read_attributes = ["email", "email_verified", "name"]
  # Cognito requires every *required* attribute (email) to be writable by the client, or client
  # creation fails with "Invalid write attributes". Admins cannot self-register (admin-only
  # creation), and an e-mail change must be re-verified before it takes effect.
  write_attributes = var.self_signup ? ["email", "name", "custom:country", "custom:currency"] : ["email", "name"]
}

resource "aws_cognito_user_group" "groups" {
  for_each     = toset(var.groups)
  name         = each.value
  user_pool_id = aws_cognito_user_pool.this.id
  description  = "ROOTSLOCKER role ${each.value}"
}

resource "aws_lambda_permission" "post_confirmation" {
  # count must be known at plan time, so it uses a plain boolean — not the (apply-time) Lambda ARN.
  count         = var.enable_post_confirmation ? 1 : 0
  statement_id  = "AllowCognitoInvoke"
  action        = "lambda:InvokeFunction"
  function_name = var.post_confirmation_lambda_arn
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.this.arn
}

data "aws_region" "current" {}

variable "name" { type = string }
variable "self_signup" { type = bool }
variable "cognito_sign_up_api" {
  description = "Allow Cognito's own SignUp API (public client). Off for customers: sign-up goes through our API (BUG-012). Only for a staged rollout."
  type        = bool
  default     = false
}
variable "mfa" {
  type    = string
  default = "OPTIONAL" # OFF | OPTIONAL | ON
}
variable "advanced_security" {
  type    = bool
  default = false
}
variable "deletion_protection" { type = bool }
variable "groups" {
  type    = list(string)
  default = []
}
variable "enable_post_confirmation" {
  description = "Attach the post-confirmation Lambda trigger (requires post_confirmation_lambda_arn)."
  type        = bool
  default     = false
}
variable "use_ses_email" {
  description = "Send Cognito e-mails through SES (requires ses_identity_arn and email_from)."
  type        = bool
  default     = false
}
variable "environment_label" {
  description = "Shown in the subject and a banner of Cognito's emails outside production (e.g. STAGING). Empty in production."
  type        = string
  default     = ""
}
variable "app_url" {
  description = "Website origin: links and the logo in Cognito's emails."
  type        = string
  default     = "https://rootslocker.com"
}
variable "post_confirmation_lambda_arn" {
  type    = string
  default = null
}
variable "ses_identity_arn" {
  type    = string
  default = null
}
variable "email_from" {
  type    = string
  default = null
}
variable "access_token_minutes" {
  description = "Access token lifetime in minutes (Cognito allows 5-1440). Also the longest a signed-out access token could work if revocation were not checked."
  type        = number
  default     = 60
  validation {
    condition     = var.access_token_minutes >= 5 && var.access_token_minutes <= 1440
    error_message = "access_token_minutes must be between 5 and 1440."
  }
}
variable "id_token_minutes" {
  description = "ID token lifetime in minutes (Cognito allows 5-1440). ID tokens cannot be revoked."
  type        = number
  default     = 60
  validation {
    condition     = var.id_token_minutes >= 5 && var.id_token_minutes <= 1440
    error_message = "id_token_minutes must be between 5 and 1440."
  }
}
variable "refresh_token_days" {
  type    = number
  default = 30
}
variable "tags" {
  type    = map(string)
  default = {}
}

output "user_pool_id" { value = aws_cognito_user_pool.this.id }
output "user_pool_arn" { value = aws_cognito_user_pool.this.arn }
output "client_id" { value = aws_cognito_user_pool_client.web.id }
output "issuer" { value = "https://cognito-idp.${data.aws_region.current.region}.amazonaws.com/${aws_cognito_user_pool.this.id}" }
