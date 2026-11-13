#!/bin/bash
# Run on the new Ubuntu server as root, after uploading the portable bundle.
set -euo pipefail
bundle_root=$(cd -- "$(dirname -- "$0")" && pwd)
secret_file=${1:?Pass the separately uploaded private runtime.env path}
test -f "$secret_file"
test -f "$bundle_root/app/BUILD.json"
test -f "$bundle_root/node-v24.22.3-linux-x64.tar.xz"
cd "$bundle_root"
sha256sum -c SHA256SUMS
if ! id pigpig >/dev/null 2>&1; then
  useradd --system --home /var/lib/pigpig --shell /usr/sbin/nologin pigpig
fi
install -d -m 750 -o pigpig -g pigpig /var/lib/pigpig /var/backups/pigpig
install -d -m 750 -o root -g pigpig /etc/pigpig
install -d -m 755 /opt/pigpig/releases /opt/pigpig/node
tar -xJf node-v24.22.3-linux-x64.tar.xz -C /opt/pigpig/node --strip-components=1
/opt/pigpig/node/bin/node --version
release="/opt/pigpig/releases/$(date -u +%Y%m%dT%H%M%SZ)"
install -d -m 755 "$release"
cp -a app/. "$release/"
chown -R root:root "$release"
chmod -R go-w "$release"
install -m 600 -o root -g root "$secret_file" /etc/pigpig/runtime.env
ln -sfn "$release" /opt/pigpig/current
install -m 644 "$bundle_root/pigpig.service" /etc/systemd/system/pigpig.service
install -m 644 "$bundle_root/backup-database.py" /opt/pigpig/backup-database.py
install -m 644 "$bundle_root/pigpig-backup.service" /etc/systemd/system/pigpig-backup.service
install -m 644 "$bundle_root/pigpig-backup.timer" /etc/systemd/system/pigpig-backup.timer
systemctl daemon-reload
systemctl enable --now pigpig-backup.timer
systemctl enable --now pigpig
systemctl restart pigpig
for attempt in $(seq 1 30); do
  status=$(curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/auth || true)
  if [ "$status" = 401 ]; then
    echo PIGPIG_PRIVATE_SERVICE_READY
    systemctl is-active pigpig
    exit 0
  fi
  sleep 1
done
echo 'Service did not pass the local authentication check.' >&2
journalctl -u pigpig --no-pager -n 20
exit 1
