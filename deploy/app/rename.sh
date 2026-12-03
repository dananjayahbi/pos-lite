#!/usr/bin/env bash
# One-off: rename every poslite-branded deployment object to the client brand.
set -euo pipefail

echo "==> stop old PM2 boot unit"
systemctl disable --now pm2-poslite >/dev/null 2>&1 || true
rm -f /etc/systemd/system/pm2-poslite.service
systemctl daemon-reload

if id poslite >/dev/null 2>&1; then
  echo "==> stop old PM2 daemon"
  sudo -u poslite -H bash -c 'cd /opt/poslite && PM2_HOME=/opt/poslite/.pm2 pm2 kill' >/dev/null 2>&1 || true
  rm -rf /opt/poslite/.pm2

  echo "==> rename service account"
  groupmod -n ruhunuwedagedara poslite 2>/dev/null || true
  usermod -l ruhunuwedagedara -d /opt/ruhunuwedagedara -m poslite
fi

echo "==> rename etc + logs"
if [ -d /etc/poslite ]; then
  mv /etc/poslite /etc/ruhunuwedagedara
fi
chown -R root:ruhunuwedagedara /etc/ruhunuwedagedara
chmod 750 /etc/ruhunuwedagedara
if [ -d /var/log/poslite ]; then
  mv /var/log/poslite /var/log/ruhunuwedagedara
fi
chown -R ruhunuwedagedara:ruhunuwedagedara /var/log/ruhunuwedagedara
usermod -aG ruhunuwedagedara ruhunuwedagedara 2>/dev/null || true

echo "==> nginx site rename"
if [ -f /etc/nginx/sites-available/poslite-erp ]; then
  sed 's/poslite_erp/rw_erp/g; s/poslite_website/rw_website/g' \
    /etc/nginx/sites-available/poslite-erp >/etc/nginx/sites-available/ruhunuwedagedara
  rm -f /etc/nginx/sites-available/poslite-erp /etc/nginx/sites-enabled/poslite-erp
fi
ln -sfn /etc/nginx/sites-available/ruhunuwedagedara /etc/nginx/sites-enabled/ruhunuwedagedara
nginx -t
systemctl reload nginx

echo "==> deploy helper"
rm -f /usr/local/bin/poslite-deploy

echo "==> verify"
id ruhunuwedagedara
ls -ld /opt/ruhunuwedagedara /etc/ruhunuwedagedara /var/log/ruhunuwedagedara
nginx -T 2>/dev/null | grep -E 'server_name|proxy_pass' | head -8
echo "APP_RENAME_OK"
