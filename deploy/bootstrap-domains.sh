#!/usr/bin/env bash
# From your laptop: sync nginx configs + install on EC2, optionally issue SSL.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
KEY_PATH="${KEY_PATH:-$HOME/.ssh/kuppams-backend.pem}"
PUBLIC_IP="${PUBLIC_IP:-$(cat "$ROOT_DIR/deploy/.public_ip" 2>/dev/null || true)}"
REMOTE_DIR=/opt/kuppams-backend
ENABLE_SSL="${ENABLE_SSL:-false}"
SSL_EMAIL="${SSL_EMAIL:-noreply@kuppamorganics.com}"

if [[ -z "${PUBLIC_IP}" ]]; then
  echo "PUBLIC_IP is required (or deploy/.public_ip must exist)"
  exit 1
fi

if [[ ! -f "$KEY_PATH" ]]; then
  echo "SSH key not found: $KEY_PATH"
  exit 1
fi

SSH=(ssh -i "$KEY_PATH" -o StrictHostKeyChecking=no)
RSYNC_SSH="ssh -i $KEY_PATH -o StrictHostKeyChecking=no"

echo "==> Syncing deploy/nginx + setup script to ${PUBLIC_IP}"
rsync -az -e "$RSYNC_SSH" \
  "$ROOT_DIR/deploy/nginx/" \
  "ec2-user@${PUBLIC_IP}:${REMOTE_DIR}/deploy/nginx/"

rsync -az -e "$RSYNC_SSH" \
  "$ROOT_DIR/deploy/setup-domains.sh" \
  "ec2-user@${PUBLIC_IP}:${REMOTE_DIR}/deploy/setup-domains.sh"

"${SSH[@]}" "ec2-user@${PUBLIC_IP}" \
  "chmod +x ${REMOTE_DIR}/deploy/setup-domains.sh && \
   ENABLE_SSL=${ENABLE_SSL} SSL_EMAIL=${SSL_EMAIL} ${REMOTE_DIR}/deploy/setup-domains.sh"

# Open HTTPS on the security group if we can
INSTANCE_ID="$(cat "$ROOT_DIR/deploy/.instance_id" 2>/dev/null || true)"
if [[ -n "${INSTANCE_ID}" ]]; then
  SG_ID="$(aws ec2 describe-instances --instance-ids "$INSTANCE_ID" --region ap-south-1 \
    --query 'Reservations[0].Instances[0].SecurityGroups[0].GroupId' --output text 2>/dev/null || true)"
  if [[ -n "${SG_ID}" && "${SG_ID}" != "None" ]]; then
    echo "==> Ensuring security group ${SG_ID} allows 80/443"
    aws ec2 authorize-security-group-ingress --group-id "$SG_ID" --region ap-south-1 \
      --ip-permissions \
      'IpProtocol=tcp,FromPort=80,ToPort=80,IpRanges=[{CidrIp=0.0.0.0/0,Description=HTTP}]' \
      2>/dev/null || true
    aws ec2 authorize-security-group-ingress --group-id "$SG_ID" --region ap-south-1 \
      --ip-permissions \
      'IpProtocol=tcp,FromPort=443,ToPort=443,IpRanges=[{CidrIp=0.0.0.0/0,Description=HTTPS}]' \
      2>/dev/null || true
  fi
fi

echo
echo "Next: add these GoDaddy DNS A records pointing to ${PUBLIC_IP}:"
echo "  api    -> ${PUBLIC_IP}"
echo "  admin  -> ${PUBLIC_IP}"
echo
echo "Then run: ENABLE_SSL=true $0"
echo "Public API (after DNS+SSL): https://api.kuppamorganics.com"
echo "Public Admin (after DNS+SSL + admin deploy): https://admin.kuppamorganics.com"
