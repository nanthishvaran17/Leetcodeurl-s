#!/bin/bash
set -e

echo "=== Nandha LeetCode Tracker - Nginx, SSL & Edge WAF Auto-Deployer ==="

# 1. Clean up conflicting conf.d files and install HTTP-level WAF & Rate-Limit zones
sudo rm -f /etc/nginx/conf.d/*.conf

sudo tee /etc/nginx/conf.d/00-leetcode-waf.conf > /dev/null << 'EOF'
# Per-IP Rate & Connection Limits (DDoS / Brute-Force / Bot Flood Guard + Campus NAT Safe)
limit_req_zone $binary_remote_addr zone=leetcode_api_rl:20m rate=120r/s;
limit_req_zone $binary_remote_addr zone=leetcode_auth_rl:10m rate=10r/s;
limit_conn_zone $binary_remote_addr zone=leetcode_ip_conn:10m;
limit_req_status 429;
limit_conn_status 429;

# Malicious vulnerability scanner, exploit bot & aggressive scraper detection
map $http_user_agent $is_malicious_bot {
    default 0;
    ~*(?:sqlmap|nikto|nuclei|masscan|zgrab|nmap|acunetix|nessus|openvas|gobuster|dirbuster|feroxbuster|ffuf|wpscan|w3af|havij|skipfish|httrack|netsparker|appscan|webinspect|jaeles|subfinder|amass|censysinspect|shodan|libwww-perl|python-urllib|zmeu|morfeus|whatweb|hydra|medusa|patator|commix|xsstrike|arachni|scrapy|bytespider|gptbot|ccbot|claudebot|anthropic-ai|oai-searchbot|google-extended|perplexitybot|ahrefsbot|semrushbot|mj12bot|dotbot|petalbot|dataforseobot|blexbot|sogou|yandexbot) 1;
}
EOF

# 2. Write hardened Nginx site configuration with File & Bot Firewall rules
sudo tee /etc/nginx/sites-available/default > /dev/null << 'EOF'
upstream leetcode_backend {
    server 127.0.0.1:8000;
    keepalive 32;
}

# 1. HTTP -> HTTPS Auto-Redirect (Port 80)
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name nandha-leetcode.duckdns.org _;

    error_page 418 = @waf_blocked;
    if ($is_malicious_bot) {
        return 418;
    }
    location @waf_blocked {
        access_log /var/log/nginx/waf_blocked.log;
        return 403;
    }

    # Block dotfile/config/exploit probes before HTTPS redirect (except ACME challenge)
    location ^~ /.well-known/acme-challenge/ {
        root /var/www/leetcode-tracker/frontend/dist;
    }
    location ~ /\.(?!well-known) {
        return 403;
    }
    location ~* ^/(?:wp-admin|wp-login|wp-content|wp-includes|wordpress|phpmyadmin|pma|adminer|cgi-bin|xmlrpc\.php|actuator|vendor/phpunit|_profiler|server-status|backend|data|logs|scripts|nginx|deploy)(?:/|$) {
        return 403;
    }

    location / {
        return 301 https://nandha-leetcode.duckdns.org$request_uri;
    }
}

# 2. Secure HTTPS Server (Port 443 with HTTP/2 + Edge WAF)
server {
    listen 443 ssl default_server;
    listen [::]:443 ssl default_server;
    http2 on;
    server_name nandha-leetcode.duckdns.org;

    root /var/www/leetcode-tracker/frontend/dist;
    index index.html;

    # SSL Certificates
    ssl_certificate /etc/letsencrypt/live/nandha-leetcode.duckdns.org/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/nandha-leetcode.duckdns.org/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers on;
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 1d;

    # Connection cap & timeouts (Slowloris / bot flood protection)
    limit_conn leetcode_ip_conn 80;
    client_body_timeout 15s;
    client_header_timeout 15s;
    send_timeout 30s;
    client_max_body_size 25M;

    # Security Headers (Best Practices 100/100)
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Cross-Origin-Opener-Policy "same-origin-allow-popups" always;

    # Drop scanner/exploit bots & forbidden HTTP methods at Nginx edge
    error_page 418 = @waf_blocked;
    if ($is_malicious_bot) {
        return 418;
    }
    if ($request_method !~ ^(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)$) {
        return 405;
    }

    # Block path traversal or null-byte smuggling
    if ($request_uri ~* "(?:\.\./|\.\.\\|%2e%2e|%252e|%00|/etc/passwd|/proc/self|union.*select)") {
        return 418;
    }

    location @waf_blocked {
        access_log /var/log/nginx/waf_blocked.log;
        return 403;
    }

    # Gzip Compression (Reduces CSS/JS/JSON transfer size by ~80%)
    gzip on;
    gzip_static on;
    gzip_vary on;
    gzip_proxied any;
    gzip_comp_level 5;
    gzip_min_length 256;
    gzip_types text/plain text/css text/xml text/javascript application/json application/javascript application/x-javascript application/xml image/svg+xml;

    open_file_cache max=1000 inactive=60s;
    open_file_cache_valid 30s;
    open_file_cache_min_uses 2;
    open_file_cache_errors on;

    # ── Firewall Layer: Block Sensitive Dotfiles, Source, DBs, Backups & CMS Exploits ──
    location ^~ /.well-known/ {
        default_type application/json;
        add_header Cache-Control "public, max-age=3600";
        try_files $uri =404;
    }

    location ~ /\.(?!well-known) {
        access_log /var/log/nginx/waf_blocked.log;
        return 403;
    }

    location ~* ^/(?:wp-admin|wp-login|wp-content|wp-includes|wordpress|phpmyadmin|pma|adminer|cgi-bin|xmlrpc\.php|actuator|vendor/phpunit|eval-stdin\.php|_profiler|telescope|shell|cmd|solr|hudson|jenkins|server-status|server-info|backend|data|logs|scripts|nginx|deploy)(?:/|$) {
        access_log /var/log/nginx/waf_blocked.log;
        return 403;
    }

    location ~* /(?:serviceAccountKey\.json|firebase-key\.json|requirements\.txt|pyproject\.toml|docker-compose(?:\.prod)?\.ya?ml|Dockerfile|alembic\.ini|scheduler\.lock|package(?:-lock)?\.json|tsconfig\.json|vite\.config\.ts|id_rsa|id_ed25519)$ {
        access_log /var/log/nginx/waf_blocked.log;
        return 403;
    }

    location ~* \.(?:env|sql|sqlite|sqlite3|db|db-wal|db-shm|bak|old|orig|swp|swo|log|py|pyc|pyo|sh|bat|ps1|pem|key|crt|jks|keystore|pfx|p12|php|phtml|asp|aspx|jsp|cgi|pl|ya?ml|toml|ini|conf)$ {
        access_log /var/log/nginx/waf_blocked.log;
        return 403;
    }

    # Static Assets Long-Term 1-Year Immutable Cache (0ms Reloads)
    location ~* \.(?:css|js|webp|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot)$ {
        expires 1y;
        add_header Cache-Control "public, max-age=31536000, immutable";
        access_log off;
        try_files $uri =404;
    }

    # ARD 1.0 Manifests for 4/4 Agentic Browsing
    location = /ai-catalog.json {
        default_type application/ai-catalog+json;
        add_header Cache-Control "public, max-age=3600";
        try_files /ai-catalog.json =404;
    }

    # Strict Brute-Force Rate Limiting on Login / OTP endpoints
    location ~ ^/api/auth/(?:login|send-otp|resend-otp|request-otp|verify-otp|admin/) {
        limit_req zone=leetcode_auth_rl burst=30 nodelay;
        proxy_pass http://leetcode_backend;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_connect_timeout 30s;
        proxy_send_timeout 60s;
        proxy_read_timeout 60s;
    }

    # Backend API Reverse Proxy (persistent keepalive pool + per-IP rate cap)
    location /api/ {
        limit_req zone=leetcode_api_rl burst=120 nodelay;
        proxy_pass http://leetcode_backend;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_buffering on;
        proxy_buffers 16 16k;
        proxy_buffer_size 16k;
        proxy_connect_timeout 30s;
        proxy_send_timeout 300s;
        proxy_read_timeout 300s;
    }

    # WebSocket Support
    location /ws {
        proxy_pass http://leetcode_backend;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "Upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
    }

    # SPA Client Routing (ETag 304 revalidation — instant loads on repeat visits)
    location / {
        try_files $uri $uri/ /index.html;
        add_header Cache-Control "no-cache, must-revalidate";
    }
}
EOF

# 3. Ensure symlink exists
sudo ln -sf /etc/nginx/sites-available/default /etc/nginx/sites-enabled/default

# 4. Ensure .env uses HTTPS canonical domain for FCM Webpush links and emails
if [ -f "/var/www/leetcode-tracker/.env" ] && [ -x "/var/www/leetcode-tracker/.venv/bin/python3" ]; then
    /var/www/leetcode-tracker/.venv/bin/python3 - "/var/www/leetcode-tracker/.env" << 'PYEOF'
import os, sys
env_path = sys.argv[1]
with open(env_path, "r", encoding="utf-8") as fh:
    lines = fh.read().splitlines()
updates = {
    "BASE_SITE_URL": "https://nandha-leetcode.duckdns.org",
    "FRONTEND_ORIGIN": "https://nandha-leetcode.duckdns.org",
}
seen = set()
new_lines = []
for line in lines:
    stripped = line.strip()
    if stripped and not stripped.startswith("#") and "=" in line:
        key = line.split("=", 1)[0].strip()
        if key in updates:
            new_lines.append(f"{key}={updates[key]}")
            seen.add(key)
            continue
    new_lines.append(line)
for k, v in updates.items():
    if k not in seen:
        new_lines.append(f"{k}={v}")
with open(env_path, "w", encoding="utf-8") as fh:
    fh.write("\n".join(new_lines) + "\n")
print("Updated .env BASE_SITE_URL and FRONTEND_ORIGIN to https://nandha-leetcode.duckdns.org")
PYEOF
fi

# 5. Test configuration
echo "Testing Nginx configuration..."
sudo nginx -t

# 5. Restart Nginx and app
echo "Restarting services..."
sudo systemctl restart nginx
sudo systemctl restart leetcode-tracker

echo ""
echo "=========================================================="
echo " SUCCESS! Website + Edge WAF Firewall is now live!"
echo " Visit: https://nandha-leetcode.duckdns.org"
echo "=========================================================="
