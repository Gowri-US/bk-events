#!/bin/sh
# Creates the dev buckets on the local S3 (compose service "s3"). Idempotent.
set -e
S3="aws --endpoint-url http://s3:9000 s3api"

i=0
until $S3 list-buckets >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -ge 60 ]; then echo "S3 not reachable after 60s" >&2; exit 1; fi
  sleep 1
done

for b in bk-public bk-private; do
  $S3 head-bucket --bucket "$b" >/dev/null 2>&1 || $S3 create-bucket --bucket "$b"
done

# Public bucket = CDN origin for listing photos; private bucket (KYC, chat, invoices) only via signed URLs.
$S3 put-bucket-policy --bucket bk-public --policy '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":"*","Action":["s3:GetObject"],"Resource":["arn:aws:s3:::bk-public/*"]}]}'
echo "buckets ready"
