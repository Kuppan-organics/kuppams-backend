#!/usr/bin/env bash
# Install/configure nginx for UI + admin + API on EC2 (TLS terminates at ALB).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

echo "==> Installing nginx"
sudo dnf install -y nginx

echo "==> Creating web roots"
sudo mkdir -p /var/www/certbot /var/www/admin /var/www/ui
sudo chown -R nginx:nginx /var/www/admin /var/www/ui || true

echo "==> Installing nginx site configs"
sudo cp "$SCRIPT_DIR/nginx/api.kuppamorganics.com.conf" /etc/nginx/conf.d/api.kuppamorganics.com.conf
sudo cp "$SCRIPT_DIR/nginx/admin.kuppamorganics.com.conf" /etc/nginx/conf.d/admin.kuppamorganics.com.conf
sudo cp "$SCRIPT_DIR/nginx/kuppamorganics.com.conf" /etc/nginx/conf.d/kuppamorganics.com.conf

if [[ -f /etc/nginx/conf.d/default.conf ]]; then
  sudo mv /etc/nginx/conf.d/default.conf "/etc/nginx/conf.d/default.conf.bak.$(date +%s)" || true
fi

echo "==> Testing nginx config"
sudo nginx -t
sudo systemctl enable --now nginx
sudo systemctl reload nginx

echo "==> Done"
curl -sS "http://127.0.0.1:3000/" | head -c 200 || true
echo
