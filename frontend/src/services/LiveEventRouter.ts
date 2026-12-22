import { QueryClient } from '@tanstack/react-query';
import { studentLiveStore } from '../stores/studentLiveStore';
import { invalidateApiCachePrefixes } from './api';
import { clearAllStudentCaches } from '../utils/rosterCache';

// DEV telemetry logging — logs critical sync pipeline steps
const DEV = import.meta.env.DEV;
function devLog(...args: any[]) {
  if (DEV) console.log('[LiveEventRouter]', ...args);
}

export class LiveEventRouter {
  private queryClient: QueryClient;
  private invalidateTimeouts: Map<string, any> = new Map();

  /**
   * Sequence guard map: prevents stale VIRTUAL_RESULT_UPDATED events from
   * overwriting fresher data in the contest matrix cache.
   * Key: `virtual_${sessionId}_${studentId}` → last accepted sequence (epoch ms)
   */
  private lastVirtualSequence: Map<string, number> = new Map();

  constructor(queryClient: QueryClient) {
    this.queryClient = queryClient;
  }

  // Debounced invalidation + refetch — executes immediately on next microtask/tick when delay is 0
  private debouncedInvalidate(queryKey: any[], delay: number = 0) {
    const keyStr = JSON.stringify(queryKey);
    if (this.invalidateTimeouts.has(keyStr)) {
      clearTimeout(this.invalidateTimeouts.get(keyStr));
    }
    
    const timeout = setTimeout(() => {
      this.queryClient.invalidateQueries({
        queryKey,
        refetchType: 'active', // Only refetch if currently being observed
      });
      this.invalidateTimeouts.delete(keyStr);
    }, delay);
    
    this.invalidateTimeouts.set(keyStr, timeout);
  }

  private clearLiveFrontendCaches(scope: 'student' | 'staff' | 'all') {
    const prefixes = [
      '/students',
      '/admin/staff-list',
      '/admin/unassigned-students',
      '/admin/recycle-bin',
      '/faculty-assignments',
      '/command-center',
      '/analytics',
      '/leaderboard',
      '/departments',
      '/reports',
      '/growth',
      '/hr-candidate-finder',
      '/placement-eligibility',
      '/gamification',
      '/institutional',
      '/data-issues',
      '/messaging/available-recipients',
      '/public',
      '/auth/session',
      '/auth/me',
    ];
    invalidateApiCachePrefixes(prefixes);

    if (scope === 'student' || scope === 'all') {
      try {
        clearAllStudentCaches();
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem('nec_leetcode_students_cache');
        }
      } catch (_e) {}
    }

