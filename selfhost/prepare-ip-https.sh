#!/bin/bash
# Requires the owner's acceptance of the CA subscriber agreement before use.
set -euo pipefail
ip_address=${1:?Pass the server public IPv4 address}
python3 -c 'import ipaddress,sys; assert ipaddress.ip_address(sys.argv[1]).is_global' "$ip_address"
export DEBIAN_FRONTEND=noninteractive
apt-get install -y -qq python3-venv
python3 -m venv /opt/pigpig/certbot
/opt/pigpig/certbot/bin/pip install --disable-pip-version-check 'certbot==5.10.0'
install -d -m 755 /var/lib/pigpig-acme/.well-known/acme-challenge
printf 'pigpig-acme-ready\n' > /var/lib/pigpig-acme/.well-known/acme-challenge/pigpig-ready
cat > /etc/nginx/sites-available/pigpig-ip <<NGINX
server {
  listen 80;
  server_name $ip_address;
  location /.well-known/acme-challenge/ { root /var/lib/pigpig-acme; }
  location / { return 503; }
}
NGINX
ln -sfn /etc/nginx/sites-available/pigpig-ip /etc/nginx/sites-enabled/pigpig-ip
nginx -t
systemctl reload nginx
echo PIGPIG_IP_CHALLENGE_READY
