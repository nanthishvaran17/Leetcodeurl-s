import { useState, useEffect, useRef, useCallback } from 'react';
import { getActiveBackendOrigin, isCapacitorNative, isElectron } from '../config/apiConfig';

export interface ContestWSEvent {
  studentId?: number;
  regNo?: string;
  studentName?: string;
  username?: string;
  contestId?: string;
  sessionId?: number;
  q1?: number;
  q2?: number;
  q3?: number;
  q4?: number;
  solvedCount?: number;
  officialRank?: number;
  finishTime?: string;
  participationStatus?: string;
  timestamp?: string;
}

export interface LiveActivityEvent {
  event_id: string;
  version: number;
  timestamp: string;
  student_name: string;
  people_id: string;
  username: string;
  solved_count: number;
  text: string;
}

export interface StudentActivityUpdatePayload {
  event: string;
  type: string;
  contest_id: string;
  people_id: string;
  student_id: number;
  student_name: string;
  reg_no: string;
  account_id: string;
  event_id: string;
  version: number;
  timestamp: string;
  activity: {
    type: string;
    count: number;
    previousCount: number;
    q1: number;
    q2: number;
    q3: number;
    q4: number;
    score_display: string;
    activity_timeline_entry: {
      time: string;
      text: string;
    };
  };
}

export type ConnectionStatus = 'LIVE' | 'RECONNECTING' | 'OFFLINE';

export interface UseContestWebSocketOptions {
  sessionId?: number | string | null;
  contestId?: string | null;
  onBatchUpdate?: (events: any[]) => void;
  onSummaryUpdate?: (event: any) => void;
  onSyncCompleted?: (event: any) => void;
}

