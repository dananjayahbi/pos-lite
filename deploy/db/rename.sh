#!/usr/bin/env bash
# One-off: rename the initial poslite-branded database objects to the client brand.
set -euo pipefail

echo "==> database + role"
sudo -u postgres psql -d postgres -Atc "select pg_terminate_backend(pid) from pg_stat_activity where datname='poslite' and pid <> pg_backend_pid();" >/dev/null
sudo -u postgres psql -d postgres -c 'ALTER DATABASE poslite RENAME TO ruhunuwedagedara;'
sudo -u postgres psql -d postgres -c 'ALTER ROLE poslite_app RENAME TO ruhunuwedagedara_app;'

echo "==> postgres config file"
sudo mv -f /etc/postgresql/17/main/conf.d/10-poslite.conf /etc/postgresql/17/main/conf.d/10-ruhunuwedagedara.conf
sudo systemctl restart postgresql
sleep 2

echo "==> backup script + timer"
sudo rm -f /etc/systemd/system/poslite-pg-backup.timer /etc/systemd/system/poslite-pg-backup.service
sudo systemctl disable --now poslite-pg-backup.timer >/dev/null 2>&1 || true
sudo rm -f /usr/local/bin/poslite-pg-backup.sh
sudo tee /usr/local/bin/ruhunuwedagedara-pg-backup.sh >/dev/null <<'EOF'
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
sudo chmod 750 /usr/local/bin/ruhunuwedagedara-pg-backup.sh
sudo tee /etc/systemd/system/ruhunuwedagedara-pg-backup.service >/dev/null <<'EOF'
[Unit]
Description=RuhunuWedagedara PostgreSQL logical backup
After=postgresql.service

[Service]
Type=oneshot
ExecStart=/usr/local/bin/ruhunuwedagedara-pg-backup.sh
EOF
sudo tee /etc/systemd/system/ruhunuwedagedara-pg-backup.timer >/dev/null <<'EOF'
[Unit]
Description=Daily RuhunuWedagedara PostgreSQL backup (02:30 UTC)

[Timer]
OnCalendar=*-*-* 02:30:00
Persistent=true

[Install]
WantedBy=timers.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now ruhunuwedagedara-pg-backup.timer >/dev/null

echo "==> credentials file"
if [ -d /root/.poslite ]; then sudo mv /root/.poslite /root/.ruhunuwedagedara; fi
sudo sed -i 's/poslite/ruhunuwedagedara/g' /root/.ruhunuwedagedara/db-credentials.txt

echo "==> verify"
sudo -u postgres psql -Atc "select datname from pg_database where datname='ruhunuwedagedara';"
sudo -u postgres psql -Atc "select rolname from pg_roles where rolname='ruhunuwedagedara_app';"
sudo systemctl is-active postgresql
sudo systemctl is-active ruhunuwedagedara-pg-backup.timer
echo "DB_RENAME_OK"