    if (typeof sessionStorage !== 'undefined') {
      try {
        Object.keys(sessionStorage).forEach((k) => {
          if (
            k.startsWith('nec_my_assigned_students_') ||
            k.startsWith('nec_my_mentoring_summary_') ||
            k.startsWith('nec_my_priority_students_')
          ) {
            sessionStorage.removeItem(k);
          }
        });
      } catch (_e) {}
    }
  }

  /**
   * Sequence guard for virtual events.
   * Returns true if the incoming sequence is newer than the last accepted one for this scope.
   * Automatically updates the map when accepting.
   */
  private isVirtualEventFresh(sessionId: number, studentId: number, sequence: number): boolean {
    const key = `virtual_${sessionId}_${studentId}`;
    const last = this.lastVirtualSequence.get(key) ?? 0;
    if (sequence <= last) {
      devLog(`[SEQ_DROP] Dropping stale virtual event seq=${sequence} for ${key} (last=${last})`);
      return false;
    }
    this.lastVirtualSequence.set(key, sequence);
    return true;
  }

  /**
   * Surgically patch a single student's contest result row in the React Query
   * contest matrix cache. Only the changed student's object reference changes —
   * all other rows keep their references (structural sharing via RQ).
   *
   * Cache key convention: ['contests', 'matrix', sessionId]
   * Shape expected: { items: any[], total: number, metrics: any, ... }
   */
  private patchContestMatrixRow(
    sessionId: number,
    studentId: number,
    changes: Record<string, any>
  ) {
    const cacheKey = ['contests', 'matrix', sessionId];
    this.queryClient.setQueryData(cacheKey, (prev: any) => {
      if (!prev) return prev;
      const items: any[] = prev.items || prev.rows || [];
      if (!items.length) return prev;

      const idStr = String(studentId);
      let patched = false;
      const nextItems = items.map((row: any) => {
        if (String(row.student_id) !== idStr) return row;
        patched = true;
        devLog(`[MATRIX_PATCH] Patching contest matrix row student=${studentId} session=${sessionId}`, changes);
        return { ...row, ...changes };
      });

      if (!patched) return prev; // student not found in current page — no mutation
      return { ...prev, items: nextItems };
    });
  }

  /**
   * Patch the React Query canonical cache for a single student update.
   * This is O(n) on the canonical array but keeps RQ as the source of truth.
   * Structural sharing in RQ means unchanged entries keep their references.
   */
  private patchCanonicalStudent(
    studentId: string | number,
    changes: Record<string, any>,
    incomingVersion?: number
  ) {
    const idStr = String(studentId);
    this.queryClient.setQueriesData(
      { queryKey: ['students', 'canonical'] },
      (prev: any[] | undefined) => {
        if (!prev) return prev;

        let patched = false;
        const next = prev.map(s => {
          if (String(s.id) !== idStr) return s; // preserve reference for unchanged

          // Version guard — never apply stale events
          const liveVersion = s.version || 0;
          const rqVersion = incomingVersion || 0;
          if (rqVersion > 0 && rqVersion < liveVersion) {
            devLog(`Skipping stale event version=${rqVersion} for student=${idStr} (live=${liveVersion})`);
            return s;
          }

          patched = true;
          devLog(`Patching canonical cache: student=${idStr}`, changes);

          // Deep-merge stats if changes include stats-level fields
          const merged: any = { ...s };
          if (changes.stats) {
            merged.stats = { ...(s.stats || {}), ...changes.stats };
          }
          // Apply top-level fields from changes
          Object.entries(changes).forEach(([k, v]) => {
            if (k !== 'stats') merged[k] = v;
          });
          if (merged.stats) {
            if (merged.stats.easy_solved !== undefined) merged.easy_solved = merged.stats.easy_solved;
            if (merged.stats.medium_solved !== undefined) merged.medium_solved = merged.stats.medium_solved;
            if (merged.stats.hard_solved !== undefined) merged.hard_solved = merged.stats.hard_solved;
            if (merged.stats.total_solved !== undefined) merged.total_solved = merged.stats.total_solved;
          }
          if (incomingVersion) merged.version = incomingVersion;

          return merged;
        });

        if (!patched) return prev; // No mutation — keep same reference
        return next;
      }
    );

    // Also surgically patch paginated StudentMasterPage queries in 0ms
    this.queryClient.setQueriesData(
      { queryKey: ['students-master'] },
      (prev: any) => {
        if (!prev || !Array.isArray(prev.items)) return prev;
        let patched = false;
        const nextItems = prev.items.map((s: any) => {
          if (String(s.id) !== idStr) return s;
          patched = true;
          return { ...s, ...changes, stats: changes.stats ? { ...(s.stats || {}), ...changes.stats } : s.stats };
        });
        return patched ? { ...prev, items: nextItems } : prev;
      }
    );
  }

  /**
   * Add a brand new student to the React Query canonical cache.
   * Used when STUDENT_CREATED arrives via WebSocket.
   */
  private addToCanonicalCache(student: any) {
    this.queryClient.setQueriesData(
      { queryKey: ['students', 'canonical'] },
      (prev: any[] | undefined) => {
        if (!prev) return prev;
        const exists = prev.some(s => String(s.id) === String(student.id));
        if (exists) return prev;
        devLog(`Adding new student=${student.id} to canonical cache`);
        return [...prev, student];
      }
    );
  }

  /**
   * Remove a student from the React Query canonical cache.
   */
  private removeFromCanonicalCache(studentId: string | number) {
    const idStr = String(studentId);
    this.queryClient.setQueriesData(
      { queryKey: ['students', 'canonical'] },
      (prev: any[] | undefined) => {
        if (!prev) return prev;
        const next = prev.filter(s => String(s.id) !== idStr);
        if (next.length === prev.length) return prev;
        devLog(`Removed student=${idStr} from canonical cache`);
        return next;
      }
    );
  }

  public handleBatch(events: any[]) {
    if (!events || events.length === 0) return;
    
    const batchStartTime = performance.now();
    const serverTimestamps: number[] = [];

    const affectedDepartments = new Set<number>();
    let shouldInvalidateStaff = false;
    let shouldInvalidateStudents = false;
    let shouldInvalidateLightStudentDetails = false;
    let shouldInvalidateContests = false;
    let shouldInvalidateDashboards = false;
    let latestRealtimeEvent: any = null;

    events.forEach(event => {
      const { type, entityId, student_id, staff_id, faculty_id, changes, data, version, server_timestamp } = event;
      const effectiveId = entityId || student_id || staff_id || faculty_id;
      latestRealtimeEvent = event;
      
      if (server_timestamp) {
          serverTimestamps.push(server_timestamp);
      }

      switch (type) {
        case 'STUDENT_CREATED':
          this.clearLiveFrontendCaches('student');
          if (data && data.id) {
            studentLiveStore.addStudent(data);
            this.addToCanonicalCache(data);
          }
          shouldInvalidateStudents = true;
          shouldInvalidateDashboards = true;
          if (data?.department_id || event.department_id) {
            affectedDepartments.add(data?.department_id || event.department_id);
          }
          break;

        case 'STUDENT_UPDATED':
        case 'leaderboard_update': // legacy support
          this.clearLiveFrontendCaches('student');
          if (effectiveId) {
            const student = studentLiveStore.getStudent(effectiveId);
            const patchData = data || changes || {};

            if (patchData.is_active === false) {
              studentLiveStore.deleteStudent(effectiveId);
              this.removeFromCanonicalCache(effectiveId);
              shouldInvalidateStudents = true;
            } else {
              // 1. Patch the live store (O(1) — only re-renders the changed row)
              studentLiveStore.updateStudent(effectiveId, {
                ...patchData,
                version
              });

              // 2. Patch React Query canonical & master paginated caches at 0ms
              this.patchCanonicalStudent(effectiveId, patchData, version);

              const hasFullRecord = Boolean(patchData.id && patchData.reg_no && patchData.name);
              const deptChanged = Boolean(
                student &&
                patchData.department_id !== undefined &&
                Number(student.department_id) !== Number(patchData.department_id)
              );
              if (!hasFullRecord || deptChanged) {
                shouldInvalidateStudents = true;
              } else {
                shouldInvalidateLightStudentDetails = true;
              }
            }

            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('student_updated', {
                detail: { id: effectiveId, ...patchData }
              }));
            }

            shouldInvalidateDashboards = true;
            if (student && student.department_id) {
              affectedDepartments.add(student.department_id);
            } else if (event.department_id || patchData.department_id) {
              affectedDepartments.add(event.department_id || patchData.department_id);
            }
          }
          break;

        case 'STUDENT_BATCH_UPDATED':
          if (event.updates && Array.isArray(event.updates)) {
            event.updates.forEach((update: any) => {
              const uId = update.id;
              if (!uId) return;
              const student = studentLiveStore.getStudent(uId);
              
              // We mimic the changes payload structure expected by store/RQ
              const simulatedChanges = {
                reg_no: update.reg_no,
                name: update.name,
                username: update.username,
                total_solved: update.total_solved ?? update.stats?.total_solved,
                easy_solved: update.easy_solved ?? update.stats?.easy_solved,
                medium_solved: update.medium_solved ?? update.stats?.medium_solved,
                hard_solved: update.hard_solved ?? update.stats?.hard_solved,
                contest_rating: update.contest_rating ?? update.stats?.contest_rating,
                streak_count: update.streak_count ?? update.stats?.streak_count,
                total_active_days: update.total_active_days ?? update.stats?.total_active_days,
                stats: {
                  total_solved: update.stats?.total_solved ?? update.total_solved,
                  easy_solved: update.stats?.easy_solved ?? update.easy_solved,
                  medium_solved: update.stats?.medium_solved ?? update.medium_solved,
                  hard_solved: update.stats?.hard_solved ?? update.hard_solved,
                  contest_rating: update.stats?.contest_rating ?? update.contest_rating,
                  sync_status: update.stats?.sync_status ?? update.sync_status,
                  status: update.stats?.status ?? update.status,
                  last_verified_at: update.stats?.last_verified_at ?? update.last_verified_at ?? event.timestamp
                }
              };
              
              const v = update.version;
              studentLiveStore.updateStudent(uId, { ...simulatedChanges, version: v });
              this.patchCanonicalStudent(uId, simulatedChanges, v);

              shouldInvalidateDashboards = true;
              if (student && student.department_id) {
                affectedDepartments.add(student.department_id);
              }
            });
          }
          break;

        case 'STUDENT_DELETED': {
          this.clearLiveFrontendCaches('student');
          const idsToDelete: Array<string | number> = Array.isArray(event.student_ids) && event.student_ids.length > 0
            ? event.student_ids
            : (effectiveId ? [effectiveId] : []);
          idsToDelete.forEach((delId) => {
            const student = studentLiveStore.getStudent(delId);
            if (student && student.department_id) {
              affectedDepartments.add(student.department_id);
            }
            studentLiveStore.deleteStudent(delId);
            this.removeFromCanonicalCache(delId);
          });
          shouldInvalidateStudents = true;
          shouldInvalidateDashboards = true;
          break;
        }

        case 'sync_progress':
          if (event.student_update && event.student_update.id) {
            const u = event.student_update;
            const uId = u.id;
            const student = studentLiveStore.getStudent(uId);

            const simulatedChanges = {
              reg_no: u.reg_no,
              name: u.name,
              username: u.username,
              total_solved: u.total_solved,
              easy_solved: u.easy_solved,
              medium_solved: u.medium_solved,
              hard_solved: u.hard_solved,
              contest_rating: u.contest_rating,
              stats: {
                total_solved: u.total_solved,
                easy_solved: u.easy_solved,
                medium_solved: u.medium_solved,
                hard_solved: u.hard_solved,
                contest_rating: u.contest_rating,
                sync_status: u.sync_status || u.status,
                status: u.status,
                last_verified_at: event.timestamp || new Date().toISOString()
              }
            };

            const v = u.version || 1;
            studentLiveStore.updateStudent(uId, { ...simulatedChanges, version: v });
            this.patchCanonicalStudent(uId, simulatedChanges, v);

            shouldInvalidateDashboards = true;
            if (student && student.department_id) {
              affectedDepartments.add(student.department_id);
            }
          }
          break;

        case 'ROLE_ACCESS_UPDATED':
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('role_access_updated'));
          }
          break;

        case 'sync_complete':
        case 'SYNC_COMPLETED':
        case 'IMPORT_COMPLETED':
        case 'FRIDAY_OFFICIAL_RATINGS_UPDATED':
          this.clearLiveFrontendCaches('all');
          shouldInvalidateStudents = true;
          shouldInvalidateDashboards = true;
          shouldInvalidateContests = true;
          break;

        case 'STAFF_CREATED':
        case 'STAFF_UPDATED':
        case 'STAFF_DELETED':
          this.clearLiveFrontendCaches('staff');
          shouldInvalidateStaff = true;
          shouldInvalidateDashboards = true;
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('nec_staff_updated', { detail: event }));
          }
          break;

        case 'STAFF_ALLOCATION_UPDATED':
        case 'DEPARTMENT_METRICS_UPDATED':
          this.clearLiveFrontendCaches('all');
          shouldInvalidateStaff = true;
          shouldInvalidateStudents = true;
          shouldInvalidateDashboards = true;
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('nec_staff_updated', { detail: event }));
          }
          break;
          
        case 'CONTEST_RESULT_UPDATED':
        case 'CONTEST_SUMMARY_UPDATED':
          shouldInvalidateContests = true;
          break;

        default:
          devLog('Unhandled batch event:', type, event);
      }
    });

    // Targeted invalidations only — never queryClient.invalidateQueries() with no key
    if (shouldInvalidateStaff) {
      this.debouncedInvalidate(['staffList'], 0);
      this.debouncedInvalidate(['staff'], 0);
      this.debouncedInvalidate(['users'], 0);
      this.debouncedInvalidate(['unassignedStudents'], 0);
      this.debouncedInvalidate(['mentorRoster'], 0);
      this.debouncedInvalidate(['departments'], 0);
      this.debouncedInvalidate(['students', 'canonical'], 10);
    }

    if (shouldInvalidateStudents) {
      this.debouncedInvalidate(['students', 'canonical'], 0);
      this.debouncedInvalidate(['students'], 0);
      this.debouncedInvalidate(['students-master'], 0);
      this.debouncedInvalidate(['student'], 0);
      this.debouncedInvalidate(['leaderboard'], 0);
      this.debouncedInvalidate(['departments'], 0);
      this.debouncedInvalidate(['unassignedStudents'], 0);
      this.debouncedInvalidate(['mentorRoster'], 0);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('refresh_students_data'));
      }
    } else if (shouldInvalidateLightStudentDetails) {
      this.debouncedInvalidate(['student'], 0);
      this.debouncedInvalidate(['mentorRoster'], 0);
    }

    if (shouldInvalidateContests) {
      this.debouncedInvalidate(['contests'], 0);
    }

    if (shouldInvalidateDashboards) {
      this.debouncedInvalidate(['dashboard', 'summary'], 0);
      this.debouncedInvalidate(['dashboard', 'metrics'], 0);
      this.debouncedInvalidate(['dashboard'], 10);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('refresh_dashboard_summary'));
      }
    }

    if (latestRealtimeEvent && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('nec_realtime_sync', {
        detail: { events, latest: latestRealtimeEvent, type: latestRealtimeEvent.type }
      }));
    }

    affectedDepartments.forEach(deptId => {
      this.debouncedInvalidate(['department', deptId, 'summary']);
    });

    // Latency Telemetry
    if (serverTimestamps.length > 0) {
        const avgServerTime = serverTimestamps.reduce((a, b) => a + b, 0) / serverTimestamps.length;
        const now = Date.now();
        const totalNetworkLatency = now - avgServerTime;
        const cacheUpdateTime = performance.now() - batchStartTime;
        
        devLog(
          `${events.length} events | Network: ~${Math.max(0, totalNetworkLatency).toFixed(0)}ms | ` +
          `Cache patch: ${cacheUpdateTime.toFixed(1)}ms | TOTAL: ~${(Math.max(0, totalNetworkLatency) + cacheUpdateTime).toFixed(0)}ms`
        );
    }
  }

  public handleMessage(event: any) {
    const { type } = event;
    devLog('handleMessage:', type, event);
    
    switch (type) {
      case 'STUDENT_CREATED':
      case 'STUDENT_BATCH_UPDATED':
      case 'STUDENT_UPDATED':
      case 'STUDENT_DELETED':
      case 'STAFF_CREATED':
      case 'STAFF_UPDATED':
      case 'STAFF_DELETED':
      case 'STAFF_ALLOCATION_UPDATED':
      case 'DEPARTMENT_METRICS_UPDATED':
      case 'ROLE_ACCESS_UPDATED':
        this.handleBatch([event]);
        break;

      case 'VIRTUAL_RESULT_UPDATED': {
        // Direct single-event delivery (not batched) from VIRTUAL_RESULT_UPDATED
        const { session_id, student_id, metrics, sequence = 0, version } = event;
        if (!session_id || !student_id) break;

        if (!this.isVirtualEventFresh(session_id, student_id, sequence)) break;

        // Surgically patch the contest matrix row — zero full re-fetch
        this.patchContestMatrixRow(session_id, student_id, {
          participation_status: 'VIRTUAL',
          status: 'VIRTUAL',
          q1: metrics?.q1 ?? 0,
          q2: metrics?.q2 ?? 0,
          q3: metrics?.q3 ?? 0,
          q4: metrics?.q4 ?? 0,
          total_solved: metrics?.solved_count ?? 0,
          total_contest_solved: metrics?.solved_count ?? 0,
          version,
        });

        // Debounced aggregate metrics refresh (triggers re-fetch of full metrics block)
        this.debouncedInvalidate(['contests', 'matrix', session_id], 500);
        devLog(`[VIRTUAL_RESULT_UPDATED] session=${session_id} student=${student_id} solved=${metrics?.solved_count}`);
        break;
      }

      case 'SUNDAY_REPORT_APPROVAL_READY': {
        window.dispatchEvent(
          new CustomEvent('sunday_report_approval_ready', {
            detail: event?.payload || event,
          })
        );
        break;
      }

      case 'SUNDAY_REPORT_APPROVAL_RESOLVED': {
        window.dispatchEvent(new CustomEvent('sunday_report_approval_resolved'));
        break;
      }

      case 'VIRTUAL_ATTEMPT_STARTED': {
        const { session_id } = event;
        if (session_id) {
          // Debounced invalidation so the virtual attempt count reflects in the UI
          this.debouncedInvalidate(['contests', 'virtual-attempts', session_id], 300);
        }
        devLog('[VIRTUAL_ATTEMPT_STARTED]', event);
        break;
      }

      case 'IMPORT_COMPLETED':
        // A new import happened — we must refetch the full canonical list and reconcile
        devLog('IMPORT_COMPLETED: forcing canonical refetch');
        this.queryClient.invalidateQueries({
          queryKey: ['students', 'canonical'],
          refetchType: 'active',
        });
        this.debouncedInvalidate(['dashboard']);
        this.debouncedInvalidate(['department']);
        break;
        
      case 'FRIDAY_OFFICIAL_RATINGS_UPDATED':
      case 'SYNC_COMPLETED':
      case 'sync_complete':
        devLog('SYNC_COMPLETED / FRIDAY_OFFICIAL_RATINGS_UPDATED: forcing canonical refetch for full reconciliation');
        this.queryClient.invalidateQueries({
          queryKey: ['students', 'canonical'],
          refetchType: 'active',
        });
        this.queryClient.invalidateQueries({
          queryKey: ['students'],
          refetchType: 'active',
        });
        this.queryClient.invalidateQueries({
          queryKey: ['leaderboard'],
          refetchType: 'active',
        });
        this.queryClient.invalidateQueries({
          queryKey: ['contests'],
          refetchType: 'active',
        });
        this.debouncedInvalidate(['dashboard', 'summary']);
        this.debouncedInvalidate(['dashboard']);
        this.debouncedInvalidate(['contests']);
        this.debouncedInvalidate(['leaderboard']);
        this.debouncedInvalidate(['sync']);
        window.dispatchEvent(new Event('refresh_dashboard_summary'));
        window.dispatchEvent(new Event('refresh_students_data'));
        break;
        
      default:
        devLog('Unhandled single WS message:', type);
    }
  }

  public handleReconnect(subscribedSessionId?: number) {
    devLog('WebSocket reconnected. Performing targeted reconciliation...');
    // Invalidate everything that might have changed while offline.
    // The canonical student refetch triggers reconcile, keeping the live store fresh.
    this.queryClient.invalidateQueries({
      queryKey: ['students', 'canonical'],
      refetchType: 'active',
    });
    this.debouncedInvalidate(['dashboard']);
    this.debouncedInvalidate(['contests']);
    this.debouncedInvalidate(['staff']);

    // If we were watching a specific session, refresh its matrix
    if (subscribedSessionId) {
      this.debouncedInvalidate(['contests', 'matrix', subscribedSessionId], 200);
    }
  }
}
