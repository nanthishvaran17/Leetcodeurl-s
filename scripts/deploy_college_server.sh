#!/usr/bin/env bash
# ==============================================================================
# Nandha LeetCode Intelligence — College Server Deployment & AWS Data Restore
# Target Host: 13.53.231.6 (http://13.53.231.6)
# Usage:
#   sudo bash scripts/deploy_college_server.sh [/var/tmp/aws_full_migration.tar.gz] [13.53.231.6]
# ==============================================================================
set -euo pipefail

BACKUP_ARCHIVE="${1:-}"
SERVER_IP="${2:-13.53.231.6}"
BASE_URL="http://${SERVER_IP}"
APP_DIR="/var/www/leetcode-tracker"
REPO_URL="https://github.com/nanthishvaran17/Leetcodeurl-s.git"
RUN_USER="${SUDO_USER:-$(id -un)}"
if [ "$RUN_USER" = "root" ]; then
    if id "www-data" >/dev/null 2>&1; then
        RUN_USER="www-data"
    fi
fi

if [ -z "$BACKUP_ARCHIVE" ]; then
    if [ -f "/var/tmp/aws_full_migration.tar.gz" ]; then
        BACKUP_ARCHIVE="/var/tmp/aws_full_migration.tar.gz"
    elif [ -f "$HOME/aws_full_migration.tar.gz" ]; then
        BACKUP_ARCHIVE="$HOME/aws_full_migration.tar.gz"
    fi
fi

echo "=================================================================="
echo " NANDHA LEETCODE INTELLIGENCE — COLLEGE SERVER SETUP ($BASE_URL)"
echo " App Dir: $APP_DIR | Service User: $RUN_USER"
echo "=================================================================="

echo "[1/7] Ensuring system dependencies (python3, venv, sqlite3, nginx, git, curl)..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq git python3 python3-venv python3-pip sqlite3 nginx curl tar gzip >/dev/null

echo "[2/7] Preparing repository at $APP_DIR..."
mkdir -p "$(dirname "$APP_DIR")"
if [ -d "$APP_DIR/.git" ]; then
    cd "$APP_DIR"
    git fetch origin
    git reset --hard origin/main
else
    rm -rf "$APP_DIR"
    git clone --branch main "$REPO_URL" "$APP_DIR"
    cd "$APP_DIR"
fi

echo "[3/7] Setting up Python virtualenv & dependencies..."
if [ ! -d "$APP_DIR/.venv" ]; then
    python3 -m venv "$APP_DIR/.venv"
fi
"$APP_DIR/.venv/bin/pip" install --upgrade pip --quiet
"$APP_DIR/.venv/bin/pip" install -r "$APP_DIR/requirements.txt" --quiet

echo "[4/7] Restoring AWS backup data (if archive present) & configuring .env..."
mkdir -p "$APP_DIR/data/backups" "$APP_DIR/data/attachments"

