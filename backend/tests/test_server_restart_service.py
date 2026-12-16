import json
import sys
from types import ModuleType

from backend.services import server_restart_service


class _MetadataResponse:
    def __init__(self, value: bytes):
        self.value = value

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return None

    def read(self):
        return self.value


def test_current_ec2_identity_uses_imdsv2(monkeypatch):
    requests = []
    responses = [
        _MetadataResponse(b"test-token"),
        _MetadataResponse(
            json.dumps({"instanceId": "i-0123456789abcdef0", "region": "ap-south-1"}).encode()
        ),
    ]

    def fake_urlopen(request, timeout):
        requests.append((request, timeout))
        return responses.pop(0)

    monkeypatch.setattr(server_restart_service, "urlopen", fake_urlopen)

    assert server_restart_service._get_current_ec2_identity() == (
        "i-0123456789abcdef0",
        "ap-south-1",
    )
    assert requests[0][0].get_method() == "PUT"
    assert requests[0][0].get_header("X-aws-ec2-metadata-token-ttl-seconds") == "60"
    assert requests[1][0].get_header("X-aws-ec2-metadata-token") == "test-token"
    assert all(timeout == 2 for _, timeout in requests)


def test_restart_current_ec2_host_targets_only_metadata_instance(monkeypatch):
    calls = []

    class FakeClient:
        def reboot_instances(self, **kwargs):
            calls.append(kwargs)

    fake_boto3 = ModuleType("boto3")
    fake_boto3.client = lambda service, region_name: (
        calls.append({"service": service, "region_name": region_name}) or FakeClient()
    )

    fake_botocore = ModuleType("botocore")
    fake_botocore.__path__ = []
    fake_exceptions = ModuleType("botocore.exceptions")

    class FakeBotoCoreError(Exception):
        pass

    class FakeClientError(FakeBotoCoreError):
        pass

    fake_exceptions.BotoCoreError = FakeBotoCoreError
    fake_exceptions.ClientError = FakeClientError
    monkeypatch.setitem(sys.modules, "boto3", fake_boto3)
    monkeypatch.setitem(sys.modules, "botocore", fake_botocore)
    monkeypatch.setitem(sys.modules, "botocore.exceptions", fake_exceptions)
    monkeypatch.setattr(
        server_restart_service,
        "_get_current_ec2_identity",
        lambda: ("i-0123456789abcdef0", "ap-south-1"),
    )

    assert server_restart_service.restart_current_ec2_host() == "i-0123456789abcdef0"
    assert calls == [
        {"service": "ec2", "region_name": "ap-south-1"},
        {"InstanceIds": ["i-0123456789abcdef0"]},
    ]
