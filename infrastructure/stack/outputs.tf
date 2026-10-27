# Values needed to build and deploy the frontend (NEXT_PUBLIC_* variables) and by CI/CD.
output "web_url" { value = module.cdn.web_url }
output "api_url" { value = module.cdn.api_url }
output "web_bucket" { value = module.storage.web_bucket }
output "web_distribution_id" { value = module.cdn.web_distribution_id }
output "customer_pool_id" { value = module.cognito_customer.user_pool_id }
output "customer_client_id" { value = module.cognito_customer.client_id }
output "admin_pool_id" { value = module.cognito_admin.user_pool_id }
output "admin_client_id" { value = module.cognito_admin.client_id }
output "table_name" { value = module.dynamodb.table_name }
output "uploads_bucket" { value = module.storage.uploads_bucket }
output "alarm_topic_arn" { value = module.monitoring.alarm_topic_arn }
output "region" { value = var.region }
