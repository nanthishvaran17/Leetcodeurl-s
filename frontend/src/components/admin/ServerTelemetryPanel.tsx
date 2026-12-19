import React, { useState } from 'react';
import { HardDrive, Cpu, Activity, Server, Database, RefreshCw, AlertTriangle, Power } from 'lucide-react';
import { GlobalModalBackdrop } from '../GlobalModalBackdrop';

export interface ServerTelemetryData {
  host?: {
    hostname?: string | null;
    local_ip?: string | null;
    os?: string | null;
    arch?: string | null;
    python_version?: string | null;
    uptime_seconds?: number | null;
    uptime_display?: string | null;
    process_count?: number | null;
    backend_rss_mb?: number | null;
    pid?: number | null;
    reboot_required?: boolean;
    pending_updates?: number | null;
  };
  disk?: {
    mount?: string | null;
    total_gb?: number | null;
    used_gb?: number | null;
    free_gb?: number | null;
    used_pct?: number | null;
  };
  memory?: {
    total_mb?: number | null;
    used_mb?: number | null;
    available_mb?: number | null;
    total_gb?: number | null;
    used_gb?: number | null;
    used_pct?: number | null;
  };
  swap?: {
    total_mb?: number | null;
    used_mb?: number | null;
    used_pct?: number | null;
  };
  cpu?: {
    cores?: number | null;
    load_1m?: number | null;
    load_5m?: number | null;
    load_15m?: number | null;
    cpu_pct?: number | null;
  };
  app_storage?: {
    db_engine?: string | null;
    db_size_mb?: number | null;
    backups_size_mb?: number | null;
    backups_count?: number | null;
    logs_size_mb?: number | null;
    reports_size_mb?: number | null;
  };
}

interface ServerTelemetryPanelProps {
  telemetry?: ServerTelemetryData | null;
  onRefresh?: () => void;
  onRestart?: () => void;
  refreshing?: boolean;
  restarting?: boolean;
  compact?: boolean;
  embedded?: boolean;
}

const getBarColor = (pct?: number | null) => {
  const val = pct ?? 0;
  if (val >= 90) return 'bg-rose-500';
  if (val >= 75) return 'bg-amber-500';
  return 'bg-emerald-500';
};

const getPctBadgeCls = (pct?: number | null) => {
  const val = pct ?? 0;
  if (val >= 90) return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30';
  if (val >= 75) return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
  return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
};

