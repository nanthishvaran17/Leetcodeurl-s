"""AWS EC2 host restart operations."""

from __future__ import annotations

import json
import re
from urllib.request import Request, urlopen

_IMDS_BASE_URL = "http://169.254.169.254/latest"


def _get_current_ec2_identity() -> tuple[str, str]:
    token_request = Request(
        f"{_IMDS_BASE_URL}/api/token",
        method="PUT",
        headers={"X-aws-ec2-metadata-token-ttl-seconds": "60"},
    )
    try:
        with urlopen(token_request, timeout=2) as response:
            token = response.read().decode("utf-8").strip()
        if not token:
            raise RuntimeError("EC2 instance metadata returned an empty token.")

        identity_request = Request(
            f"{_IMDS_BASE_URL}/dynamic/instance-identity/document",
            headers={"X-aws-ec2-metadata-token": token},
        )
        with urlopen(identity_request, timeout=2) as response:
            identity = json.loads(response.read().decode("utf-8"))
    except (OSError, TimeoutError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise RuntimeError("Could not verify that this service is running on AWS EC2.") from exc

    if not isinstance(identity, dict):
        raise RuntimeError("AWS EC2 instance identity metadata is invalid.")

    instance_id = identity.get("instanceId")
    region = identity.get("region")
    if (
        not isinstance(instance_id, str)
        or not re.fullmatch(r"i-[0-9a-f]{8,17}", instance_id)
        or not isinstance(region, str)
        or not re.fullmatch(r"[a-z]{2}(?:-gov)?-[a-z]+-\d", region)
    ):
        raise RuntimeError("AWS EC2 instance identity metadata is invalid.")

    return instance_id, region


def restart_current_ec2_host() -> str:
    instance_id, region = _get_current_ec2_identity()

    try:
        import boto3
        from botocore.exceptions import BotoCoreError, ClientError
    except ImportError as exc:
        raise RuntimeError("AWS SDK is unavailable; install the declared boto3 dependency.") from exc

    try:
        boto3.client("ec2", region_name=region).reboot_instances(InstanceIds=[instance_id])
    except ClientError as exc:
        error_code = exc.response.get("Error", {}).get("Code", "Unknown")
        if error_code in {"AccessDenied", "AccessDeniedException", "UnauthorizedOperation"}:
            raise RuntimeError(
                "The EC2 instance role must allow ec2:RebootInstances."
            ) from exc
        raise RuntimeError(f"AWS rejected the EC2 restart request ({error_code}).") from exc
    except BotoCoreError as exc:
        raise RuntimeError("Could not send the EC2 restart request to AWS.") from exc

    return instance_id
