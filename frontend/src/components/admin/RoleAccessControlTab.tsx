import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ShieldCheck,
  Search,
  RotateCcw,
  Save,
  CheckCircle2,
  Lock,
  Loader2,
  X,
  ChevronRight,
  CheckSquare,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import api from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useNotification } from '../../context/NotificationContext';
import { normalizeRoleKey } from '../../utils/roleAccess';
import { GlobalModalBackdrop } from '../GlobalModalBackdrop';
import { SwipeHandle } from '../SwipeHandle';
import { useEscapeKey } from '../../hooks/useEscapeKey';

interface RoleCatalogItem {
  key: string;
  label: string;
  short_code: string;
  description: string;
  protected_pages: string[];
  is_customized: boolean;
}

interface PageCatalogItem {
  id: string;
  label: string;
  description: string;
  category: string;
  is_core: boolean;
}

interface RoleAccessPayload {
  roles: RoleCatalogItem[];
  pages: PageCatalogItem[];
  matrix: Record<string, string[]>;
  defaults: Record<string, string[]>;
}

const getRoleBadgeClasses = (shortCode: string, active: boolean) => {
  if (active) {
    return 'bg-brand-600 text-white border-brand-600';
  }
  switch (shortCode) {
    case 'PLC':
      return 'bg-cyan-50 dark:bg-cyan-950/60 text-cyan-700 dark:text-cyan-300 border-cyan-200 dark:border-cyan-800/60';
    case 'STC':
      return 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60';
    case 'HOD':
      return 'bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800/60';
    case 'FAC':
      return 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800/60';
    case 'STF':
      return 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800/60';
    case 'PRN':
      return 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800/60';
    case 'MGT':
      return 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700';
    case 'STU':
      return 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-800/60';
    case 'ADM':
      return 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60';
    case 'S-ADM':
      return 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60';
    default:
      return 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700';
  }
};