export function useContestWebSocket(options: string | UseContestWebSocketOptions) {
  const targetId = typeof options === 'string' 
    ? options 
    : String(options?.contestId || options?.sessionId || '518');

  const onBatchUpdate = typeof options === 'object' ? options?.onBatchUpdate : undefined;
  const onSummaryUpdate = typeof options === 'object' ? options?.onSummaryUpdate : undefined;
  const onSyncCompleted = typeof options === 'object' ? options?.onSyncCompleted : undefined;

  const onBatchUpdateRef = useRef(onBatchUpdate);
  onBatchUpdateRef.current = onBatchUpdate;

  const onSummaryUpdateRef = useRef(onSummaryUpdate);
  onSummaryUpdateRef.current = onSummaryUpdate;

  const onSyncCompletedRef = useRef(onSyncCompleted);
  onSyncCompletedRef.current = onSyncCompleted;

  const [status, setStatus] = useState<ConnectionStatus>('OFFLINE');
  const [syncState, setSyncState] = useState<string>('IDLE');
  const [initialProgress, setInitialProgress] = useState<{ processed: number; total: number; percent: number } | null>(null);
  const [latestUpdate, setLatestUpdate] = useState<StudentActivityUpdatePayload | null>(null);
  const [liveFeed, setLiveFeed] = useState<LiveActivityEvent[]>([]);
  const [snapshotData, setSnapshotData] = useState<any>(null);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<any>(null);
  const pingIntervalRef = useRef<any>(null);
  const retryCountRef = useRef<number>(0);
  const lastVersionRef = useRef<number>(0);
  const processedEventsRef = useRef<Set<string>>(new Set());
  const subscribedSessionRef = useRef<number | null>(null);

  const getWsUrl = useCallback(() => {
    const baseUrl = import.meta.env.VITE_API_URL || (isCapacitorNative() || isElectron() ? getActiveBackendOrigin() : null);
    let protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    let host = window.location.host;
    if (baseUrl) {
      protocol = baseUrl.startsWith('https') ? 'wss:' : 'ws:';
      host = baseUrl.replace(/^https?:\/\//, '').replace(/\/api\/?$/, '').replace(/\/+$/, '');
    }
    const token = localStorage.getItem('token') || localStorage.getItem('auth_token') || sessionStorage.getItem('token');
    const query = token ? `?token=${encodeURIComponent(token)}` : '';
    return `${protocol}//${host}/ws/contest/${targetId}${query}`;
  }, [targetId]);

  const connect = useCallback(() => {
    if (!targetId || targetId === 'null' || targetId === 'undefined') return;

    // Avoid creating duplicate sockets if one is already connecting or connected
    if (wsRef.current && (wsRef.current.readyState === WebSocket.OPEN || wsRef.current.readyState === WebSocket.CONNECTING)) {
      return;
    }

    try {
      const wsUrl = getWsUrl();
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setStatus('LIVE');
        setLastSyncAt(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }));
        retryCountRef.current = 0;

        // Send session subscription if we have one
        if (subscribedSessionRef.current !== null) {
          ws.send(JSON.stringify({ action: 'SUBSCRIBE', session_id: subscribedSessionRef.current }));
        }

        if (lastVersionRef.current > 0) {
          ws.send(JSON.stringify({
            type: 'GET_MISSED_EVENTS',
            last_received_version: lastVersionRef.current
          }));
        } else {
          ws.send(JSON.stringify({ type: 'GET_SNAPSHOT' }));
        }

        // Heartbeat keep-alive
        if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
        pingIntervalRef.current = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send('ping');
          }
        }, 20000);
      };

      ws.onmessage = (event) => {
        try {
          if (event.data === 'pong') return;
          const data = JSON.parse(event.data);
          
          if (!data) return;

          if (data.type === 'BATCH_UPDATES' && Array.isArray(data.events)) {
            const studentEvts: any[] = [];
            for (const item of data.events) {
              if (item?.type === 'CONTEST_SUMMARY_UPDATED') {
                if (onSummaryUpdateRef.current) onSummaryUpdateRef.current(item);
              } else {
                studentEvts.push(item);
              }
            }
            if (studentEvts.length > 0 && onBatchUpdateRef.current) {
              onBatchUpdateRef.current(studentEvts);
            }
            setLastSyncAt(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }));
            return;
          }

          if (data.type === 'CONTEST_SUMMARY_UPDATED') {
            if (onSummaryUpdateRef.current) onSummaryUpdateRef.current(data);
            setLastSyncAt(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }));
            return;
          }

          // Single student live event handler (Incremental Live Update Rule)
          if (
            data.type === 'CONTEST_STUDENT_SOLVED' ||
            data.type === 'CONTEST_RESULT_UPDATED' || 
            data.type === 'STUDENT_LEETCODE_UPDATE' || 
            data.type === 'STUDENT_UPDATED' || 
            data.type === 'LIVE_STUDENT_UPDATE' ||
            data.type === 'QUESTION_SOLVED'
          ) {
            const singleEvt: ContestWSEvent = {
              studentId: data.student_id ?? data.studentId ?? data.id,
              regNo: data.reg_no ?? data.registration_number ?? data.regNo,
              studentName: data.name ?? data.student_name ?? data.studentName,
              username: data.username ?? data.leetcode_username,
              contestId: data.contest_id ?? data.contestId,
              sessionId: data.session_id ?? data.sessionId,
              q1: data.q1 ?? (data.changes?.q1),
              q2: data.q2 ?? (data.changes?.q2),
              q3: data.q3 ?? (data.changes?.q3),
              q4: data.q4 ?? (data.changes?.q4),
              solvedCount: data.solved_count ?? data.solvedCount ?? data.solved ?? data.changes?.stats?.total_solved ?? data.total_contest_solved,
              officialRank: data.official_rank ?? data.rank ?? data.officialRank,
              finishTime: data.finish_time ?? data.finishTime,
              participationStatus: data.participation_status ?? data.participationStatus ?? data.contestStatus,
              timestamp: data.timestamp ?? data.updatedAt ?? data.updated_at
            };

            if (onBatchUpdateRef.current) {
              onBatchUpdateRef.current([singleEvt]);
            }
            setLastSyncAt(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }));
            return;
          }

          if (data.type === 'SYNC_COMPLETED') {
            if (onSyncCompletedRef.current) onSyncCompletedRef.current(data);
            return;
          }

          if (data.event_id) {
            if (processedEventsRef.current.has(data.event_id)) {
              return;
            }
            processedEventsRef.current.add(data.event_id);
            if (processedEventsRef.current.size > 200) {
              const items = Array.from(processedEventsRef.current);
              processedEventsRef.current = new Set(items.slice(50));
            }
          }

          if (data.version && data.version > lastVersionRef.current) {
            lastVersionRef.current = data.version;
          }

          if (data.type === 'SNAPSHOT_RESPONSE') {
            setSnapshotData(data);
            setSyncState(data.sync_state || 'LIVE_SYNC_ACTIVE');
            if (data.live_feed) {
              setLiveFeed(data.live_feed);
            }
          } else if (data.type === 'INITIAL_SYNC_PROGRESS') {
            setSyncState('INITIAL_SYNC');
            setInitialProgress({
              processed: data.processed,
              total: data.total,
              percent: data.progress_percent
            });
          } else if (data.type === 'INITIAL_SYNC_COMPLETE') {
            setSyncState('LIVE_SYNC_ACTIVE');
            setInitialProgress(null);
          } else if (data.type === 'STUDENT_ACTIVITY_UPDATED') {
            setLatestUpdate(data);
            setLastSyncAt(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }));
            
            const feedItem: LiveActivityEvent = {
              event_id: data.event_id,
              version: data.version,
              timestamp: data.timestamp,
              student_name: data.student_name,
              people_id: data.people_id,
              username: data.account_id,
              solved_count: data.activity.count,
              text: data.activity.activity_timeline_entry.text
            };
            setLiveFeed(prev => [feedItem, ...prev.slice(0, 49)]);
          } else if (data.type === 'MISSED_EVENTS_RESPONSE') {
            if (Array.isArray(data.events)) {
              data.events.forEach((evt: StudentActivityUpdatePayload) => {
                setLatestUpdate(evt);
              });
            }
          } else if (data.type === 'VIRTUAL_RESULT_UPDATED' || data.type === 'VIRTUAL_ATTEMPT_STARTED') {
            setLastSyncAt(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }));
            window.dispatchEvent(new CustomEvent('ws_virtual_event', { detail: data }));
          } else if (data.type === 'SUBSCRIBED') {
            if (import.meta.env.DEV) {
              console.log('[WS_SUBSCRIBED] session_id=', data.session_id);
            }
          }
        } catch (err) {
          console.warn('[WS_PARSE_ERR]', err);
        }
      };

      ws.onclose = () => {
        if (pingIntervalRef.current) {
          clearInterval(pingIntervalRef.current);
          pingIntervalRef.current = null;
        }
        setStatus('OFFLINE');
        wsRef.current = null;
        
        const backoffMs = Math.min(8000, Math.pow(2, retryCountRef.current) * 1000);
        retryCountRef.current += 1;
        reconnectTimeoutRef.current = setTimeout(() => {
          connect();
        }, backoffMs);
      };

      ws.onerror = () => {
        setStatus('OFFLINE');
        ws.close();
      };
    } catch (e) {
      setStatus('OFFLINE');
    }
  }, [targetId, getWsUrl]);

  // Public method to subscribe to a session's events at runtime
  const subscribeSession = useCallback((sessionId: number) => {
    subscribedSessionRef.current = sessionId;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ action: 'SUBSCRIBE', session_id: sessionId }));
    }
  }, []);

  const unsubscribeSession = useCallback((sessionId: number) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ action: 'UNSUBSCRIBE', session_id: sessionId }));
    }
    if (subscribedSessionRef.current === sessionId) {
      subscribedSessionRef.current = null;
    }
  }, []);

  useEffect(() => {
    connect();

    const handleResume = () => {
      if (document.visibilityState === 'visible') {
        if (!wsRef.current || wsRef.current.readyState === WebSocket.CLOSED || wsRef.current.readyState === WebSocket.CLOSING) {
          retryCountRef.current = 0;
          if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
          connect();
        }
      }
    };

    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('focus', handleResume);

    return () => {
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('focus', handleResume);
      if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [connect]);

  return {
    status,
    syncState,
    initialProgress,
    latestUpdate,
    liveFeed,
    snapshotData,
    lastSyncAt,
    subscribeSession,
    unsubscribeSession,
    wsRef
  };
}
