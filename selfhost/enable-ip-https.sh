#!/bin/bash
# Run only after prepare-ip-https.sh and an external port-80 challenge check.
# The owner must approve the certificate subscriber agreement before running.
set -euo pipefail
ip_address=${1:?Pass the server public IPv4 address}
python3 -c 'import ipaddress,sys; assert ipaddress.ip_address(sys.argv[1]).is_global' "$ip_address"
/opt/pigpig/certbot/bin/certbot certonly --non-interactive --agree-tos \
  --register-unsafely-without-email --preferred-profile shortlived \
  --webroot -w /var/lib/pigpig-acme --ip-address "$ip_address" --cert-name pigpig-ip
cat > /etc/nginx/sites-available/pigpig-ip <<NGINX
map \$http_upgrade \$pigpig_connection_upgrade { default upgrade; '' close; }
server {
  listen 80;
  server_name $ip_address;
  location /.well-known/acme-challenge/ { root /var/lib/pigpig-acme; }
  location / { return 308 https://$ip_address\$request_uri; }
}
server {
  listen 443 ssl;
  server_name $ip_address;
  ssl_certificate /etc/letsencrypt/live/pigpig-ip/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/pigpig-ip/privkey.pem;
  ssl_protocols TLSv1.2 TLSv1.3;
  client_max_body_size 12m;
  add_header X-Content-Type-Options nosniff always;
  add_header Referrer-Policy same-origin always;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $ip_address;
    proxy_set_header X-Forwarded-Host $ip_address;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Real-IP \$remote_addr;
    proxy_set_header CF-Connecting-IP "";
    proxy_set_header Upgrade \$http_upgrade;
    proxy_set_header Connection \$pigpig_connection_upgrade;
    proxy_buffering off;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
  }
}
NGINX
nginx -t
python3 - "$ip_address" <<'PY'
from pathlib import Path
import sys
p=Path('/etc/pigpig/runtime.env')
lines=p.read_text().splitlines()
lines=[f'PIGPIG_ORIGIN="https://{sys.argv[1]}"' if line.startswith('PIGPIG_ORIGIN=') else line for line in lines]
p.write_text('\n'.join(lines)+'\n');p.chmod(0o600)
PY
cat > /etc/systemd/system/pigpig-certificate-renew.service <<'SERVICE'
[Unit]
Description=Renew the PigPig short-lived IP certificate
[Service]
Type=oneshot
ExecStart=/opt/pigpig/certbot/bin/certbot renew --quiet --deploy-hook "systemctl reload nginx"
SERVICE
cat > /etc/systemd/system/pigpig-certificate-renew.timer <<'TIMER'
[Unit]
Description=Check the PigPig certificate twice daily
[Timer]
OnCalendar=*-*-* 00,12:00:00
RandomizedDelaySec=30m
Persistent=true
[Install]
WantedBy=timers.target
TIMER
systemctl daemon-reload
systemctl restart pigpig
systemctl reload nginx
systemctl enable --now pigpig-certificate-renew.timer
echo PIGPIG_IP_HTTPS_ENABLED
