#!/usr/bin/env bash
# Production bootstrap for the RuhunuWedagedara PostgreSQL server.
# Ubuntu 24.04, PostgreSQL 17 from PGDG, SCRAM auth, TLS, firewall whitelist.
# Run as root (sudo bash bootstrap.sh). Idempotent where practical.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a

DB_NAME="ruhunuwedagedara"
DB_USER="ruhunuwedagedara_app"
DB_PASS="__DB_PASS__"
ERP_IP="217.78.237.75"

echo "==> [1/9] swap"
if [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
fi

echo "==> [2/9] base packages"
apt-get update -qq
apt-get -y -qq upgrade
apt-get install -y -qq curl ca-certificates gnupg lsb-release ufw fail2ban \
  unattended-upgrades chrony postgresql-common openssl

echo "==> [3/9] PGDG repository + PostgreSQL 17"
install -d /usr/share/postgresql-common/pgdg
curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc \
  -o /usr/share/keyrings/postgresql.asc
echo "deb [signed-by=/usr/share/keyrings/postgresql.asc] https://apt.postgresql.org/pub/repos/apt $(lsb_release -cs)-pgdg main" \
  >/etc/apt/sources.list.d/pgdg.list
apt-get update -qq
apt-get install -y -qq postgresql-17 postgresql-client-17 postgresql-contrib-17

PGDATA_CONF=/etc/postgresql/17/main

echo "==> [4/9] TLS certificate for PostgreSQL"
if [ ! -f "$PGDATA_CONF/server.crt" ]; then
  openssl req -new -x509 -days 3650 -nodes -text \
    -out "$PGDATA_CONF/server.crt" -keyout "$PGDATA_CONF/server.key" \
    -subj "/CN=77.37.96.153/O=RuhunuWedagedara/OU=PostgreSQL"
fi
chown postgres:postgres "$PGDATA_CONF/server.crt" "$PGDATA_CONF/server.key"
chmod 600 "$PGDATA_CONF/server.key"
chmod 644 "$PGDATA_CONF/server.crt"

echo "==> [5/9] tuned configuration"
cat >"$PGDATA_CONF/conf.d/10-ruhunuwedagedara.conf" <<'EOF'
# RuhunuWedagedara production tuning (3.5 GiB RAM / 2 vCPU / SSD)
listen_addresses = '*'
port = 5432
max_connections = 60
superuser_reserved_connections = 3

shared_buffers = 768MB
effective_cache_size = 2GB
work_mem = 16MB
maintenance_work_mem = 192MB

wal_level = replica
wal_compression = on
max_wal_size = 2GB
min_wal_size = 512MB
checkpoint_completion_target = 0.9
checkpoint_timeout = 10min

random_page_cost = 1.1
effective_io_concurrency = 200
default_statistics_target = 100

password_encryption = scram-sha-256
ssl = on
ssl_cert_file = '/etc/postgresql/17/main/server.crt'
ssl_key_file = '/etc/postgresql/17/main/server.key'
ssl_min_protocol_version = 'TLSv1.2'

timezone = 'UTC'
log_timezone = 'UTC'
log_destination = 'stderr'
logging_collector = on
log_directory = 'log'
log_filename = 'postgresql-%a.log'
log_rotation_age = 1d
log_rotation_size = 100MB
log_truncate_on_rotation = on
log_line_prefix = '%m [%p] %q%u@%d/%a '
log_min_duration_statement = 1000
log_checkpoints = on
log_connections = on
log_disconnections = on
log_lock_waits = on
log_temp_files = 0
log_autovacuum_min_duration = 1000

shared_preload_libraries = 'pg_stat_statements'
pg_stat_statements.max = 5000
pg_stat_statements.track = all
EOF

cat >"$PGDATA_CONF/pg_hba.conf" <<EOF
# TYPE  DATABASE  USER  ADDRESS              METHOD
local   all       postgres                   peer
local   all       all                        scram-sha-256
host    all       all   127.0.0.1/32         scram-sha-256
host    all       all   ::1/128              scram-sha-256
# Application server (ERP) only, TLS required
hostssl all       all   ${ERP_IP}/32         scram-sha-256
hostnossl all     all   0.0.0.0/0            reject
hostnossl all     all   ::/0                 reject
EOF

echo "==> [6/9] role, database, extensions"
sudo -u postgres psql -v ON_ERROR_STOP=1 <<EOF
SET password_encryption = 'scram-sha-256';
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${DB_USER}') THEN
    CREATE ROLE ${DB_USER} LOGIN PASSWORD '${DB_PASS}';
  ELSE
    ALTER ROLE ${DB_USER} WITH LOGIN PASSWORD '${DB_PASS}';
  END IF;
END
\$\$;
SELECT 'CREATE DATABASE ${DB_NAME} OWNER ${DB_USER}'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = '${DB_NAME}')\gexec
REVOKE ALL ON DATABASE ${DB_NAME} FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE ${DB_NAME} TO ${DB_USER};
EOF

