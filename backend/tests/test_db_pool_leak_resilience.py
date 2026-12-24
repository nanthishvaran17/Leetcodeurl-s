import ast
import asyncio
import pathlib
from unittest.mock import patch

import httpx
import pytest

from backend.database import _maybe_recover_exhausted_pool, engine, get_db
from backend.main import app


def _has_close_in_finally(stmts, var_name: str) -> bool:
    for st in stmts:
        if isinstance(st, ast.Try) and st.finalbody:
            for fnode in ast.walk(ast.Module(body=st.finalbody, type_ignores=[])):
                if (
                    isinstance(fnode, ast.Call)
                    and isinstance(fnode.func, ast.Attribute)
                    and fnode.func.attr == "close"
                    and isinstance(fnode.func.value, ast.Name)
                    and fnode.func.value.id == var_name
                ):
                    return True
    return False


def test_no_unprotected_sessionlocal_allocations_in_runtime_code():
    """
    AST check ensuring every runtime `SessionLocal()` call in `backend/`
    is opened via `with SessionLocal()` or followed immediately by `try ... finally: var.close()`.
    """
    backend_root = pathlib.Path(__file__).resolve().parent.parent
    allow_methods = {("master_contest_reconstruction_engine.py", "__init__")}
    leaks = []

    for py_path in sorted(backend_root.rglob("*.py")):
        rel_parts = py_path.relative_to(backend_root).parts
        if any(part in ("tests", "migrations", "scripts", "assets") for part in rel_parts):
            continue
        source = py_path.read_text(encoding="utf-8", errors="replace")
        tree = ast.parse(source, filename=str(py_path))

        parent_map = {}
        func_map = {}

        def _visit(node, cur_func=None):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                cur_func = node.name
            for child in ast.iter_child_nodes(node):
                parent_map[child] = node
                func_map[child] = cur_func
                _visit(child, cur_func)

        _visit(tree)

        for node in ast.walk(tree):
            if (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Name)
                and node.func.id == "SessionLocal"
            ):
                if (py_path.name, func_map.get(node)) in allow_methods:
                    continue

                par = parent_map.get(node)
                if isinstance(par, ast.withitem):
                    continue

                assign_stmt = None
                var_name = None
                cur = node
                while cur in parent_map:
                    if isinstance(cur, ast.Assign) and len(cur.targets) == 1 and isinstance(cur.targets[0], ast.Name):
                        assign_stmt = cur
                        var_name = cur.targets[0].id
                        break
                    if isinstance(cur, ast.AnnAssign) and isinstance(cur.target, ast.Name):
                        assign_stmt = cur
                        var_name = cur.target.id
                        break
                    cur = parent_map[cur]

                protected = False
                if assign_stmt and var_name:
                    # Check same block or enclosing If block siblings for `try ... finally: var.close()`
                    walker = assign_stmt
                    while walker in parent_map:
                        block_parent = parent_map[walker]
                        for attr in ("body", "orelse", "finalbody"):
                            stmts = getattr(block_parent, attr, None)
                            if isinstance(stmts, list) and walker in stmts:
                                idx = stmts.index(walker)
                                if _has_close_in_finally(stmts[idx + 1 :], var_name):
                                    protected = True
                                    break
                        if protected:
                            break
                        if isinstance(block_parent, ast.Try) and block_parent.finalbody and _has_close_in_finally([block_parent], var_name):
                            protected = True
                            break
                        walker = block_parent

                if not protected:
                    leaks.append(f"{py_path.relative_to(backend_root)}:{node.lineno} ({func_map.get(node)})")

    assert leaks == [], f"Found unprotected SessionLocal() allocations: {leaks}"


def test_master_contest_reconstruction_engine_context_manager_closes_db():
    from backend.services.master_contest_reconstruction_engine import MasterContestReconstructionEngine

    before = engine.pool.checkedout()
    with MasterContestReconstructionEngine() as recon:
        assert recon.db is not None
    assert recon.db is None
    assert engine.pool.checkedout() == before


def test_contest_classifier_releases_db_on_query_exception():
    from backend.services.contest_classifier import get_official_contest_problems

    before = engine.pool.checkedout()
    with patch("sqlalchemy.orm.session.Session.query", side_effect=RuntimeError("boom")):
        res = get_official_contest_problems("weekly-contest-99999")
    assert isinstance(res, list)
    assert engine.pool.checkedout() == before


def test_pool_saturation_recovery_cooldown_and_engine_dispose():
    import backend.database as db_mod

    db_mod._LAST_POOL_DISPOSE_AT = 0.0
    dispose_calls = []
    with patch.object(engine, "dispose", side_effect=lambda: dispose_calls.append(1)):
        _maybe_recover_exhausted_pool(
            TimeoutError("QueuePool limit of size 25 overflow 20 reached, connection timed out")
        )
        _maybe_recover_exhausted_pool(
            TimeoutError("QueuePool limit of size 25 overflow 20 reached, connection timed out")
        )
        _maybe_recover_exhausted_pool(ValueError("unrelated error"))

    assert len(dispose_calls) == 1


@pytest.mark.asyncio
async def test_concurrent_notification_delete_and_leaderboard_do_not_leak_pool():
    before = engine.pool.checkedout()
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        async def _hit_routes(idx: int):
            r1 = await client.delete(f"/api/notifications/NOTIF_NONEXISTENT_{idx}")
            r2 = await client.get("/api/students/leaderboard-fast?limit=10")
            r3 = await client.get("/api/leaderboard?limit=10")
            return (r1.status_code, r2.status_code, r3.status_code)

        results = await asyncio.gather(*[_hit_routes(i) for i in range(18)])

    for s_del, s_fast, s_lb in results:
        assert s_del in (401, 403, 404, 200)
        assert s_fast == 200
        assert s_lb == 200

    assert engine.pool.checkedout() == before


def test_get_db_does_not_hang_with_raw_connection_on_queuepool_timeout():
    gen = get_db()
    _ = next(gen)
    with patch("backend.database._maybe_recover_exhausted_pool") as mock_recover:
        with pytest.raises(TimeoutError):
            gen.throw(TimeoutError("QueuePool limit of size 25 overflow 20 reached"))
        mock_recover.assert_called_once()
