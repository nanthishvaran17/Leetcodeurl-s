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
    ? 'AWS Server Storage, RAM & Compute Telemetry'
    : 'Host Storage, RAM & Compute Telemetry';
  const canRestartHost = Boolean(onRestart && isLinuxHost);
  const dbSizeLabel =
    app.db_size_mb == null
      ? 'Cloud'
      : app.db_size_mb >= 1024
        ? `${(app.db_size_mb / 1024).toFixed(2)} GB`
        : `${app.db_size_mb} MB`;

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
    const compactMetrics = [
      {
        label: `Disk ${(disk.mount || '/').replace(/\\+$/, '')}`,
        value: disk.used_gb != null && disk.total_gb != null ? `${disk.used_gb}/${disk.total_gb} GB` : '—',
        badge: disk.used_pct != null ? `${disk.used_pct}%` : undefined,
        badgeCls: getPctBadgeCls(disk.used_pct),
      },
      {
        label: 'RAM',
        value: mem.used_gb != null && mem.total_gb != null
          ? `${mem.used_gb}/${mem.total_gb} GB`
          : mem.used_mb != null
            ? `${mem.used_mb} MB`
            : '—',
        badge: mem.used_pct != null ? `${mem.used_pct}%` : undefined,
        badgeCls: getPctBadgeCls(mem.used_pct),
      },
      {
        label: 'Swap',
        value: swap.used_pct != null ? `${swap.used_pct}%` : '0%',
        sub: swap.used_mb != null && swap.total_mb != null ? `${swap.used_mb}/${swap.total_mb} MB` : undefined,
      },
      {
        label: cpu.load_1m != null ? 'Load' : 'CPU',
        value: cpu.load_1m != null ? `${cpu.load_1m}` : cpu.cpu_pct != null ? `${cpu.cpu_pct}%` : '—',
        sub: cpu.cores != null ? `${cpu.cores} cores` : undefined,
      },
      {
        label: 'Procs',
        value: host.process_count != null ? `${host.process_count}` : '—',
        sub: host.uptime_display ? `Up ${host.uptime_display}` : undefined,
      },
      {
        label: app.db_engine || 'DB',
        value: dbSizeLabel,
        sub: app.backups_count ? `${app.backups_count} backups` : undefined,
      },
    ];

    return (
      <>
        {restartConfirmation}
        <div className="rounded-2xl bg-slate-50/90 dark:bg-navy-900/60 border border-slate-200/80 dark:border-navy-800 p-3 space-y-2.5">
          {/* Clean Header Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <span className="inline-flex items-center gap-1.5 font-black text-slate-800 dark:text-slate-100 uppercase tracking-wider text-[10px]">
                <Server className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                <span>{hostBadgeLabel}</span>
              </span>
              {(host.hostname || host.local_ip) && (
                <span className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 truncate">
                  {host.hostname || host.local_ip}
                </span>
              )}
              {host.reboot_required && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                  <AlertTriangle className="w-3 h-3" />
                  Restart Required
                </span>
              )}
            </div>

            {(onRefresh || canRestartHost) && (
              <div className="flex items-center gap-1.5 shrink-0">
                {canRestartHost && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowRestartConfirmation(true);
                    }}
                    disabled={refreshing || restarting}
                    className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-[11px] font-bold text-white transition-colors cursor-pointer disabled:opacity-50"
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
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-white dark:bg-navy-950 border border-slate-200 dark:border-navy-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-brand-400 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
                    <span>{refreshing ? 'Updating...' : 'Refresh'}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Balanced 2x3 / 6-col Telemetry Tiles */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {compactMetrics.map((m) => (
              <div
                key={m.label}
                className="rounded-xl bg-white dark:bg-navy-950 border border-slate-200/80 dark:border-navy-800 px-2.5 py-2 min-w-0"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 truncate">
                    {m.label}
                  </span>
                  {m.badge && (
                    <span className={`px-1.5 py-0.5 rounded-md border text-[9.5px] font-mono font-bold leading-none shrink-0 ${m.badgeCls}`}>
                      {m.badge}
                    </span>
                  )}
                </div>
                <div className="mt-1 font-mono tabular-nums font-extrabold text-xs text-slate-900 dark:text-white truncate">
                  {m.value}
                </div>
                {m.sub && (
                  <div className="text-[9.5px] font-mono text-slate-400 dark:text-slate-500 truncate mt-0.5">
                    {m.sub}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      {restartConfirmation}
      <div className="rounded-2xl sm:rounded-3xl border border-slate-200 dark:border-navy-700 bg-white/90 dark:bg-navy-950/80 p-4 sm:p-5 space-y-4 shadow-sm">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-navy-800 pb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/60 dark:border-indigo-800/50">
            <Server className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
              <span>{panelHeading}</span>
              {host.local_ip && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-slate-100 dark:bg-navy-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-navy-700">
                  {host.local_ip}
                </span>
              )}
            </h3>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {host.hostname || 'Host'} - {host.os || 'OS'} ({host.arch || 'arch'}) - Python {host.python_version || '—'}
              {host.uptime_display ? ` - Uptime ${host.uptime_display}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {host.reboot_required && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[10px] font-black uppercase">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>System Restart Required</span>
            </span>
          )}
          {host.pending_updates != null && host.pending_updates > 0 && (
            <span className="px-2.5 py-1 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-[10px] font-black font-mono">
              {host.pending_updates} OS Updates
            </span>
          )}
          {(onRefresh || canRestartHost) && (
            <div className="flex items-center gap-2">
              {canRestartHost && (
                <button
                  type="button"
                  onClick={() => setShowRestartConfirmation(true)}
                  disabled={refreshing || restarting}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-black shadow-xs transition-all cursor-pointer disabled:opacity-50"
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
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-xs font-black shadow-xs transition-all cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  <span>{refreshing ? 'Refreshing...' : 'Refresh Host'}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 4 Primary Server Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {/* 1. Root Disk Storage */}
        <div className="p-3.5 rounded-2xl bg-slate-50/80 dark:bg-navy-900/70 border border-slate-200/80 dark:border-navy-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <HardDrive className="w-3.5 h-3.5 text-brand-500" />
              <span>Disk ({disk.mount || '/'})</span>
            </span>
            <span className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-black border ${getPctBadgeCls(disk.used_pct)}`}>
              {disk.used_pct != null ? `${disk.used_pct}%` : '—'}
            </span>
          </div>
          <div className="font-mono font-black text-base text-slate-900 dark:text-white">
            {disk.used_gb != null && disk.total_gb != null ? `${disk.used_gb} / ${disk.total_gb} GB` : '—'}
          </div>
          <div className="h-2 rounded-full bg-slate-200 dark:bg-navy-800 overflow-hidden">
            <div className={`h-full rounded-full ${getBarColor(disk.used_pct)}`} style={{ width: `${Math.min(100, disk.used_pct || 0)}%` }} />
          </div>
          <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
            Free: {disk.free_gb != null ? `${disk.free_gb} GB` : '—'}
          </p>
        </div>

        {/* 2. RAM Usage */}
        <div className="p-3.5 rounded-2xl bg-slate-50/80 dark:bg-navy-900/70 border border-slate-200/80 dark:border-navy-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-indigo-500" />
              <span>RAM Memory</span>
            </span>
            <span className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-black border ${getPctBadgeCls(mem.used_pct)}`}>
              {mem.used_pct != null ? `${mem.used_pct}%` : '—'}
            </span>
          </div>
          <div className="font-mono font-black text-base text-slate-900 dark:text-white">
            {mem.used_gb != null && mem.total_gb != null ? `${mem.used_gb} / ${mem.total_gb} GB` : '—'}
          </div>
          <div className="h-2 rounded-full bg-slate-200 dark:bg-navy-800 overflow-hidden">
            <div className={`h-full rounded-full ${getBarColor(mem.used_pct)}`} style={{ width: `${Math.min(100, mem.used_pct || 0)}%` }} />
          </div>
          <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
            Avail: {mem.available_mb != null ? `${mem.available_mb} MB` : '—'} - API RSS: {host.backend_rss_mb != null ? `${host.backend_rss_mb} MB` : '—'}
          </p>
        </div>

        {/* 3. Swap & Processes */}
        <div className="p-3.5 rounded-2xl bg-slate-50/80 dark:bg-navy-900/70 border border-slate-200/80 dark:border-navy-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5 text-purple-500" />
              <span>Swap &amp; Processes</span>
            </span>
            <span className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-black border ${getPctBadgeCls(swap.used_pct)}`}>
              {swap.used_pct != null ? `${swap.used_pct}% Swap` : '—'}
            </span>
          </div>
          <div className="font-mono font-black text-base text-slate-900 dark:text-white">
            {host.process_count != null ? `${host.process_count} Processes` : '—'}
          </div>
          <div className="h-2 rounded-full bg-slate-200 dark:bg-navy-800 overflow-hidden">
            <div className={`h-full rounded-full ${getBarColor(swap.used_pct)}`} style={{ width: `${Math.min(100, swap.used_pct || 0)}%` }} />
          </div>
          <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
            Swap: {swap.used_mb != null && swap.total_mb != null ? `${swap.used_mb} / ${swap.total_mb} MB` : '—'}
          </p>
        </div>

        {/* 4. CPU & System Load */}
        <div className="p-3.5 rounded-2xl bg-slate-50/80 dark:bg-navy-900/70 border border-slate-200/80 dark:border-navy-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-amber-500" />
              <span>CPU &amp; Load</span>
            </span>
            <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-black bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
              {cpu.cores != null ? `${cpu.cores} Cores` : '—'}
            </span>
          </div>
          <div className="font-mono font-black text-base text-slate-900 dark:text-white">
            {cpu.load_1m != null ? `Load ${cpu.load_1m}` : (cpu.cpu_pct != null ? `${cpu.cpu_pct}% CPU` : '—')}
          </div>
          <div className="h-2 rounded-full bg-slate-200 dark:bg-navy-800 overflow-hidden">
            <div className={`h-full rounded-full ${getBarColor(cpu.cpu_pct)}`} style={{ width: `${Math.min(100, cpu.cpu_pct || 0)}%` }} />
          </div>
          <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
            {cpu.load_1m != null
              ? `1m: ${cpu.load_1m} - 5m: ${cpu.load_5m} - 15m: ${cpu.load_15m}`
              : (cpu.cpu_pct != null ? `Live Utilization: ${cpu.cpu_pct}%` : 'Live OS telemetry')}
          </p>
        </div>
      </div>

      {/* Application Data Storage Footprint */}
      <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] font-mono">
        <span className="inline-flex items-center gap-1.5 font-black text-slate-600 dark:text-slate-300 uppercase tracking-wider text-[10px] mr-1">
          <Database className="w-3.5 h-3.5 text-emerald-500" />
          <span>App Disk Footprint:</span>
        </span>
        <span className="px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-navy-900 border border-slate-200 dark:border-navy-700 font-bold text-slate-800 dark:text-slate-200">
          {app.db_engine || 'Database'}: {app.db_size_mb != null ? `${app.db_size_mb} MB` : 'Managed Cloud'}
        </span>
        <span className="px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-navy-900 border border-slate-200 dark:border-navy-700 font-bold text-slate-800 dark:text-slate-200">
          Backups ({app.backups_count ?? 0}): {app.backups_size_mb != null ? `${app.backups_size_mb} MB` : '0 MB'}
        </span>
        <span className="px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-navy-900 border border-slate-200 dark:border-navy-700 font-bold text-slate-800 dark:text-slate-200">
          Logs: {app.logs_size_mb != null ? `${app.logs_size_mb} MB` : '0 MB'}
        </span>
        <span className="px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-navy-900 border border-slate-200 dark:border-navy-700 font-bold text-slate-800 dark:text-slate-200">
          Reports: {app.reports_size_mb != null ? `${app.reports_size_mb} MB` : '0 MB'}
        </span>
      </div>
      </div>
    </>
  );
};
