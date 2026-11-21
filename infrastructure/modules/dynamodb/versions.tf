terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 6.29.0" # key_schema on global secondary indexes
    }
  }
}
