#!/usr/bin/env bash
# Manage the two Next.js apps with PM2 (under PM2's own systemd startup unit).
# Run as root after the app bootstrap. Idempotent.
set -euo pipefail

# ServerMind runs commands from /home/admin; sudo keeps that cwd, and ruhunuwedagedara
# cannot traverse it. Always start PM2 commands from /opt/ruhunuwedagedara.
pm2_ruhunuwedagedara() {
  sudo -u ruhunuwedagedara -H bash -c 'cd /opt/ruhunuwedagedara && PM2_HOME=/opt/ruhunuwedagedara/.pm2 exec pm2 "$@"' _ "$@"
}

echo "==> [1/6] install PM2"
if ! command -v pm2 >/dev/null 2>&1; then
  npm install -g pm2@latest >/dev/null
fi
pm2 --version

echo "==> [2/6] launcher scripts (load env, then exec node)"
install -d -o root -g root -m 755 /opt/ruhunuwedagedara/bin
cat >/opt/ruhunuwedagedara/bin/run-erp.sh <<'EOF'
#!/usr/bin/env bash
set -a
. /etc/ruhunuwedagedara/erp.env
set +a
cd /opt/ruhunuwedagedara/erp/current
exec /usr/bin/node server.js
EOF
cat >/opt/ruhunuwedagedara/bin/run-website.sh <<'EOF'
#!/usr/bin/env bash
set -a
. /etc/ruhunuwedagedara/website.env
set +a
cd /opt/ruhunuwedagedara/website/current
exec /usr/bin/node server.js
EOF
chmod 755 /opt/ruhunuwedagedara/bin/run-erp.sh /opt/ruhunuwedagedara/bin/run-website.sh

install -d -o ruhunuwedagedara -g ruhunuwedagedara -m 755 /var/log/ruhunuwedagedara

echo "==> [3/6] PM2 ecosystem"
cat >/opt/ruhunuwedagedara/ecosystem.config.js <<'EOF'
module.exports = {
  apps: [
    {
      name: 'ruhunuwedagedara-erp',
      script: '/opt/ruhunuwedagedara/bin/run-erp.sh',
      interpreter: '/bin/bash',
      cwd: '/opt/ruhunuwedagedara/erp/current',
      autorestart: true,
      max_restarts: 20,
      restart_delay: 3000,
      kill_timeout: 20000,
      time: true,
      merge_logs: true,
      out_file: '/var/log/ruhunuwedagedara/erp.out.log',
      error_file: '/var/log/ruhunuwedagedara/erp.err.log',
    },
    {
      name: 'ruhunuwedagedara-website',
      script: '/opt/ruhunuwedagedara/bin/run-website.sh',
      interpreter: '/bin/bash',
      cwd: '/opt/ruhunuwedagedara/website/current',
      autorestart: true,
      max_restarts: 20,
      restart_delay: 3000,
      kill_timeout: 20000,
      time: true,
      merge_logs: true,
      out_file: '/var/log/ruhunuwedagedara/website.out.log',
      error_file: '/var/log/ruhunuwedagedara/website.err.log',
    },
  ],
};
EOF
chmod 644 /opt/ruhunuwedagedara/ecosystem.config.js

echo "==> [4/6] retire the direct systemd app units"
systemctl disable --now ruhunuwedagedara-erp ruhunuwedagedara-website >/dev/null 2>&1 || true
rm -f /etc/systemd/system/ruhunuwedagedara-erp.service /etc/systemd/system/ruhunuwedagedara-website.service
systemctl daemon-reload

echo "==> [5/6] start under PM2 as ruhunuwedagedara"
pm2_ruhunuwedagedara start /opt/ruhunuwedagedara/ecosystem.config.js >/dev/null || true
pm2_ruhunuwedagedara save >/dev/null || true

echo "==> [6/6] boot startup + log rotation"
env PATH="$PATH" pm2 startup systemd -u ruhunuwedagedara --hp /opt/ruhunuwedagedara >/dev/null
systemctl enable pm2-ruhunuwedagedara >/dev/null 2>&1 || true
pm2_ruhunuwedagedara install pm2-logrotate >/dev/null 2>&1 || true
pm2_ruhunuwedagedara set pm2-logrotate:max_size 20M >/dev/null 2>&1 || true
pm2_ruhunuwedagedara set pm2-logrotate:retain 7 >/dev/null 2>&1 || true

cat >/usr/local/bin/ruhunuwedagedara-deploy <<'EOF'
#!/usr/bin/env bash
# Usage: ruhunuwedagedara-deploy <erp|website> <release-dir-name>
# Activates /opt/ruhunuwedagedara/<app>/releases/<name> atomically and restarts via PM2.
set -euo pipefail
APP="${1:?app required: erp|website}"
NAME="${2:?release name required}"
ROOT="/opt/ruhunuwedagedara/$APP"
test -d "$ROOT/releases/$NAME" || { echo "missing $ROOT/releases/$NAME"; exit 1; }
ln -sfn "$ROOT/releases/$NAME" "$ROOT/current"
chown -h ruhunuwedagedara:ruhunuwedagedara "$ROOT/current"
sudo -u ruhunuwedagedara -H bash -c "cd /opt/ruhunuwedagedara && PM2_HOME=/opt/ruhunuwedagedara/.pm2 exec pm2 startOrRestart /opt/ruhunuwedagedara/ecosystem.config.js --only 'ruhunuwedagedara-$APP'"
sudo -u ruhunuwedagedara -H bash -c 'cd /opt/ruhunuwedagedara && PM2_HOME=/opt/ruhunuwedagedara/.pm2 exec pm2 save' >/dev/null
echo "deployed $APP -> $NAME"
EOF
chmod 755 /usr/local/bin/ruhunuwedagedara-deploy

pm2_ruhunuwedagedara status
echo "PM2_SETUP_OK"
