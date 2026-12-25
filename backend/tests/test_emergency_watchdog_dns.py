import io
import socket
import urllib.error
from unittest.mock import patch

from backend.services import emergency_alert_service as eas


def test_offline_host_dns_blip_does_not_fire_leetcode_emergency_alert():
    """Local offline / Windows getaddrinfo 11001 must not trigger false LEETCODE_API alerts."""
    eas._CONSECUTIVE_FAIL_COUNTS["watchdog_leetcode_down"] = 1
    dns_exc = urllib.error.URLError(socket.gaierror(11001, "getaddrinfo failed"))

    with patch("backend.services.emergency_alert_service._is_test_environment", return_value=False), \
         patch("backend.services.emergency_alert_service.urllib.request.urlopen", side_effect=dns_exc), \
         patch("backend.services.emergency_alert_service._has_general_internet_connectivity", return_value=False), \
         patch("backend.services.emergency_alert_service.report_emergency_fault") as mock_report, \
         patch("backend.services.emergency_alert_service.time.sleep"):
        res = eas.run_emergency_watchdog_probe()

    assert eas._CONSECUTIVE_FAIL_COUNTS.get("watchdog_leetcode_down") == 0
    assert any("host_offline_or_dns_unavailable" in f for f in res["findings"])
    for call in mock_report.call_args_list:
        assert call.kwargs.get("fault_key") != "watchdog_leetcode_down"


def test_sustained_online_outage_fires_after_three_probes():
    """Genuine sustained HTTP 503 while host has internet triggers alert on 3rd consecutive failure."""
    eas._CONSECUTIVE_FAIL_COUNTS["watchdog_leetcode_down"] = 0
    http_503 = urllib.error.HTTPError(
        url="https://leetcode.com/graphql",
        code=503,
        msg="Service Unavailable",
        hdrs=None,
        fp=io.BytesIO(b""),
    )

    with patch("backend.services.emergency_alert_service._is_test_environment", return_value=False), \
         patch("backend.services.emergency_alert_service.urllib.request.urlopen", side_effect=http_503), \
         patch("backend.services.emergency_alert_service.report_emergency_fault") as mock_report, \
         patch("backend.services.emergency_alert_service.time.sleep"):
        eas.run_emergency_watchdog_probe()
        eas.run_emergency_watchdog_probe()
        assert all(c.kwargs.get("fault_key") != "watchdog_leetcode_down" for c in mock_report.call_args_list)

        eas.run_emergency_watchdog_probe()
        assert any(c.kwargs.get("fault_key") == "watchdog_leetcode_down" for c in mock_report.call_args_list)