export const RoleAccessControlTab: React.FC = () => {
  const { user } = useAuth();
  const { notify } = useNotification();

  const currentUserRoleKey = useMemo(
    () => user?.role_key || normalizeRoleKey(user?.role),
    [user?.role_key, user?.role]
  );

  const [roles, setRoles] = useState<RoleCatalogItem[]>([]);
  const [pages, setPages] = useState<PageCatalogItem[]>([]);
  const [matrix, setMatrix] = useState<Record<string, string[]>>({});
  const [savedMatrix, setSavedMatrix] = useState<Record<string, string[]>>({});

  const [loading, setLoading] = useState(true);
  const [selectedRoleKey, setSelectedRoleKey] = useState<string>('placement_coordinator');
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);

  const [roleSearch, setRoleSearch] = useState('');
  const [pageSearch, setPageSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);

  useEscapeKey(() => {
    if (isMobileDrawerOpen) setIsMobileDrawerOpen(false);
  });

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<RoleAccessPayload>('/settings/role-access', {
        headers: { 'Cache-Control': 'no-cache' },
      });
      const data = res.data;
      setRoles(data.roles || []);
      setPages(data.pages || []);
      setMatrix(data.matrix || {});
      setSavedMatrix(data.matrix || {});
      if (data.roles && data.roles.length > 0 && !data.roles.some((r) => r.key === selectedRoleKey)) {
        setSelectedRoleKey(data.roles[0].key);
      }
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      notify.error(detail || 'Failed to load Role Access Control settings.', '', { category: 'ADMIN' });
    } finally {
      setLoading(false);
    }
  }, [notify, selectedRoleKey]);

  useEffect(() => {
    void loadConfig();
    // Load once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedRole = useMemo(
    () => roles.find((r) => r.key === selectedRoleKey) || null,
    [roles, selectedRoleKey]
  );

  const currentUserRoleMeta = useMemo(
    () => roles.find((r) => r.key === currentUserRoleKey) || null,
    [roles, currentUserRoleKey]
  );

  const filteredRoles = useMemo(() => {
    const q = roleSearch.trim().toLowerCase();
    if (!q) return roles;
    return roles.filter(
      (r) =>
        r.label.toLowerCase().includes(q) ||
        r.short_code.toLowerCase().includes(q) ||
        r.key.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q)
    );
  }, [roles, roleSearch]);

  const activePagesForSelectedRole = useMemo(
    () => matrix[selectedRoleKey] || [],
    [matrix, selectedRoleKey]
  );

  const hasUnsavedChangesForRole = useMemo(() => {
    const cur = [...(matrix[selectedRoleKey] || [])].sort();
    const saved = [...(savedMatrix[selectedRoleKey] || [])].sort();
    return JSON.stringify(cur) !== JSON.stringify(saved);
  }, [matrix, savedMatrix, selectedRoleKey]);

  const customizedRolesCount = useMemo(
    () => roles.filter((r) => r.is_customized).length,
    [roles]
  );

  const groupedFilteredPages = useMemo(() => {
    const q = pageSearch.trim().toLowerCase();
    const filtered = q
      ? pages.filter(
          (p) =>
            p.label.toLowerCase().includes(q) ||
            p.description.toLowerCase().includes(q) ||
            p.category.toLowerCase().includes(q) ||
            p.id.toLowerCase().includes(q)
        )
      : pages;

    const groups: { category: string; items: PageCatalogItem[] }[] = [];
    const byCat = new Map<string, PageCatalogItem[]>();
    filtered.forEach((p) => {
      const existing = byCat.get(p.category);
      if (existing) {
        existing.push(p);
      } else {
        const arr = [p];
        byCat.set(p.category, arr);
        groups.push({ category: p.category, items: arr });
      }
    });
    return groups;
  }, [pages, pageSearch]);

  const handleTogglePage = (pageId: string) => {
    if (!selectedRole) return;
    const isProtected = selectedRole.protected_pages.includes(pageId);
    if (isProtected) return;

    setMatrix((prev) => {
      const curList = prev[selectedRole.key] || [];
      const exists = curList.includes(pageId);
      const nextList = exists
        ? curList.filter((id) => id !== pageId)
        : [...curList, pageId];
      return {
        ...prev,
        [selectedRole.key]: nextList,
      };
    });
  };

  const handleEnableAllPages = () => {
    if (!selectedRole) return;
    setMatrix((prev) => ({
      ...prev,
      [selectedRole.key]: pages.map((p) => p.id),
    }));
  };

  const handleMinimalOnly = () => {
    if (!selectedRole) return;
    const protectedSet = new Set(selectedRole.protected_pages);
    setMatrix((prev) => ({
      ...prev,
      [selectedRole.key]: pages.filter((p) => p.is_core || protectedSet.has(p.id)).map((p) => p.id),
    }));
  };

  const applyServerPayload = (data: RoleAccessPayload) => {
    if (data.roles) setRoles(data.roles);
    if (data.pages) setPages(data.pages);
    if (data.matrix) {
      setMatrix(data.matrix);
      setSavedMatrix(data.matrix);
    }
    window.dispatchEvent(new CustomEvent('role_access_updated', { detail: { matrix: data.matrix } }));
  };

  const handleSaveRoleAccess = async () => {
    if (!selectedRole) return;
    setSaving(true);
    try {
      const res = await api.put<RoleAccessPayload & { status?: string }>('/settings/role-access', {
        role_key: selectedRole.key,
        allowed_pages: matrix[selectedRole.key] || [],
      });
      applyServerPayload(res.data);
      notify.success(
        `Saved page access for ${selectedRole.label} (${selectedRole.short_code}).`,
        'Sidebar and route permissions updated across the platform.',
        { category: 'ADMIN' }
      );
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      notify.error(detail || 'Failed to save role access rules.', '', { category: 'ADMIN' });
    } finally {
      setSaving(false);
    }
  };

  const handleResetRoleAccess = async () => {
    if (!selectedRole) return;
    setResetting(true);
    try {
      const res = await api.post<RoleAccessPayload & { status?: string }>(
        `/settings/role-access/${selectedRole.key}/reset`
      );
      applyServerPayload(res.data);
      notify.success(`Reset ${selectedRole.label} back to institutional defaults.`, '', {
        category: 'ADMIN',
      });
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      notify.error(detail || 'Failed to reset role permissions.', '', { category: 'ADMIN' });
    } finally {
      setResetting(false);
    }
  };

  const renderRolePermissionsPanel = (isDrawer: boolean) => {
    if (!selectedRole) {
      return (
        <div className="p-8 text-center text-xs text-slate-500">
          Select a role on the left to configure which pages open for that role.
        </div>
      );
    }

    const enabledSet = new Set(activePagesForSelectedRole);
    const protectedSet = new Set(selectedRole.protected_pages);
    const enabledCount = pages.filter((p) => enabledSet.has(p.id)).length;

    return (
      <div className="flex flex-col h-full min-h-0">
        {/* Selected Role Header */}
        <div
          className={`space-y-3 ${
            isDrawer
              ? 'px-4 pt-2 pb-3 border-b border-slate-200 dark:border-slate-800 shrink-0'
              : 'pb-3.5 border-b border-slate-200 dark:border-navy-800'
          }`}
        >
          <div className="flex items-start justify-between gap-2.5">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-black border ${getRoleBadgeClasses(
                    selectedRole.short_code,
                    true
                  )}`}
                >
                  {selectedRole.short_code}
                </span>
                <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white leading-snug">
                  {selectedRole.label}
                </h3>
                <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60">
                  {enabledCount} / {pages.length} Pages ON
                </span>
                {selectedRole.is_customized && (
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60">
                    Custom
                  </span>
                )}
                {selectedRole.key === currentUserRoleKey && (
                  <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-brand-50 dark:bg-brand-950/60 text-brand-700 dark:text-brand-300 border border-brand-200 dark:border-brand-800/60">
                    Your Active Role
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {selectedRole.description}
              </p>
              {selectedRole.key !== currentUserRoleKey && (
                <div className="mt-2 rounded-xl border border-amber-200/90 dark:border-amber-800/50 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-900 dark:text-amber-200">
                  <span>
                    Your signed-in account uses{' '}
                    <strong>
                      {currentUserRoleMeta?.label || user?.role || currentUserRoleKey} (
                      {currentUserRoleMeta?.short_code || 'YOU'})
                    </strong>
                    . Changes saved here affect <strong>{selectedRole.label}</strong> users, not your own sidebar.
                  </span>
                  {currentUserRoleMeta && (
                    <button
                      type="button"
                      onClick={() => setSelectedRoleKey(currentUserRoleMeta.key)}
                      className="!min-h-0 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[10.5px] font-bold shrink-0 cursor-pointer transition-colors"
                    >
                      Switch to {currentUserRoleMeta.short_code}
                    </button>
                  )}
                </div>
              )}
            </div>

            {isDrawer && (
              <button
                type="button"
                onClick={() => setIsMobileDrawerOpen(false)}
                className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
                aria-label="Close role permissions drawer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Search & Quick Toggles */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={pageSearch}
                onChange={(e) => setPageSearch(e.target.value)}
                placeholder="Filter pages (Reports, Placement, Audit...)"
                className="w-full h-9 pl-8 pr-8 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-medium text-slate-900 dark:text-white focus:outline-none focus:border-brand-500"
              />
              {pageSearch && (
                <button
                  type="button"
                  onClick={() => setPageSearch('')}
                  className="!min-h-0 absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  aria-label="Clear page search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleEnableAllPages}
                className="!min-h-0 h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-bold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                <CheckSquare className="w-3.5 h-3.5 text-emerald-500" />
                <span>Enable All</span>
              </button>
              <button
                type="button"
                onClick={handleMinimalOnly}
                className="!min-h-0 h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-bold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
                <span>Minimal</span>
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable Pages Matrix */}
        <div
          className={
            isDrawer
              ? 'flex-1 overflow-y-auto px-4 py-3.5 space-y-4 min-h-0'
              : 'pt-4 space-y-4 lg:max-h-[600px] lg:overflow-y-auto lg:pr-1'
          }
        >
          {groupedFilteredPages.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No page matches &ldquo;{pageSearch}&rdquo;.
            </div>
          ) : (
            groupedFilteredPages.map((group) => (
              <div key={group.category} className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[10.5px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {group.category}
                  </span>
                  <span className="text-[10px] font-bold text-slate-400">
                    {group.items.filter((i) => enabledSet.has(i.id)).length}/{group.items.length} ON
                  </span>
                </div>

                <div className="space-y-2">
                  {group.items.map((page) => {
                    const isOn = enabledSet.has(page.id);
                    const isLocked = page.is_core || protectedSet.has(page.id);

                    return (
                      <div
                        key={page.id}
                        className={`p-3 rounded-xl border transition-colors flex items-center justify-between gap-3 ${
                          isOn
                            ? 'bg-white dark:bg-navy-950/80 border-emerald-200/90 dark:border-emerald-800/40'
                            : 'bg-slate-50/70 dark:bg-navy-950/30 border-slate-200/80 dark:border-navy-800/80 opacity-85'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs sm:text-[13px] font-extrabold text-slate-900 dark:text-white">
                              {page.label}
                            </span>
                            {isLocked && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                <Lock className="w-2.5 h-2.5" />
                                <span>Core</span>
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                            {page.description}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`text-[10px] font-black px-1.5 py-0.5 rounded ${
                              isOn
                                ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300'
                                : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {isOn ? 'ON' : 'OFF'}
                          </span>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={isOn}
                            aria-label={`Toggle ${page.label} for ${selectedRole.label}`}
                            disabled={isLocked}
                            onClick={() => handleTogglePage(page.id)}
                            className={`!min-h-0 relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors duration-150 focus:outline-none ${
                              isLocked ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                            } ${isOn ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'}`}
                          >
                            <span
                              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition duration-150 ${
                                isOn ? 'translate-x-5' : 'translate-x-0'
                              }`}
                            />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Sticky Save Footer */}
        <div
          className={
            isDrawer
              ? 'px-4 py-3 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2.5 shrink-0 pb-[max(0.875rem,env(safe-area-inset-bottom,0.875rem))]'
              : 'flex flex-wrap items-center justify-between gap-2.5 pt-4 mt-4 border-t border-slate-200 dark:border-navy-800'
          }
        >
          <div className="flex items-center gap-2">
            {selectedRole.is_customized && (
              <button
                type="button"
                onClick={handleResetRoleAccess}
                disabled={resetting}
                className="h-10 px-3.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 text-xs font-bold text-rose-700 dark:text-rose-300 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                {resetting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                <span>Reset Default</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={handleSaveRoleAccess}
            disabled={saving || !hasUnsavedChangesForRole}
            className="h-10 px-5 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs ml-auto"
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : hasUnsavedChangesForRole ? (
              <Save className="w-4 h-4" />
            ) : (
              <CheckCircle2 className="w-4 h-4" />
            )}
            <span>{saving ? 'Saving...' : hasUnsavedChangesForRole ? 'Save Changes' : 'Saved'}</span>
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4 pb-10 sm:pb-4 animate-fade-in">
      {/* Header Strip */}
      <div className="rounded-2xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-900/90 p-4 sm:p-5 shadow-xs space-y-2">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-brand-600/10 border border-brand-500/20 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5 text-brand-600 dark:text-brand-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                  Role Page Access Control
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 dark:bg-navy-800 text-slate-600 dark:text-slate-300 inline-flex items-center gap-1">
                  <Users className="w-3 h-3" />
                  <span>{roles.length} Roles</span>
                </span>
                {customizedRolesCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-brand-50 dark:bg-brand-950/60 text-brand-700 dark:text-brand-300 border border-brand-200 dark:border-brand-800/60">
                    {customizedRolesCount} Customized
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Select any institutional role below and toggle which pages open for that role (ON to show, OFF to hide and restrict).
              </p>
            </div>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-900/90 p-10 text-center text-xs font-semibold text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-brand-500" />
          <span>Loading institutional roles and page permissions...</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Roles List (Primary list on mobile, Left column on desktop) */}
          <div className="lg:col-span-4 rounded-2xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-900/90 p-3.5 space-y-3 shadow-xs">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={roleSearch}
                onChange={(e) => setRoleSearch(e.target.value)}
                placeholder="Search role (PLC, HOD, Faculty, Student...)"
                className="w-full h-10 pl-9 pr-8 rounded-xl border border-slate-200 dark:border-navy-700 bg-slate-50 dark:bg-navy-950 text-xs sm:text-sm font-medium text-slate-900 dark:text-white focus:outline-none focus:border-brand-500"
              />
              {roleSearch && (
                <button
                  type="button"
                  onClick={() => setRoleSearch('')}
                  className="!min-h-0 absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  aria-label="Clear role search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="space-y-2 lg:max-h-[640px] lg:overflow-y-auto lg:pr-1">
              {filteredRoles.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  No role matches &ldquo;{roleSearch}&rdquo;.
                </div>
              ) : (
                filteredRoles.map((roleItem) => {
                  const isSelected = roleItem.key === selectedRoleKey;
                  const rolePagesCount = (matrix[roleItem.key] || []).length;
                  const dirty =
                    JSON.stringify([...(matrix[roleItem.key] || [])].sort()) !==
                    JSON.stringify([...(savedMatrix[roleItem.key] || [])].sort());

                  return (
                    <button
                      key={roleItem.key}
                      type="button"
                      onClick={() => {
                        setSelectedRoleKey(roleItem.key);
                        const isMobile = typeof window !== 'undefined' && window.innerWidth < 1024;
                        if (isMobile) setIsMobileDrawerOpen(true);
                      }}
                      className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer flex items-center justify-between gap-2.5 ${
                        isSelected
                          ? 'lg:bg-brand-50/70 lg:dark:bg-brand-950/30 lg:border-brand-400 lg:dark:border-brand-600 bg-white dark:bg-navy-950/60 border-slate-200/90 dark:border-navy-800'
                          : 'bg-white dark:bg-navy-950/60 border-slate-200/90 dark:border-navy-800 hover:border-slate-300 dark:hover:border-navy-600'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-black border shrink-0 ${getRoleBadgeClasses(
                              roleItem.short_code,
                              false
                            )}`}
                          >
                            {roleItem.short_code}
                          </span>
                          <span className="text-xs sm:text-[13px] font-extrabold text-slate-900 dark:text-white truncate">
                            {roleItem.label}
                          </span>
                          {roleItem.key === currentUserRoleKey && (
                            <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-brand-50 dark:bg-brand-950/60 text-brand-700 dark:text-brand-300 border border-brand-200 dark:border-brand-800">
                              Your Role
                            </span>
                          )}
                          {roleItem.is_customized && (
                            <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                              Custom
                            </span>
                          )}
                          {dirty && (
                            <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                              Unsaved
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                          {roleItem.description}
                        </p>
                        <div className="text-[10.5px] font-bold text-emerald-700 dark:text-emerald-400">
                          {rolePagesCount} / {pages.length} pages enabled
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 lg:hidden" />
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Desktop Side-by-Side Role Permissions Editor */}
          <div className="hidden lg:block lg:col-span-8 rounded-2xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-900/90 p-5 shadow-xs">
            {renderRolePermissionsPanel(false)}
          </div>
        </div>
      )}

      {/* Mobile Bottom Sheet Drawer */}
      {isMobileDrawerOpen && (
        <GlobalModalBackdrop
          isOpen={isMobileDrawerOpen}
          onClose={() => setIsMobileDrawerOpen(false)}
          className="flex lg:hidden items-end justify-center p-0"
          ariaLabelledBy="mobile-role-access-title"
        >
          <div
            data-bottom-sheet="true"
            className="w-full h-[92dvh] flex flex-col rounded-t-3xl bg-white dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden animate-slide-up"
          >
            <SwipeHandle
              onClose={() => setIsMobileDrawerOpen(false)}
              className="pt-2.5 pb-1 shrink-0"
              pillClassName="bg-slate-300 dark:bg-slate-700"
            />
            <h2 id="mobile-role-access-title" className="sr-only">
              Configure Role Page Access
            </h2>
            {renderRolePermissionsPanel(true)}
          </div>
        </GlobalModalBackdrop>
      )}
    </div>
  );
};
