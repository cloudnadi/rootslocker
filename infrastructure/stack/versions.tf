terraform {
  required_version = ">= 1.6"
  required_providers {
    # A lower bound only: this stack is loaded by the dev, staging and production roots, which pin the major
    # version (~> 6.71). A tighter range here conflicts with them ("locked provider does not match configured
    # version constraint") whenever Dependabot bumps the roots.
    aws = {
      source                = "hashicorp/aws"
      version               = ">= 6.71"
      configuration_aliases = [aws.us_east_1]
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.6"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
}
