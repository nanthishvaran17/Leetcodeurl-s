"""
Live AWS / Host Server Telemetry Service.
Collects 100% real OS, disk storage, RAM, swap, CPU load, process count, uptime,
database & backup storage metrics, and Linux update/reboot flags without dummy data.
"""

from __future__ import annotations

import os
import platform
import re
import shutil
import socket
import time
from pathlib import Path
from typing import Any, Dict, Optional

from backend.config import settings
from backend.database import db_url


def _format_uptime(seconds: Optional[float]) -> Optional[str]:
    if seconds is None or seconds < 0:
        return None
    total = int(seconds)
    days, rem = divmod(total, 86400)
    hours, rem = divmod(rem, 3600)
    mins, _ = divmod(rem, 60)
    parts = []
    if days > 0:
        parts.append(f"{days}d")
    if hours > 0 or days > 0:
        parts.append(f"{hours}h")
    parts.append(f"{mins}m")
    return " ".join(parts)


def _dir_size_and_count(path: Path) -> tuple[float, int]:
    total_bytes = 0
    count = 0
    if not path.exists() or not path.is_dir():
        return 0.0, 0
    try:
        for entry in os.scandir(path):
            if entry.is_file(follow_symlinks=False):
                total_bytes += entry.stat(follow_symlinks=False).st_size
                count += 1
    except OSError:
        pass
    return round(total_bytes / (1024 * 1024), 2), count


def _read_proc_meminfo() -> Dict[str, int]:
    info: Dict[str, int] = {}
    meminfo_path = Path("/proc/meminfo")
    if not meminfo_path.exists():
        return info
    try:
        for line in meminfo_path.read_text(encoding="utf-8", errors="ignore").splitlines():
            if ":" not in line:
                continue
            key, val_part = line.split(":", 1)
            tokens = val_part.strip().split()
            if tokens and tokens[0].isdigit():
                info[key.strip()] = int(tokens[0])
    except OSError:
        pass
    return info


def _get_local_ip(hostname: str) -> Optional[str]:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect(("10.255.255.255", 1))
            ip = s.getsockname()[0]
            if ip:
                return ip
        finally:
            s.close()
    except OSError:
        pass
    try:
        return socket.gethostbyname(hostname)
    except OSError:
        return None


