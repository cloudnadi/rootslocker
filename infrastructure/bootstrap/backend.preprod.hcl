#   terraform init -backend-config=backend.hcl
bucket         = "rootslocker-terraform-state-360241254760"
region         = "ap-south-1"
dynamodb_table = "rootslocker-terraform-locks"
