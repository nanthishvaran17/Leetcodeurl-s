#!/bin/bash
# ==============================================================================
# Nandha LeetCode Tracker — Server Network Firewall (UFW) + Fail2Ban Bot Jail
# ==============================================================================
# Locks down EC2/Ubuntu host ports (22, 80, 443 only), blocks bad bots/scanners
# logged to /var/log/nginx/waf_blocked.log at kernel firewall level via Fail2Ban,
# and protects SSH & Nginx auth endpoints against brute-force attacks.
# ==============================================================================
set -e

echo "=================================================================="
echo " NANDHA LEETCODE TRACKER — UFW & FAIL2BAN FIREWALL SETUP"
echo "=================================================================="

if [ "$EUID" -ne 0 ]; then
    echo "Please run as root: sudo bash scripts/setup_firewall.sh"
    exit 1
fi

echo "[1/4] Configuring UFW Firewall (SSH 22 + HTTP 80 + HTTPS 443 only)..."
apt-get update -qq
apt-get install -y -qq ufw fail2ban

ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp comment 'SSH Admin'
ufw allow 80/tcp comment 'Nginx HTTP'
ufw allow 443/tcp comment 'Nginx HTTPS'
ufw --force enable
ufw status verbose

echo "[2/4] Preparing Nginx WAF log & Fail2Ban filter for malicious bots/probes..."
touch /var/log/nginx/waf_blocked.log
chown www-data:adm /var/log/nginx/waf_blocked.log 2>/dev/null || chown nginx:adm /var/log/nginx/waf_blocked.log 2>/dev/null || true

cat > /etc/fail2ban/filter.d/nginx-leetcode-waf.conf << 'EOF'
[Definition]
failregex = ^<HOST> - \S+ \[[^\]]+\] "(?:GET|POST|HEAD|PUT|DELETE|OPTIONS) .*" (?:403|444) .*$
ignoreregex =
EOF

cat > /etc/fail2ban/filter.d/nginx-leetcode-rl.conf << 'EOF'
[Definition]
failregex = limiting requests, excess: .* by zone "leetcode_(?:auth|api)_rl", client: <HOST>,
ignoreregex =
EOF

echo "[3/4] Writing Fail2Ban jail.d/leetcode-tracker.local..."
cat > /etc/fail2ban/jail.d/leetcode-tracker.local << 'EOF'
[DEFAULT]
ignoreip = 127.0.0.1/8 ::1 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16
bantime  = 3600
findtime = 120
maxretry = 5

[sshd]
enabled  = true
port     = ssh
maxretry = 5
bantime  = 3600

[nginx-leetcode-waf]
enabled  = true
port     = http,https
filter   = nginx-leetcode-waf
logpath  = /var/log/nginx/waf_blocked.log
findtime = 120
maxretry = 4
bantime  = 3600

[nginx-leetcode-rl]
enabled  = true
port     = http,https
filter   = nginx-leetcode-rl
logpath  = /var/log/nginx/error.log
findtime = 60
maxretry = 12
bantime  = 1800
EOF

echo "[4/4] Enabling & verifying Fail2Ban jails..."
systemctl enable fail2ban
systemctl restart fail2ban
sleep 2
fail2ban-client status

echo "=================================================================="
echo " FIREWALL ACTIVE! UFW + Fail2Ban + Nginx WAF + FastAPI Edge WAF"
echo "=================================================================="
