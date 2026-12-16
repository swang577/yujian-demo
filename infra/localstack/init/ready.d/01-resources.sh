#!/bin/sh
set -eu

bucket=aiyundong-local
secret_name=aiyundong/local/app
alias_name=alias/aiyundong-local

if ! awslocal s3api head-bucket --bucket "$bucket" >/dev/null 2>&1; then
  awslocal s3 mb "s3://${bucket}"
fi

cors_file=$(mktemp)
cat >"$cors_file" <<'EOF'
{
  "CORSRules": [
    {
      "AllowedOrigins": ["http://localhost:3000", "http://localhost:3001"],
      "AllowedMethods": ["GET", "PUT", "POST", "DELETE", "HEAD"],
      "AllowedHeaders": ["*"],
      "ExposeHeaders": ["ETag"],
      "MaxAgeSeconds": 3000
    }
  ]
}
EOF
awslocal s3api put-bucket-cors --bucket "$bucket" --cors-configuration "file://${cors_file}"
rm -f "$cors_file"

if ! awslocal secretsmanager describe-secret --secret-id "$secret_name" >/dev/null 2>&1; then
  awslocal secretsmanager create-secret \
    --name "$secret_name" \
    --secret-string '{"scope":"local-only"}'
fi

if ! awslocal kms describe-key --key-id "$alias_name" >/dev/null 2>&1; then
  key_id=""
  ids_raw=$(mktemp)
  ids_file=$(mktemp)
  awslocal kms list-keys --query 'Keys[].KeyId' --output text >"$ids_raw"
  tr ' \t' '\n' <"$ids_raw" >"$ids_file"
  rm -f "$ids_raw"
  while IFS= read -r id; do
    if [ -z "$id" ] || [ "$id" = "None" ]; then
      continue
    fi
    desc=$(awslocal kms describe-key --key-id "$id" --query 'KeyMetadata.Description' --output text 2>/dev/null || true)
    if [ "$desc" = "aiyundong-local" ]; then
      key_id=$id
      break
    fi
  done <"$ids_file"
  rm -f "$ids_file"
  if [ -z "$key_id" ]; then
    key_id=$(awslocal kms create-key --description "aiyundong-local" --query 'KeyMetadata.KeyId' --output text)
  fi
  awslocal kms create-alias --alias-name "$alias_name" --target-key-id "$key_id"
fi
