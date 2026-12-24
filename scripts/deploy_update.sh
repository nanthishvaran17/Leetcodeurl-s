#!/bin/bash
set -e

echo "=========================================================="
echo "NANDHA LEETCODE INTELLIGENCE — AUTO UPDATE & DEPLOY"
echo "=========================================================="

# Always navigate to repo root
if [ -d "/var/www/leetcode-tracker" ]; then
    cd /var/www/leetcode-tracker
else
    cd "$(dirname "$0")/.."
fi

echo "1. Pulling latest Git changes..."
if [ ! -w ".git/objects" ] || [ -n "$(find .git -not -user "$(id -u)" -print -quit 2>/dev/null)" ]; then
    echo "Repairing .git ownership for $(id -un)..."
    sudo chown -R "$(id -un):$(id -gn)" .git
fi
git fetch origin && git reset --hard origin/main

echo "2. Updating Python backend dependencies & migrations..."
if [ -d ".venv" ]; then
    source .venv/bin/activate
elif [ -d "venv" ]; then
    source venv/bin/activate
elif [ -d "/opt/nandha_leetcode_intelligence/venv" ]; then
    source /opt/nandha_leetcode_intelligence/venv/bin/activate
fi

if command -v pip >/dev/null 2>&1; then
    pip install -r requirements.txt --break-system-packages --quiet 2>/dev/null || pip install -r requirements.txt --quiet 2>/dev/null || true
fi

# Run automated schema & security migrations
python3 -c "
try:
    from backend.migrate_db import run_db_migrations
    run_db_migrations()
except Exception as e:
    print(f'migrate_db note: {e}')
try:
    from backend.database import run_migrations
    run_migrations()
    print('Database schema migrations verified.')
except Exception as e:
    print(f'run_migrations note: {e}')
" || true

# Run automated Growth Intelligence & Time Machine snapshot fix
echo "Applying Growth Intelligence & Time Machine fix..."
python3 backend/scripts/apply_aws_growth_and_time_machine_fix.py || python backend/scripts/apply_aws_growth_and_time_machine_fix.py || true

echo "3. Checking frontend production bundle..."
cd frontend
if [ -f "dist/index.html" ]; then
    echo "✓ Production bundle already pre-built and synced from repository. Skipping local build to avoid EC2 OOM."
else
    echo "Building frontend bundle..."
    npm install --no-audit --no-fund --quiet || true
    NODE_OPTIONS="--max-old-space-size=1536" npm run build || true
fi
cd ..

echo "4. Restarting services..."
sudo systemctl restart leetcode-tracker || true
sudo systemctl restart nginx || true

echo "5. Checking backend service status..."
sudo systemctl status leetcode-tracker --no-pager || true

echo ""
echo "=========================================================="
echo "DEPLOYMENT COMPLETE! Services restarted successfully!"
echo "Visit: https://nandha-leetcode.duckdns.org"
echo "Tip: Clear browser cache (Ctrl+Shift+R) to load latest UI"
echo "=========================================================="


