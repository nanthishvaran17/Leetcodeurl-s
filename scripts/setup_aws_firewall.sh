#!/bin/bash
# ==============================================================================
# NANDHA LEETCODE TRACKER — AWS EC2 OS FIREWALL (UFW) + FAIL2BAN BOT BLOCKER
# Blocks external port scans, SSH brute-force, HTTP floods, and automated
# scanner bots probing sensitive files (.env, .git, .db, wp-*, .php, etc.).
#
# Run on AWS EC2 Ubuntu:
#   sudo bash scripts/setup_aws_firewall.sh
# ==============================================================================
set -euo pipefail

if [ "${EUID}" -ne 0 ]; then
    echo "Please run with sudo: sudo bash scripts/setup_aws_firewall.sh"
    exit 1
fi

echo "=========================================================="
echo " NANDHA LEETCODE — AWS EC2 FIREWALL & BOT SHIELD SETUP"
echo "=========================================================="

echo "[1/5] Installing ufw and fail2ban..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ufw fail2ban

echo "[2/5] Configuring UFW OS Firewall (SSH 22, HTTP 80, HTTPS 443 only)..."
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp comment 'SSH Admin Access'
ufw allow 80/tcp comment 'Nginx HTTP'
ufw allow 443/tcp comment 'Nginx HTTPS'
# Ensure internal FastAPI port 8000 is never directly exposed outside localhost
ufw deny 8000/tcp comment 'Block direct uvicorn access' || true
ufw --force enable

echo "[3/5] Hardening Linux kernel network sysctl protections..."
cat > /etc/sysctl.d/99-leetcode-firewall.conf << 'EOF'
# SYN flood & IP spoofing protection
net.ipv4.tcp_syncookies = 1
net.ipv4.conf.all.rp_filter = 1
net.ipv4.conf.default.rp_filter = 1
net.ipv4.conf.all.accept_redirects = 0
net.ipv4.conf.default.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.icmp_echo_ignore_broadcasts = 1
EOF
sysctl --system >/dev/null 2>&1 || true

echo "[4/5] Deploying Fail2Ban Bot-Probe & Rate-Limit Jails..."
touch /var/log/nginx/waf_blocked.log /var/log/nginx/access.log /var/log/nginx/error.log
chown www-data:adm /var/log/nginx/waf_blocked.log || true

cat > /etc/fail2ban/filter.d/leetcode-bot-waf.conf << 'EOF'
# Matches automated scanner & file-harvesting hits blocked at Nginx WAF (waf_blocked.log or HTTP 403 on probes)
[Definition]
failregex = ^<HOST> - \S+ \[[^\]]+\] "(?:GET|POST|HEAD|OPTIONS|PUT|DELETE|PATCH|PROPFIND|TRACE) (?:/\.env|/\.git|/\.aws|/\.ssh|/wp-|/phpmyadmin|/pma|/adminer|/cgi-bin|/xmlrpc|/actuator|/vendor/phpunit|/backend|/data/|/logs/|/scripts/|[^\s]*\.(?:env|sql|sqlite3?|db|bak|old|log|py|sh|pem|key|jks|php|aspx?|jsp|cgi))[^\"]*" (?:403|404|405|444)
            ^<HOST> - \S+ \[[^\]]+\] "[^\"]*" 403 [0-9]+ "[^\"]*" "[^\"]*(?:sqlmap|nikto|nuclei|masscan|zgrab|nmap|acunetix|nessus|gobuster|dirbuster|feroxbuster|ffuf|wpscan|shodan|censysinspect)"
ignoreregex = ^<HOST> - \S+ \[[^\]]+\] "GET /\.well-known/
EOF

cat > /etc/fail2ban/jail.d/leetcode-firewall.local << 'EOF'
[DEFAULT]
ignoreip = 127.0.0.1/8 ::1
bantime = 24h
findtime = 10m
maxretry = 5
banaction = ufw
backend = auto

[sshd]
enabled = true
port = ssh
maxretry = 5
bantime = 2h

[leetcode-bot-waf]
enabled = true
port = http,https
filter = leetcode-bot-waf
logpath = /var/log/nginx/waf_blocked.log
          /var/log/nginx/access.log
maxretry = 4
findtime = 5m
bantime = 24h

[nginx-limit-req]
enabled = true
port = http,https
filter = nginx-limit-req
logpath = /var/log/nginx/error.log
maxretry = 8
findtime = 2m
bantime = 30m
EOF

systemctl enable fail2ban
systemctl restart fail2ban

echo "[5/5] Updating Nginx WAF rules if certificates exist..."
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -f "/etc/letsencrypt/live/nandha-leetcode.duckdns.org/fullchain.pem" ]; then
    bash "${SCRIPT_DIR}/deploy_nginx_ssl.sh"
else
    echo "SSL cert path not found on this host — skipping Nginx site overwrite."
fi

echo ""
echo "=========================================================="
echo " FIREWALL ACTIVE! Verification Status:"
echo "=========================================================="
ufw status verbose
echo ""
fail2ban-client status
echo ""
fail2ban-client status leetcode-bot-waf || true
