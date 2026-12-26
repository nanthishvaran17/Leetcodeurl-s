import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend.middleware.edge_waf import reset_waf_state, is_ip_waf_banned

client = TestClient(app)


@pytest.fixture(autouse=True)
def _clean_waf():
    reset_waf_state()
    yield
    reset_waf_state()


@pytest.mark.parametrize(
    "probe_path",
    [
        "/.env",
        "/.env.production",
        "/.git/config",
        "/.git/HEAD",
        "/.aws/credentials",
        "/.htaccess",
        "/serviceAccountKey.json",
        "/firebase-key.json",
        "/data/leetcode_tracker.db",
        "/leetcode_tracker.db-wal",
        "/backup.sql",
        "/backend/config.py",
        "/scripts/deploy_update.sh",
        "/wp-login.php",
        "/wp-admin/install.php",
        "/xmlrpc.php",
        "/phpmyadmin/index.php",
        "/cgi-bin/luci",
        "/actuator/env",
        "/vendor/phpunit/phpunit/src/Util/PHP/eval-stdin.php",
        "/assets/%2e%2e/%2e%2e/.env",
    ],
)
def test_blocks_sensitive_files_dotfiles_and_bot_probes(probe_path):
    res = client.get(probe_path, headers={"X-Real-IP": "198.51.100.42"})
    assert res.status_code == 403


def test_blocks_scanner_bot_user_agents():
    for ua in ["sqlmap/1.7.11#stable", "Mozilla/5.0 (compatible; Nuclei/3.0)", "Nikto/2.5.0", "masscan/1.3"]:
        res = client.get("/health", headers={"User-Agent": ua, "X-Real-IP": "198.51.100.55"})
        assert res.status_code == 403


def test_blocks_query_injection_and_lfi_probes():
    r_sqli = client.get("/api/public/stats?dept=CSE%20UNION%20SELECT%201,2,3", headers={"X-Real-IP": "198.51.100.77"})
    r_lfi = client.get("/api/public/stats?file=/etc/passwd", headers={"X-Real-IP": "198.51.100.78"})
    r_xss = client.get("/api/public/stats?q=<script>alert(1)</script>", headers={"X-Real-IP": "198.51.100.79"})
    assert r_sqli.status_code == 403
    assert r_lfi.status_code == 403
    assert r_xss.status_code == 403


def test_auto_bans_persistent_external_scanner_ip():
    attacker_ip = "203.0.113.99"
    for _ in range(5):
        res = client.get("/.env", headers={"X-Forwarded-For": attacker_ip})
        assert res.status_code == 403
    assert is_ip_waf_banned(attacker_ip) is True
    # Subsequent benign request from banned IP is also dropped
    res_health = client.get("/health", headers={"X-Forwarded-For": attacker_ip})
    assert res_health.status_code == 403


def test_allows_legitimate_app_and_well_known_routes():
    r_health = client.get("/health", headers={"User-Agent": "Mozilla/5.0 Chrome/131.0", "X-Real-IP": "203.0.113.10"})
    assert r_health.status_code == 200

    # Must not block /.well-known/ (ACME challenges, Digital Asset Links, AI catalog)
    r_wk = client.get("/.well-known/assetlinks.json", headers={"User-Agent": "Android/AssetLinks", "X-Real-IP": "203.0.113.10"})
    assert r_wk.status_code != 403

    r_stats = client.get("/api/public/stats", headers={"User-Agent": "Capacitor/7.0 okhttp/4.12", "X-Real-IP": "203.0.113.10"})
    assert r_stats.status_code == 200
