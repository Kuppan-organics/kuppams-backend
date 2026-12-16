#!/usr/bin/env bash
# Attach ACM cert to ALB HTTPS listener and redirect HTTP→HTTPS.
# Run after Route53 NS are live at GoDaddy and ACM status is ISSUED.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
META="$SCRIPT_DIR/.alb.json"
REGION="$(python3 -c "import json;print(json.load(open('$META'))['region'])")"
ALB_ARN="$(python3 -c "import json;print(json.load(open('$META'))['albArn'])")"
TG_ARN="$(python3 -c "import json;print(json.load(open('$META'))['targetGroupArn'])")"
CERT_ARN="$(python3 -c "import json;print(json.load(open('$META'))['certificateArn'])")"

export AWS_DEFAULT_OUTPUT=json
export AWS_PAGER=""

STATUS="$(aws acm describe-certificate --region "$REGION" --certificate-arn "$CERT_ARN" --query 'Certificate.Status' --output text)"
echo "ACM status: $STATUS"
if [[ "$STATUS" != "ISSUED" ]]; then
  echo "Certificate not ISSUED yet. Switch GoDaddy nameservers to Route53 and wait."
  aws acm describe-certificate --region "$REGION" --certificate-arn "$CERT_ARN" \
    --query 'Certificate.DomainValidationOptions[].{Domain:DomainName,Status:ValidationStatus}' --output table
  exit 1
fi

HTTPS_LISTENER="$(aws elbv2 describe-listeners --region "$REGION" --load-balancer-arn "$ALB_ARN" \
  --query 'Listeners[?Port==`443`].ListenerArn' --output text)"
if [[ -z "$HTTPS_LISTENER" || "$HTTPS_LISTENER" == "None" ]]; then
  HTTPS_LISTENER="$(aws elbv2 create-listener \
    --region "$REGION" \
    --load-balancer-arn "$ALB_ARN" \
    --protocol HTTPS \
    --port 443 \
    --certificates CertificateArn="$CERT_ARN" \
    --ssl-policy ELBSecurityPolicy-TLS13-1-2-2021-06 \
    --default-actions Type=forward,TargetGroupArn="$TG_ARN" \
    --query 'Listeners[0].ListenerArn' --output text)"
  echo "Created HTTPS listener: $HTTPS_LISTENER"
else
  echo "HTTPS listener exists: $HTTPS_LISTENER"
fi

HTTP_LISTENER="$(aws elbv2 describe-listeners --region "$REGION" --load-balancer-arn "$ALB_ARN" \
  --query 'Listeners[?Port==`80`].ListenerArn' --output text)"
aws elbv2 modify-listener \
  --region "$REGION" \
  --listener-arn "$HTTP_LISTENER" \
  --default-actions 'Type=redirect,RedirectConfig={Protocol=HTTPS,Port=443,StatusCode=HTTP_301}' \
  >/dev/null
echo "HTTP listener now redirects to HTTPS"
echo "Done. Try https://kuppamorganics.com https://admin.kuppamorganics.com https://api.kuppamorganics.com"
