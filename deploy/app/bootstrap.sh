#!/usr/bin/env bash
# Production bootstrap for the RuhunuWedagedara application server.
# Installs Node 22 LTS, Nginx, Certbot, firewall and the two systemd units.
# App artifacts and env files are uploaded separately by the deploy step.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a

echo "==> [1/8] swap + timezone"
if [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
fi
timedatectl set-timezone Asia/Colombo

echo "==> [2/8] base packages"
apt-get update -qq
apt-get -y -qq upgrade
apt-get install -y -qq curl ca-certificates gnupg lsb-release ufw fail2ban \
  unattended-upgrades chrony nginx certbot python3-certbot-nginx rsync tar

echo "==> [3/8] Node.js 22 LTS"
if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y -qq nodejs
fi
node -v

echo "==> [4/8] service account + directories"
id -u ruhunuwedagedara >/dev/null 2>&1 || useradd --system --create-home --home-dir /opt/ruhunuwedagedara --shell /usr/sbin/nologin ruhunuwedagedara
install -d -o ruhunuwedagedara -g ruhunuwedagedara -m 755 /opt/ruhunuwedagedara
install -d -o ruhunuwedagedara -g ruhunuwedagedara -m 755 /opt/ruhunuwedagedara/erp /opt/ruhunuwedagedara/erp/releases
install -d -o ruhunuwedagedara -g ruhunuwedagedara -m 755 /opt/ruhunuwedagedara/website /opt/ruhunuwedagedara/website/releases
install -d -o root -g ruhunuwedagedara -m 750 /etc/ruhunuwedagedara

echo "==> [5/8] PM2 process manager (apps configured by pm2-setup.sh)"
if ! command -v pm2 >/dev/null 2>&1; then
  npm install -g pm2@latest >/dev/null
fi
pm2 --version
install -d -o ruhunuwedagedara -g ruhunuwedagedara -m 755 /var/log/ruhunuwedagedara
echo "==> [6/8] nginx site"
cat >/etc/nginx/sites-available/ruhunuwedagedara-erp <<'EOF'
upstream rw_erp {
    server 127.0.0.1:3003;
    keepalive 32;
}
upstream rw_website {
    server 127.0.0.1:3002;
    keepalive 32;
}

server {
    listen 80;
    listen [::]:80;
    server_name admin.ruhunuwedagedara.lk;

    client_max_body_size 25m;
    gzip on;
    gzip_types text/plain text/css application/json application/javascript application/xml image/svg+xml;

    location / {
        proxy_pass http://rw_erp;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 60s;
        proxy_buffering off;
    }
}

server {
    listen 80;
    listen [::]:80;
    server_name ruhunuwedagedara.lk www.ruhunuwedagedara.lk;

    client_max_body_size 10m;
    gzip on;
    gzip_types text/plain text/css application/json application/javascript application/xml image/svg+xml;

    location / {
        proxy_pass http://rw_website;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
        proxy_buffering off;
    }
}
EOF
ln -sf /etc/nginx/sites-available/ruhunuwedagedara-erp /etc/nginx/sites-enabled/ruhunuwedagedara-erp
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable --now nginx
systemctl reload nginx

echo "==> [7/8] firewall + intrusion prevention"
ufw --force reset >/dev/null
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow OpenSSH >/dev/null
ufw allow 'Nginx Full' >/dev/null
ufw --force enable >/dev/null

cat >/etc/fail2ban/jail.d/sshd.local <<'EOF'
[sshd]
enabled = true
backend = systemd
maxretry = 5
findtime = 10m
bantime = 1h
EOF
systemctl enable --now fail2ban >/dev/null 2>&1 || true
systemctl restart fail2ban

cat >/etc/ssh/sshd_config.d/99-hardening.conf <<'EOF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
X11Forwarding no
MaxAuthTries 4
ClientAliveInterval 300
ClientAliveCountMax 2
EOF
sshd -t

echo "==> [8/8] deploy helper"
cat >/usr/local/bin/ruhunuwedagedara-deploy <<'EOF'
#!/usr/bin/env bash
# Usage: ruhunuwedagedara-deploy <erp|website> <release-dir-name>
# Activates /opt/ruhunuwedagedara/<app>/releases/<name> atomically and restarts the unit.
set -euo pipefail
APP="${1:?app required: erp|website}"
NAME="${2:?release name required}"
ROOT="/opt/ruhunuwedagedara/$APP"
test -d "$ROOT/releases/$NAME" || { echo "missing $ROOT/releases/$NAME"; exit 1; }
ln -sfn "$ROOT/releases/$NAME" "$ROOT/current"
chown -h ruhunuwedagedara:ruhunuwedagedara "$ROOT/current"
sudo -u ruhunuwedagedara -H bash -c "cd /opt/ruhunuwedagedara && PM2_HOME=/opt/ruhunuwedagedara/.pm2 exec pm2 startOrRestart /opt/ruhunuwedagedara/ecosystem.config.js --only 'ruhunuwedagedara-$APP'"
echo "deployed $APP -> $NAME"
EOF
chmod 755 /usr/local/bin/ruhunuwedagedara-deploy

echo "APP_BOOTSTRAP_OK"
