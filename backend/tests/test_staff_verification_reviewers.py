from types import SimpleNamespace

import pytest

from backend.routes.staff_verification import _is_reviewer


@pytest.mark.parametrize(
    ("role", "expected"),
    [
        ("Administrator", True),
        ("admin", True),
        ("Department HOD", True),
        ("Placement Coordinator", False),
    ],
)
def test_staff_verification_reviewer_roles_match_review_board(role, expected):
    user = SimpleNamespace(role=role, override_role=None)

    assert _is_reviewer(user) is expected