sudo -u postgres psql -v ON_ERROR_STOP=1 -d "$DB_NAME" <<'EOF'
ALTER SCHEMA public OWNER TO ruhunuwedagedara_app;
GRANT ALL ON SCHEMA public TO ruhunuwedagedara_app;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
GRANT ALL ON SCHEMA public TO ruhunuwedagedara_app;
EOF

echo "==> [7/9] firewall + intrusion prevention"
ufw --force reset >/dev/null
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow OpenSSH >/dev/null
ufw allow from "${ERP_IP}" to any port 5432 proto tcp >/dev/null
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
sshd -t && systemctl reload ssh

echo "==> [8/9] daily logical backups"
install -d -m 750 /var/backups/postgres
cat >/usr/local/bin/ruhunuwedagedara-pg-backup.sh <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
DEST=/var/backups/postgres
STAMP=$(date -u +%Y%m%d-%H%M)
install -d -m 750 "$DEST"
sudo -u postgres pg_dump -Fc --no-owner --no-privileges ruhunuwedagedara >"$DEST/ruhunuwedagedara-$STAMP.dump"
sudo -u postgres pg_dumpall --globals-only >"$DEST/globals-$STAMP.sql"
chmod 640 "$DEST"/*
find "$DEST" -type f -mtime +14 -delete
EOF
chmod 750 /usr/local/bin/ruhunuwedagedara-pg-backup.sh

cat >/etc/systemd/system/ruhunuwedagedara-pg-backup.service <<'EOF'
[Unit]
Description=RuhunuWedagedara PostgreSQL logical backup
After=postgresql.service

[Service]
Type=oneshot
ExecStart=/usr/local/bin/ruhunuwedagedara-pg-backup.sh
EOF
cat >/etc/systemd/system/ruhunuwedagedara-pg-backup.timer <<'EOF'
[Unit]
Description=Daily RuhunuWedagedara PostgreSQL backup (02:30 UTC)

[Timer]
OnCalendar=*-*-* 02:30:00
Persistent=true

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now ruhunuwedagedara-pg-backup.timer >/dev/null 2>&1 || true

echo "==> [9/9] restart + verify"
systemctl enable --now postgresql
systemctl restart postgresql
sleep 2
sudo -u postgres psql -Atc "select version();"
sudo -u postgres psql -Atc "show ssl;"
sudo -u postgres psql -Atc "show shared_buffers;"
PGPASSWORD="$DB_PASS" psql "host=127.0.0.1 port=5432 dbname=${DB_NAME} user=${DB_USER} sslmode=require" \
  -Atc "select current_user, current_database(), ssl from pg_stat_ssl where pid = pg_backend_pid();"

install -d -m 700 /root/.ruhunuwedagedara
umask 077
cat >/root/.ruhunuwedagedara/db-credentials.txt <<EOF
host=77.37.96.153
port=5432
database=${DB_NAME}
user=${DB_USER}
password=${DB_PASS}
sslmode=require
DATABASE_URL=postgresql://${DB_USER}:${DB_PASS}@77.37.96.153:5432/${DB_NAME}?sslmode=require&schema=public
EOF
chmod 600 /root/.ruhunuwedagedara/db-credentials.txt

echo "BOOTSTRAP_OK"