export const ServerTelemetryPanel: React.FC<ServerTelemetryPanelProps> = ({
  telemetry,
  onRefresh,
  onRestart,
  refreshing = false,
  restarting = false,
  compact = false,
  embedded = false,
}) => {
  const [showRestartConfirmation, setShowRestartConfirmation] = useState(false);

  if (!telemetry) return null;

  const host = telemetry.host || {};
  const disk = telemetry.disk || {};
  const mem = telemetry.memory || {};
  const swap = telemetry.swap || {};
  const cpu = telemetry.cpu || {};
  const app = telemetry.app_storage || {};

  const isLinuxHost = (host.os || '').toLowerCase().includes('linux');
  const hostBadgeLabel = isLinuxHost ? 'AWS Host' : 'Local Host';
  const panelHeading = isLinuxHost
    ? 'AWS Server Telemetry'
    : 'Host Telemetry';
  const panelFullHeading = isLinuxHost
    ? 'AWS Server Storage, RAM & Compute Telemetry'
    : 'Host Storage, RAM & Compute Telemetry';
  const canRestartHost = Boolean(onRestart && isLinuxHost);
  const dbSizeLabel =
    app.db_size_mb == null
      ? 'Cloud'
      : app.db_size_mb >= 1024
        ? `${(app.db_size_mb / 1024).toFixed(2)} GB`
        : `${app.db_size_mb} MB`;
  const diskMount = (disk.mount || '/').replace(/\\+$/, '');

  const restartConfirmation = canRestartHost && (
    <GlobalModalBackdrop
      isOpen={showRestartConfirmation}
      onClose={() => setShowRestartConfirmation(false)}
      className="flex items-center justify-center p-4"
      ariaLabelledBy="server-restart-confirm-title"
    >
      <div className="w-full max-w-md overflow-hidden rounded-3xl border border-slate-200 bg-white text-left shadow-2xl dark:border-navy-700 dark:bg-navy-950">
        <div className="flex items-center gap-3 border-b border-slate-100 bg-slate-50 px-5 py-4 dark:border-navy-800 dark:bg-navy-900/60">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-rose-500/20 bg-rose-500/10 text-rose-600 dark:text-rose-400">
            <Power className="h-5 w-5" />
          </div>
          <div>
            <h2 id="server-restart-confirm-title" className="text-base font-black text-slate-900 dark:text-white">
              Restart the EC2 host?
            </h2>
            <p className="mt-0.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
              Server operation confirmation
            </p>
          </div>
        </div>
        <div className="space-y-4 p-5">
          <p className="text-sm leading-6 text-slate-700 dark:text-slate-300">
            This restarts the entire AWS server. The website may be unreachable while the server restarts.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowRestartConfirmation(false)}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 transition-colors hover:bg-slate-100 dark:border-navy-700 dark:text-slate-200 dark:hover:bg-navy-800"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                setShowRestartConfirmation(false);
                onRestart?.();
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-black text-white transition-colors hover:bg-rose-500"
            >
              <Power className="h-4 w-4" />
              Restart host
            </button>
          </div>
        </div>
      </div>
    </GlobalModalBackdrop>
  );

  if (compact) {
    const cpuLabel = cpu.load_1m != null ? 'Load' : 'CPU';
    const cpuValue = cpu.load_1m != null ? `${cpu.load_1m}` : cpu.cpu_pct != null ? `${cpu.cpu_pct}%` : null;

    return (
      <>
        {restartConfirmation}
        <div className="px-3 sm:px-4 py-2 bg-slate-50/80 dark:bg-navy-900/50 border-t border-slate-100 dark:border-navy-800 flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span
              className="inline-flex items-center gap-1 font-black text-slate-700 dark:text-slate-200 uppercase tracking-wider text-[10px] mr-0.5"
              title={host.hostname || host.local_ip || hostBadgeLabel}
            >
              <Server className="w-3.5 h-3.5 text-brand-500 shrink-0" />
              <span>{hostBadgeLabel}</span>
            </span>

            {disk.used_pct != null && (
              <span
                title={disk.used_gb != null && disk.total_gb != null ? `${disk.used_gb}/${disk.total_gb} GB` : undefined}
                className={`px-2 py-0.5 rounded-lg border font-bold whitespace-nowrap ${getPctBadgeCls(disk.used_pct)}`}
              >
                Disk {diskMount}: {disk.used_pct}%{disk.used_gb != null && disk.total_gb != null ? ` (${disk.used_gb}/${disk.total_gb} GB)` : ''}
              </span>
            )}

            {mem.used_pct != null && (
              <span
                title={mem.used_gb != null && mem.total_gb != null ? `${mem.used_gb}/${mem.total_gb} GB` : undefined}
                className={`px-2 py-0.5 rounded-lg border font-bold whitespace-nowrap ${getPctBadgeCls(mem.used_pct)}`}
              >
                RAM: {mem.used_pct}%{mem.used_gb != null && mem.total_gb != null ? ` (${mem.used_gb}/${mem.total_gb} GB)` : mem.used_mb != null ? ` (${mem.used_mb} MB)` : ''}
              </span>
            )}

            {swap.used_pct != null && (
              <span
                title={swap.used_mb != null && swap.total_mb != null ? `${swap.used_mb}/${swap.total_mb} MB` : undefined}
                className="px-2 py-0.5 rounded-lg bg-white dark:bg-navy-950 border border-slate-200 dark:border-navy-700 text-slate-700 dark:text-slate-300 font-bold whitespace-nowrap"
              >
                Swap: {swap.used_pct}%
              </span>
            )}

            {cpuValue != null && (
              <span
                title={cpu.cores != null ? `${cpu.cores} cores` : undefined}
                className="px-2 py-0.5 rounded-lg bg-white dark:bg-navy-950 border border-slate-200 dark:border-navy-700 text-slate-700 dark:text-slate-300 font-bold whitespace-nowrap"
              >
                {cpuLabel}: {cpuValue}
              </span>
            )}

            {host.process_count != null && (
              <span
                title={host.uptime_display ? `Uptime: ${host.uptime_display}` : undefined}
                className="px-2 py-0.5 rounded-lg bg-white dark:bg-navy-950 border border-slate-200 dark:border-navy-700 text-slate-700 dark:text-slate-300 font-bold whitespace-nowrap"
              >
                Procs: {host.process_count}
              </span>
            )}

            {app.db_size_mb != null && (
              <span
                title={app.backups_count ? `${app.backups_count} backups` : undefined}
                className="px-2 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/70 dark:border-indigo-800/50 text-indigo-700 dark:text-indigo-300 font-bold whitespace-nowrap"
              >
                {app.db_engine || 'DB'}: {dbSizeLabel}
              </span>
            )}

            {host.reboot_required && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 font-black whitespace-nowrap">
                <AlertTriangle className="w-3 h-3" />
                Restart Required
              </span>
            )}
          </div>

          {(onRefresh || canRestartHost) && (
            <div className="flex items-center gap-1.5 shrink-0 ml-auto">
              {canRestartHost && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowRestartConfirmation(true);
                  }}
                  disabled={refreshing || restarting}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-[10.5px] font-bold text-white transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Power className={`w-3 h-3 ${restarting ? 'animate-pulse' : ''}`} />
                  <span>{restarting ? 'Restarting...' : 'Restart Host'}</span>
                </button>
              )}
              {onRefresh && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRefresh();
                  }}
                  disabled={refreshing || restarting}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-white dark:bg-navy-950 border border-slate-200 dark:border-navy-700 text-[10.5px] font-bold text-slate-700 dark:text-slate-200 hover:border-brand-400 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
                  <span>{refreshing ? 'Updating...' : 'Refresh'}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </>
    );
  }

  return (
    <>
      {restartConfirmation}
      <div
        className={
          embedded
            ? 'rounded-xl sm:rounded-2xl border border-slate-200/80 dark:border-navy-800 bg-slate-50/70 dark:bg-navy-900/40 p-2.5 sm:p-4 space-y-2.5 sm:space-y-3'
            : 'rounded-2xl sm:rounded-3xl border border-slate-200 dark:border-navy-700 bg-white/90 dark:bg-navy-950/80 p-3.5 sm:p-5 space-y-3 sm:space-y-4 shadow-sm'
        }
      >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 dark:border-navy-800 pb-2 sm:pb-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/60 dark:border-indigo-800/50 shrink-0">
            <Server className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div className="min-w-0">
            <h3 className="text-[11px] sm:text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
              <span className="sm:hidden">{panelHeading}</span>
              <span className="hidden sm:inline">{panelFullHeading}</span>
              {host.local_ip && (
                <span className="px-1.5 py-0.5 rounded-full text-[9.5px] sm:text-[10px] font-mono font-bold bg-white dark:bg-navy-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-navy-700">
                  {host.local_ip}
                </span>
              )}
            </h3>
            <p className="text-[10px] sm:text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {host.hostname || 'Host'} · {host.os || 'OS'}{host.arch ? ` (${host.arch})` : ''} · Py {host.python_version || '—'}
              {host.uptime_display ? ` · Up ${host.uptime_display}` : ''}
            </p>
          </div>
        </div>

        {(host.reboot_required || (host.pending_updates != null && host.pending_updates > 0) || onRefresh || canRestartHost) && (
          <div className="flex items-center gap-1.5 flex-wrap">
            {host.reboot_required && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[9.5px] font-black uppercase">
                <AlertTriangle className="w-3 h-3" />
                <span>Restart Required</span>
              </span>
            )}
            {host.pending_updates != null && host.pending_updates > 0 && (
              <span className="px-2 py-0.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-[9.5px] font-black font-mono">
                {host.pending_updates} OS Updates
              </span>
            )}
            {canRestartHost && (
              <button
                type="button"
                onClick={() => setShowRestartConfirmation(true)}
                disabled={refreshing || restarting}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-black shadow-xs transition-all cursor-pointer disabled:opacity-50"
              >
                <Power className={`w-3.5 h-3.5 ${restarting ? 'animate-pulse' : ''}`} />
                <span>{restarting ? 'Restarting...' : 'Restart Host'}</span>
              </button>
            )}
            {onRefresh && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRefresh();
                }}
                disabled={refreshing || restarting}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-[11px] font-black shadow-xs transition-all cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>{refreshing ? 'Refreshing...' : 'Refresh Host'}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* 4 Primary Server Metric Cards — Compact 2x2 Grid on Mobile, 4-col on Desktop */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
        {/* 1. Root Disk Storage */}
        <div className="p-2.5 sm:p-3.5 rounded-xl sm:rounded-2xl bg-white dark:bg-navy-900/80 border border-slate-200/80 dark:border-navy-800 space-y-1.5">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[9.5px] sm:text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1 truncate">
              <HardDrive className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-brand-500 shrink-0" />
              <span className="truncate">Disk ({diskMount})</span>
            </span>
            <span className={`px-1.5 py-0.5 rounded-md text-[9.5px] sm:text-[10px] font-mono font-black border shrink-0 ${getPctBadgeCls(disk.used_pct)}`}>
              {disk.used_pct != null ? `${disk.used_pct}%` : '—'}
            </span>
          </div>
          <div className="font-mono font-black text-xs sm:text-base text-slate-900 dark:text-white truncate">
            {disk.used_gb != null && disk.total_gb != null ? `${disk.used_gb} / ${disk.total_gb} GB` : '—'}
          </div>
          <div className="h-1.5 rounded-full bg-slate-200 dark:bg-navy-800 overflow-hidden">
            <div className={`h-full rounded-full ${getBarColor(disk.used_pct)}`} style={{ width: `${Math.min(100, disk.used_pct || 0)}%` }} />
          </div>
          <p className="text-[9.5px] sm:text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
            Free: {disk.free_gb != null ? `${disk.free_gb} GB` : '—'}
          </p>
        </div>

        {/* 2. RAM Usage */}
        <div className="p-2.5 sm:p-3.5 rounded-xl sm:rounded-2xl bg-white dark:bg-navy-900/80 border border-slate-200/80 dark:border-navy-800 space-y-1.5">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[9.5px] sm:text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1 truncate">
              <Activity className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-indigo-500 shrink-0" />
              <span className="truncate">RAM</span>
            </span>
            <span className={`px-1.5 py-0.5 rounded-md text-[9.5px] sm:text-[10px] font-mono font-black border shrink-0 ${getPctBadgeCls(mem.used_pct)}`}>
              {mem.used_pct != null ? `${mem.used_pct}%` : '—'}
            </span>
          </div>
          <div className="font-mono font-black text-xs sm:text-base text-slate-900 dark:text-white truncate">
            {mem.used_gb != null && mem.total_gb != null ? `${mem.used_gb} / ${mem.total_gb} GB` : '—'}
          </div>
          <div className="h-1.5 rounded-full bg-slate-200 dark:bg-navy-800 overflow-hidden">
            <div className={`h-full rounded-full ${getBarColor(mem.used_pct)}`} style={{ width: `${Math.min(100, mem.used_pct || 0)}%` }} />
          </div>
          <p className="text-[9.5px] sm:text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
            Free: {mem.available_mb != null ? `${Math.round(mem.available_mb)} MB` : '—'}{host.backend_rss_mb != null ? ` · RSS ${Math.round(host.backend_rss_mb)}M` : ''}
          </p>
        </div>

        {/* 3. Swap & Processes */}
        <div className="p-2.5 sm:p-3.5 rounded-xl sm:rounded-2xl bg-white dark:bg-navy-900/80 border border-slate-200/80 dark:border-navy-800 space-y-1.5">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[9.5px] sm:text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1 truncate">
              <Server className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-purple-500 shrink-0" />
              <span className="truncate">Processes</span>
            </span>
            <span className={`px-1.5 py-0.5 rounded-md text-[9.5px] sm:text-[10px] font-mono font-black border shrink-0 ${getPctBadgeCls(swap.used_pct)}`}>
              {swap.used_pct != null ? `${swap.used_pct}% Swap` : '—'}
            </span>
          </div>
          <div className="font-mono font-black text-xs sm:text-base text-slate-900 dark:text-white truncate">
            {host.process_count != null ? `${host.process_count} Procs` : '—'}
          </div>
          <div className="h-1.5 rounded-full bg-slate-200 dark:bg-navy-800 overflow-hidden">
            <div className={`h-full rounded-full ${getBarColor(swap.used_pct)}`} style={{ width: `${Math.min(100, swap.used_pct || 0)}%` }} />
          </div>
          <p className="text-[9.5px] sm:text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
            Swap: {swap.used_mb != null && swap.total_mb != null ? `${Math.round(swap.used_mb)} / ${Math.round(swap.total_mb)} MB` : '—'}
          </p>
        </div>

        {/* 4. CPU & System Load */}
        <div className="p-2.5 sm:p-3.5 rounded-xl sm:rounded-2xl bg-white dark:bg-navy-900/80 border border-slate-200/80 dark:border-navy-800 space-y-1.5">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[9.5px] sm:text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1 truncate">
              <Cpu className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-500 shrink-0" />
              <span className="truncate">CPU</span>
            </span>
            <span className="px-1.5 py-0.5 rounded-md text-[9.5px] sm:text-[10px] font-mono font-black bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 shrink-0">
              {cpu.cores != null ? `${cpu.cores} Cores` : '—'}
            </span>
          </div>
          <div className="font-mono font-black text-xs sm:text-base text-slate-900 dark:text-white truncate">
            {cpu.load_1m != null ? `Load ${cpu.load_1m}` : (cpu.cpu_pct != null ? `${cpu.cpu_pct}% CPU` : '—')}
          </div>
          <div className="h-1.5 rounded-full bg-slate-200 dark:bg-navy-800 overflow-hidden">
            <div className={`h-full rounded-full ${getBarColor(cpu.cpu_pct)}`} style={{ width: `${Math.min(100, cpu.cpu_pct || 0)}%` }} />
          </div>
          <p className="text-[9.5px] sm:text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
            {cpu.load_1m != null
              ? `1m ${cpu.load_1m} · 5m ${cpu.load_5m} · 15m ${cpu.load_15m}`
              : (cpu.cpu_pct != null ? `Utilization: ${cpu.cpu_pct}%` : 'Live OS telemetry')}
          </p>
        </div>
      </div>

      {/* Application Data Storage Footprint */}
      <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px] sm:text-[11px] font-mono">
        <span className="inline-flex items-center gap-1 font-black text-slate-600 dark:text-slate-300 uppercase tracking-wider text-[9.5px] sm:text-[10px] mr-0.5">
          <Database className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-500" />
          <span>Storage:</span>
        </span>
        <span className="px-2 py-0.5 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 font-bold text-slate-800 dark:text-slate-200">
          {app.db_engine || 'DB'}: {dbSizeLabel}
        </span>
        <span className="px-2 py-0.5 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 font-bold text-slate-800 dark:text-slate-200">
          Backups ({app.backups_count ?? 0}): {app.backups_size_mb != null ? `${app.backups_size_mb} MB` : '0 MB'}
        </span>
        <span className="px-2 py-0.5 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 font-bold text-slate-800 dark:text-slate-200">
          Logs: {app.logs_size_mb != null ? `${app.logs_size_mb} MB` : '0 MB'}
        </span>
        <span className="px-2 py-0.5 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-navy-700 font-bold text-slate-800 dark:text-slate-200">
          Reports: {app.reports_size_mb != null ? `${app.reports_size_mb} MB` : '0 MB'}
        </span>
      </div>
      </div>
    </>
  );
};