def get_live_server_telemetry() -> Dict[str, Any]:
    """
    Collects authentic host/server resource metrics at request time.
    """
    try:
        import psutil  # type: ignore
    except ImportError:
        psutil = None

    repo_root = Path(__file__).resolve().parents[2]
    is_linux = platform.system().lower() == "linux"
    mount_target = "/" if is_linux else (os.path.splitdrive(str(repo_root))[0] + os.sep or str(repo_root))

    # 1. Disk Storage (/ on AWS Ubuntu, workspace drive on Windows)
    disk_data: Dict[str, Any] = {
        "mount": mount_target,
        "total_gb": None,
        "used_gb": None,
        "free_gb": None,
        "used_pct": None,
    }
    try:
        usage = shutil.disk_usage(mount_target)
        total_b = usage.total
        used_b = usage.used
        free_b = usage.free
        disk_data.update({
            "total_gb": round(total_b / (1024 ** 3), 2),
            "used_gb": round(used_b / (1024 ** 3), 2),
            "free_gb": round(free_b / (1024 ** 3), 2),
            "used_pct": round((used_b / total_b) * 100.0, 1) if total_b > 0 else 0.0,
        })
    except OSError:
        pass

    # 2. RAM & Swap Memory
    ram_data: Dict[str, Any] = {
        "total_mb": None,
        "used_mb": None,
        "available_mb": None,
        "total_gb": None,
        "used_gb": None,
        "used_pct": None,
    }
    swap_data: Dict[str, Any] = {
        "total_mb": None,
        "used_mb": None,
        "used_pct": None,
    }

    meminfo = _read_proc_meminfo() if is_linux else {}
    if meminfo and "MemTotal" in meminfo:
        total_kb = meminfo["MemTotal"]
        avail_kb = meminfo.get(
            "MemAvailable",
            meminfo.get("MemFree", 0) + meminfo.get("Buffers", 0) + meminfo.get("Cached", 0),
        )
        used_kb = max(0, total_kb - avail_kb)
        ram_data.update({
            "total_mb": round(total_kb / 1024.0, 1),
            "used_mb": round(used_kb / 1024.0, 1),
            "available_mb": round(avail_kb / 1024.0, 1),
            "total_gb": round(total_kb / (1024.0 * 1024.0), 2),
            "used_gb": round(used_kb / (1024.0 * 1024.0), 2),
            "used_pct": round((used_kb / total_kb) * 100.0, 1) if total_kb > 0 else 0.0,
        })
        swap_total_kb = meminfo.get("SwapTotal", 0)
        swap_free_kb = meminfo.get("SwapFree", 0)
        swap_used_kb = max(0, swap_total_kb - swap_free_kb)
        swap_data.update({
            "total_mb": round(swap_total_kb / 1024.0, 1),
            "used_mb": round(swap_used_kb / 1024.0, 1),
            "used_pct": round((swap_used_kb / swap_total_kb) * 100.0, 1) if swap_total_kb > 0 else 0.0,
        })
    elif psutil is not None:
        vm = psutil.virtual_memory()
        ram_data.update({
            "total_mb": round(vm.total / (1024 ** 2), 1),
            "used_mb": round(vm.used / (1024 ** 2), 1),
            "available_mb": round(vm.available / (1024 ** 2), 1),
            "total_gb": round(vm.total / (1024 ** 3), 2),
            "used_gb": round(vm.used / (1024 ** 3), 2),
            "used_pct": round(float(vm.percent), 1),
        })
        sm = psutil.swap_memory()
        swap_data.update({
            "total_mb": round(sm.total / (1024 ** 2), 1),
            "used_mb": round(sm.used / (1024 ** 2), 1),
            "used_pct": round(float(sm.percent), 1) if sm.total > 0 else 0.0,
        })

    # 3. CPU Load & Core Count
    cpu_cores = os.cpu_count()
    load_1m: Optional[float] = None
    load_5m: Optional[float] = None
    load_15m: Optional[float] = None
    try:
        l1, l5, l15 = os.getloadavg()
        load_1m, load_5m, load_15m = round(l1, 2), round(l5, 2), round(l15, 2)
    except (AttributeError, OSError):
        if psutil is not None and hasattr(psutil, "getloadavg"):
            try:
                l1, l5, l15 = psutil.getloadavg()
                load_1m, load_5m, load_15m = round(l1, 2), round(l5, 2), round(l15, 2)
            except Exception:
                pass

    cpu_pct: Optional[float] = None
    if psutil is not None:
        try:
            cpu_pct = round(float(psutil.cpu_percent(interval=0.05)), 1)
        except Exception:
            cpu_pct = None
    elif load_1m is not None and cpu_cores:
        cpu_pct = round(min(100.0, (load_1m / max(cpu_cores, 1)) * 100.0), 1)

    # 4. Processes & Backend Process RSS
    process_count: Optional[int] = None
    if is_linux and Path("/proc").exists():
        try:
            process_count = sum(1 for entry in os.listdir("/proc") if entry.isdigit())
        except OSError:
            pass
    elif psutil is not None:
        try:
            process_count = len(psutil.pids())
        except Exception:
            pass

    backend_rss_mb: Optional[float] = None
    if is_linux and Path("/proc/self/status").exists():
        try:
            for line in Path("/proc/self/status").read_text(encoding="utf-8", errors="ignore").splitlines():
                if line.startswith("VmRSS:"):
                    parts = line.split()
                    if len(parts) >= 2 and parts[1].isdigit():
                        backend_rss_mb = round(int(parts[1]) / 1024.0, 1)
                    break
        except OSError:
            pass
    elif psutil is not None:
        try:
            backend_rss_mb = round(psutil.Process(os.getpid()).memory_info().rss / (1024 ** 2), 1)
        except Exception:
            pass

    # 5. Uptime & Host Info
    uptime_seconds: Optional[float] = None
    if is_linux and Path("/proc/uptime").exists():
        try:
            uptime_seconds = float(Path("/proc/uptime").read_text(encoding="utf-8").split()[0])
        except Exception:
            pass
    elif psutil is not None:
        try:
            uptime_seconds = max(0.0, time.time() - float(psutil.boot_time()))
        except Exception:
            pass

    hostname = socket.gethostname()
    local_ip = _get_local_ip(hostname)

    # 6. Ubuntu Package Updates / Reboot Required Flags
    reboot_required = Path("/var/run/reboot-required").exists() if is_linux else False
    pending_updates: Optional[int] = None
    if is_linux:
        upd_file = Path("/var/lib/update-notifier/updates-available")
        if upd_file.exists():
            try:
                txt = upd_file.read_text(encoding="utf-8", errors="ignore")
                m = re.search(r"(\d+)\s+updates?\s+can\s+be\s+applied", txt)
                if m:
                    pending_updates = int(m.group(1))
            except OSError:
                pass

    # 7. Application Storage Breakdown (Database, Backups, Logs, Reports)
    db_engine = "PostgreSQL" if ("postgres" in (db_url or "").lower()) else "SQLite"
    db_size_mb: Optional[float] = None
    if db_engine == "SQLite":
        raw_path = (db_url or "").replace("sqlite:///", "", 1)
        candidates = [Path(raw_path), Path(raw_path + "-wal"), Path(raw_path + "-shm")]
        tot_db_bytes = sum(p.stat().st_size for p in candidates if p.exists() and p.is_file())
        db_size_mb = round(tot_db_bytes / (1024 * 1024), 2)

    backups_dir = Path(getattr(settings, "BACKUP_DIR", None) or (repo_root / "data" / "backups"))
    backups_size_mb, backups_count = _dir_size_and_count(backups_dir)
    logs_size_mb, _ = _dir_size_and_count(repo_root / "logs")
    reports_size_mb, _ = _dir_size_and_count(repo_root / "reports")

    return {
        "host": {
            "hostname": hostname,
            "local_ip": local_ip,
            "os": f"{platform.system()} {platform.release()}",
            "arch": platform.machine(),
            "python_version": platform.python_version(),
            "uptime_seconds": int(uptime_seconds) if uptime_seconds is not None else None,
            "uptime_display": _format_uptime(uptime_seconds),
            "process_count": process_count,
            "backend_rss_mb": backend_rss_mb,
            "pid": os.getpid(),
            "reboot_required": reboot_required,
            "pending_updates": pending_updates,
        },
        "disk": disk_data,
        "memory": ram_data,
        "swap": swap_data,
        "cpu": {
            "cores": cpu_cores,
            "load_1m": load_1m,
            "load_5m": load_5m,
            "load_15m": load_15m,
            "cpu_pct": cpu_pct,
        },
        "app_storage": {
            "db_engine": db_engine,
            "db_size_mb": db_size_mb,
            "backups_size_mb": backups_size_mb,
            "backups_count": backups_count,
            "logs_size_mb": logs_size_mb,
            "reports_size_mb": reports_size_mb,
        },
    }