if [ -n "$BACKUP_ARCHIVE" ] && [ -f "$BACKUP_ARCHIVE" ]; then
    echo "   -> Extracting archive: $BACKUP_ARCHIVE"
    STAGING_DIR="/var/tmp/nec_restore_$$"
    rm -rf "$STAGING_DIR"
    mkdir -p "$STAGING_DIR"
    tar -xzf "$BACKUP_ARCHIVE" -C "$STAGING_DIR"

    if [ -f "$STAGING_DIR/leetcode_tracker.db" ]; then
        if [ -f "$APP_DIR/data/leetcode_tracker.db" ]; then
            PRE_BAK="$APP_DIR/data/backups/pre_college_restore_$(date +%Y%m%d_%H%M%S).db"
            cp "$APP_DIR/data/leetcode_tracker.db" "$PRE_BAK"
            echo "   -> Saved pre-restore safety copy: $PRE_BAK"
        fi
        rm -f "$APP_DIR/data/leetcode_tracker.db-wal" "$APP_DIR/data/leetcode_tracker.db-shm"
        cp -f "$STAGING_DIR/leetcode_tracker.db" "$APP_DIR/data/leetcode_tracker.db"
        echo "   -> Restored SQLite database."
    fi

    if [ -f "$STAGING_DIR/.env" ]; then
        cp -f "$STAGING_DIR/.env" "$APP_DIR/.env"
        echo "   -> Restored .env configuration."
    fi

    for jf in "$STAGING_DIR"/*firebase*.json; do
        [ -f "$jf" ] && cp -f "$jf" "$APP_DIR/$(basename "$jf")" && echo "   -> Restored $(basename "$jf")"
    done

    if [ -d "$STAGING_DIR/attachments" ]; then
        cp -rf "$STAGING_DIR/attachments/"* "$APP_DIR/data/attachments/" 2>/dev/null || true
        echo "   -> Restored attachments."
    fi

    rm -rf "$STAGING_DIR"
else
    echo "   -> Note: No migration archive passed/found at /var/tmp/aws_full_migration.tar.gz."
    if [ ! -f "$APP_DIR/.env" ] && [ -f "$APP_DIR/.env.example" ]; then
        cp "$APP_DIR/.env.example" "$APP_DIR/.env"
        echo "   -> Created .env from .env.example."
    fi
fi

# Safely update .env for College Server IP without bash expansion bugs
"$APP_DIR/.venv/bin/python3" - "$APP_DIR/.env" "$SERVER_IP" "$BASE_URL" << 'PYEOF'
import os, sys, secrets

env_path, server_ip, base_url = sys.argv[1], sys.argv[2], sys.argv[3]
lines = []
if os.path.exists(env_path):
    with open(env_path, "r", encoding="utf-8") as fh:
        lines = fh.read().splitlines()

updates = {
    "PRODUCTION_DOMAIN": server_ip,
    "FRONTEND_ORIGIN": base_url,
    "FRONTEND_URL": base_url,
    "BASE_SITE_URL": base_url,
    "VITE_API_URL": base_url,
    "BACKEND_URL": "http://127.0.0.1:8000",
    "CORS_ALLOWED_ORIGINS": f"{base_url},https://{server_ip},http://localhost:5173",
    "ALLOW_SQLITE_PROD": "true",
    "TZ": "Asia/Kolkata",
}

seen = set()
new_lines = []
for line in lines:
    stripped = line.strip()
    if stripped and not stripped.startswith("#") and "=" in line:
        k, v = line.split("=", 1)
        key = k.strip()
        if key in updates:
            new_lines.append(f"{key}={updates[key]}")
            seen.add(key)
            continue
    new_lines.append(line)

for k, v in updates.items():
    if k not in seen:
        new_lines.append(f"{k}={v}")

# Ensure non-empty strong SECRET_KEY / OTP_HMAC_SECRET if missing
kv = {l.split("=", 1)[0].strip(): l.split("=", 1)[1].strip() for l in new_lines if l.strip() and not l.strip().startswith("#") and "=" in l}
for sec_key in ("SECRET_KEY", "OTP_HMAC_SECRET"):
    cur = kv.get(sec_key, "")
    if not cur or cur.startswith("your-production-") or len(cur) < 32:
        val = secrets.token_urlsafe(48)
        new_lines = [l for l in new_lines if not (l.strip().startswith(sec_key + "="))]
        new_lines.append(f"{sec_key}={val}")

with open(env_path, "w", encoding="utf-8") as fh:
    fh.write("\n".join(new_lines) + "\n")
print("   -> Updated .env for", base_url)
PYEOF

chown -R "$RUN_USER":"$RUN_USER" "$APP_DIR/data"
chmod 600 "$APP_DIR/.env"

echo "[5/7] Running schema migrations & setting up systemd service..."
cd "$APP_DIR"
ALLOW_SQLITE_PROD=true "$APP_DIR/.venv/bin/python3" -c "from backend.migrate_db import run_db_migrations; run_db_migrations(); print('   -> DB migrations verified.')"

cat > /etc/systemd/system/leetcode-tracker.service << EOF
[Unit]
Description=Nandha LeetCode Institutional Tracker API & Sunday Autopilot Engine
After=network.target

[Service]
Type=simple
User=$RUN_USER
Group=$RUN_USER
WorkingDirectory=$APP_DIR
EnvironmentFile=$APP_DIR/.env
Environment=PYTHONUNBUFFERED=1
Environment=TZ=Asia/Kolkata
ExecStart=$APP_DIR/.venv/bin/uvicorn backend.main:app --host 127.0.0.1 --port 8000 --backlog 4096 --proxy-headers --forwarded-allow-ips='*' --timeout-keep-alive 30
Restart=always
RestartSec=5
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable leetcode-tracker.service
systemctl restart leetcode-tracker.service

echo "[6/7] Configuring Nginx HTTP reverse proxy ($BASE_URL)..."
cat > /etc/nginx/conf.d/00-leetcode-waf-zones.conf << 'WAFEOF'
limit_req_zone $binary_remote_addr zone=leetcode_auth_rl:10m rate=10r/s;
limit_req_zone $binary_remote_addr zone=leetcode_api_rl:20m rate=120r/s;
limit_req_status 429;

map $http_user_agent $is_bad_bot {
    default 0;
    ~*(sqlmap|nikto|nuclei|masscan|zgrab|nmap|acunetix|nessus|openvas|gobuster|dirbuster|feroxbuster|ffuf|wpscan|w3af|havij|skipfish|httrack|netsparker|appscan|webinspect|jaeles|subfinder|amass|censysinspect|shodan|libwww-perl|python-urllib|zmeu|morfeus|whatweb|hydra|medusa|patator|commix|xsstrike|arachni|scrapy|bytespider|gptbot|ccbot|claudebot|anthropic-ai|oai-searchbot|google-extended|perplexitybot|ahrefsbot|semrushbot|mj12bot|dotbot|petalbot|dataforseobot|blexbot|sogou|yandexbot) 1;
}
WAFEOF

cat > /etc/nginx/sites-available/leetcode-tracker << EOF
upstream leetcode_backend {
    server 127.0.0.1:8000;
    keepalive 32;
}

server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name ${SERVER_IP} _;

    root ${APP_DIR}/frontend/dist;
    index index.html;
    client_max_body_size 30M;
    server_tokens off;

    error_page 418 = @waf_blocked;
    if (\$is_bad_bot) {
        return 418;
    }
    location @waf_blocked {
        access_log /var/log/nginx/waf_blocked.log;
        return 403;
    }

    location ~ /\.(?!well-known) {
        access_log /var/log/nginx/waf_blocked.log;
        return 403;
    }

    location ~* ^/(?:wp-admin|wp-login|wp-content|wp-includes|wordpress|phpmyadmin|pma|adminer|cgi-bin|xmlrpc\.php|actuator|vendor/phpunit|eval-stdin\.php|_profiler|telescope|shell|cmd|solr|hudson|jenkins|server-status|server-info|backend|data|logs|scripts|nginx|deploy)(?:/|$) {
        access_log /var/log/nginx/waf_blocked.log;
        return 403;
    }

    location ~* \.(?:env|sql|sqlite|sqlite3|db|db-wal|db-shm|bak|old|orig|swp|swo|log|py|pyc|pyo|sh|bat|ps1|pem|key|crt|jks|keystore|pfx|p12|php|phtml|asp|aspx|jsp|cgi|pl|ya?ml|toml|ini|conf)$ {
        access_log /var/log/nginx/waf_blocked.log;
        return 403;
    }

    gzip on;
    gzip_static on;
    gzip_vary on;
    gzip_proxied any;
    gzip_comp_level 5;
    gzip_min_length 256;
    gzip_types text/plain text/css text/xml text/javascript application/json application/javascript application/x-javascript application/xml image/svg+xml;

    location ~* \.(?:css|js|webp|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot)$ {
        expires 1y;
        add_header Cache-Control "public, max-age=31536000, immutable";
        access_log off;
        try_files \$uri =404;
    }

    location = /ai-catalog.json {
        default_type application/ai-catalog+json;
        add_header Cache-Control "public, max-age=3600";
        try_files /ai-catalog.json =404;
    }

    location ^~ /.well-known/ {
        default_type application/json;
        add_header Cache-Control "public, max-age=3600";
        try_files \$uri =404;
    }

    location /api/ {
        proxy_pass http://leetcode_backend;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host \$host;
        proxy_cache_bypass \$http_upgrade;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_connect_timeout 30s;
        proxy_send_timeout 300s;
        proxy_read_timeout 300s;
    }

    location /ws {
        proxy_pass http://leetcode_backend;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "Upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_read_timeout 7200s;
        proxy_send_timeout 7200s;
    }

    location / {
        try_files \$uri \$uri/ /index.html;
        add_header Cache-Control "no-cache, must-revalidate";
    }
}
EOF

rm -f /etc/nginx/sites-enabled/default
ln -sf /etc/nginx/sites-available/leetcode-tracker /etc/nginx/sites-enabled/leetcode-tracker
nginx -t
systemctl enable nginx
systemctl reload nginx || systemctl restart nginx

if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
    ufw allow 80/tcp >/dev/null || true
    echo "   -> Allowed port 80/tcp in UFW."
fi

echo "[7/7] Verifying live health, APK download, and restored database counts..."
sleep 3
echo -n "   -> Local Uvicorn Health: "
curl -s http://127.0.0.1:8000/health && echo ""
echo -n "   -> Nginx API Health ($BASE_URL/api/health): "
curl -s "http://127.0.0.1/api/health" && echo ""
echo -n "   -> APK Download Header: "
curl -sI http://127.0.0.1/api/download/apk | grep -iE "HTTP|content-length|content-disposition" | tr '\r\n' ' ' && echo ""

ALLOW_SQLITE_PROD=true "$APP_DIR/.venv/bin/python3" - << 'PYEOF'
from sqlalchemy import func
from backend.database import SessionLocal
from backend.models import User, Student, WeeklySession
db = SessionLocal()
try:
    print("   -> Active Users/Staff:", db.query(User).filter(User.is_active == True).count())
    for role, cnt in db.query(User.role, func.count(User.id)).filter(User.is_active == True).group_by(User.role).all():
        print(f"      * {role}: {cnt}")
    print("   -> Active Students:", db.query(Student).filter(Student.is_active == True).count())
    print("   -> Weekly Contest Sessions:", db.query(WeeklySession).count())
finally:
    db.close()
PYEOF

echo "=================================================================="
echo " DEPLOYMENT COMPLETE! Portal is live at: $BASE_URL"
echo "=================================================================="
