#!/usr/bin/env bash
# Creates ACM cert (us-east-1) + CloudFront distributions for UI/admin.
# Requires IAM permissions: acm:*, cloudfront:*, s3:GetBucket*, s3:PutBucketPolicy
# DNS for this domain is on GoDaddy — script prints CNAMEs to add there.
set -euo pipefail

ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
UI_BUCKET="${UI_BUCKET:-kuppams-organics-ui}"
ADMIN_BUCKET="${ADMIN_BUCKET:-kuppams-admin-panel}"
REGION="${AWS_REGION:-ap-south-1}"
UI_DOMAIN="${UI_DOMAIN:-kuppamorganics.com}"
UI_WWW_DOMAIN="${UI_WWW_DOMAIN:-www.kuppamorganics.com}"
ADMIN_DOMAIN="${ADMIN_DOMAIN:-admin.kuppamorganics.com}"

echo "==> Requesting ACM certificate in us-east-1 (required for CloudFront)"
CERT_ARN="$(aws acm request-certificate \
  --region us-east-1 \
  --domain-name "$UI_DOMAIN" \
  --subject-alternative-names "$UI_WWW_DOMAIN" "$ADMIN_DOMAIN" \
  --validation-method DNS \
  --query CertificateArn --output text)"

echo "Certificate ARN: $CERT_ARN"
echo
echo "==> DNS validation records (add these in GoDaddy):"
aws acm describe-certificate --region us-east-1 --certificate-arn "$CERT_ARN" \
  --query 'Certificate.DomainValidationOptions[].ResourceRecord' --output table

cat <<EOF

After the certificate status is ISSUED, create CloudFront distributions:

  UI origin:    ${UI_BUCKET}.s3-website.${REGION}.amazonaws.com  (custom origin, http-only)
  Admin origin: ${ADMIN_BUCKET}.s3-website.${REGION}.amazonaws.com

Aliases:
  UI:    ${UI_DOMAIN}, ${UI_WWW_DOMAIN}
  Admin: ${ADMIN_DOMAIN}

Viewer certificate: ${CERT_ARN}
Default root object: index.html
Custom error 403/404 → /index.html (SPA)

Then point GoDaddy:
  A / ALIAS ${UI_DOMAIN}     → CloudFront
  CNAME www                  → <ui-distribution>.cloudfront.net
  CNAME admin                → <admin-distribution>.cloudfront.net

API SSL is handled on EC2 via deploy/bootstrap-domains.sh (Let's Encrypt), not CloudFront.

Current IAM user may lack acm:RequestCertificate — run this with an admin AWS profile:
  AWS_PROFILE=admin ./deploy/setup-cloudfront.sh
EOF
