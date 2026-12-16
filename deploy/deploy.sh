#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
KEY_PATH="${KEY_PATH:-$HOME/.ssh/kuppams-backend.pem}"
PUBLIC_IP="${PUBLIC_IP:-$(cat "$ROOT_DIR/deploy/.public_ip" 2>/dev/null || true)}"
REMOTE_DIR=/opt/kuppams-backend

if [[ -z "${PUBLIC_IP}" ]]; then
  echo "PUBLIC_IP is required (or deploy/.public_ip must exist)"
  exit 1
fi

if [[ ! -f "$KEY_PATH" ]]; then
  echo "SSH key not found: $KEY_PATH"
  exit 1
fi

rsync -az --delete \
  -e "ssh -i $KEY_PATH -o StrictHostKeyChecking=no" \
  --exclude node_modules \
  --exclude .git \
  --exclude backups \
  --exclude '*.md' \
  --exclude deploy/.instance_id \
  --exclude deploy/.public_ip \
  "$ROOT_DIR/" "ec2-user@${PUBLIC_IP}:${REMOTE_DIR}/"

ssh -i "$KEY_PATH" -o StrictHostKeyChecking=no "ec2-user@${PUBLIC_IP}" \
  "cd ${REMOTE_DIR} && sed -i 's/^NODE_ENV=.*/NODE_ENV=production/' .env && sudo docker compose up -d --build"

echo "Deployed: http://${PUBLIC_IP}:3000/"
echo "Public domain: https://api.kuppamorganics.com"
