import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X, Award, FileText, Send, ExternalLink,
  Activity, CheckSquare, PlusCircle, Edit3, RefreshCw, Flame
} from 'lucide-react';
import api from '../services/api';
import { StudentEditOverlay } from './StudentEditOverlay';
import { SwipeHandle } from './SwipeHandle';
import { useNotification } from '../context/NotificationContext';
import { useScrollLock } from '../hooks/useScrollLock';
import { normalizeYear } from '../utils/filterUtils';

interface StudentMentoringDetailProps {
  student: any;
  onClose: () => void;
  onRefresh?: () => void;
}

export const StaffMentoringDetailModal: React.FC<StudentMentoringDetailProps> = ({
  student,
  onClose,
  onRefresh
}) => {
  const { notify } = useNotification();
  const [currentStudent, setCurrentStudent] = useState<any>(student);
  const [activeTab, setActiveTab] = useState<'overview' | 'notes' | 'followups'>('overview');
  const [notes, setNotes] = useState<any[]>([]);
  const [followUps, setFollowUps] = useState<any[]>([]);
  const [loadingNotes, setLoadingNotes] = useState<boolean>(false);
  const [loadingFollowUps, setLoadingFollowUps] = useState<boolean>(false);
  const [showEditOverlay, setShowEditOverlay] = useState<boolean>(false);

  // New Note Form
  const [newNote, setNewNote] = useState<string>('');
  const [escalation, setEscalation] = useState<string>('NORMAL');
  const [submittingNote, setSubmittingNote] = useState<boolean>(false);

  // New Follow-Up Form
  const [followUpTitle, setFollowUpTitle] = useState<string>('');
  const [dueDate, setDueDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() + 3);
    return d.toISOString().split('T')[0];
  });
  const [followUpNotes, setFollowUpNotes] = useState<string>('');
  const [submittingFollowUp, setSubmittingFollowUp] = useState<boolean>(false);
  const [refreshingLive, setRefreshingLive] = useState<boolean>(false);

  const fetchStudentDetails = async () => {
    const targetId = student?.id || student?.student_id;
    if (!targetId) return;
    try {
      const res = await api.get(`/students/${targetId}`);
      if (res.data) {
        setCurrentStudent(res.data);
      }
    } catch (err) {
      console.error('Error fetching student details:', err);
    }
  };

  useEffect(() => {
    const targetId = student?.id || student?.student_id;
    if (targetId) {
      setCurrentStudent(student);
      fetchStudentDetails();
      fetchNotes();
      fetchFollowUps();
    }

    const handleStudentUpdated = (e: any) => {
      const updated = e.detail;
      if (updated && (String(updated.id) === String(targetId) || String(updated.reg_no).toUpperCase() === String(student?.reg_no).toUpperCase())) {
        fetchStudentDetails();
      }
    };
    window.addEventListener('student_updated', handleStudentUpdated);
    return () => window.removeEventListener('student_updated', handleStudentUpdated);
  }, [student?.id, student?.student_id]);

  // Hide mobile bottom navigation bar while drawer is open
  useEffect(() => {
    if (!student) return;
    document.body.classList.add('hide-mobile-bottom-nav');
    window.dispatchEvent(new CustomEvent('hide_mobile_bottom_nav'));
    return () => {
      document.body.classList.remove('hide-mobile-bottom-nav');
      window.dispatchEvent(new CustomEvent('show_mobile_bottom_nav'));
    };
  }, [Boolean(student)]);

  const fetchNotes = async () => {
    const targetId = student?.id || student?.student_id;
    if (!targetId) return;
    setLoadingNotes(true);
    try {
      const res = await api.get(`/faculty-assignments/notes/${targetId}`);
      setNotes(res.data || []);
    } catch (err) {
      console.error('Error fetching notes:', err);
    } finally {
      setLoadingNotes(false);
    }
  };

  const fetchFollowUps = async () => {
    const targetId = student?.id || student?.student_id;
    if (!targetId) return;
    setLoadingFollowUps(true);
    try {
      const res = await api.get('/faculty-assignments/follow-ups');
      const studentFollowUps = (res.data || []).filter((f: any) => String(f.student_id) === String(targetId));
      setFollowUps(studentFollowUps);
    } catch (err) {
      console.error('Error fetching follow ups:', err);
    } finally {
      setLoadingFollowUps(false);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNote.trim()) return;

    const targetId = student?.id || student?.student_id;
    setSubmittingNote(true);
    try {
      await api.post('/faculty-assignments/notes', {
        student_id: targetId,
        note: newNote.trim(),
        escalation_level: escalation
      });
      setNewNote('');
      fetchNotes();
      const studentLabel = currentStudent?.name || student?.name || 'Student';
      notify.success('Note Logged', `Mentoring note added for ${studentLabel}.`);
      if (onRefresh) onRefresh();
    } catch (err: any) {
      notify.error('Action Failed', err.response?.data?.detail || 'Failed to add note');
    } finally {
      setSubmittingNote(false);
    }
  };

  const handleAddFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!followUpTitle.trim() || !dueDate) return;

    const targetId = student?.id || student?.student_id;
    setSubmittingFollowUp(true);
    try {
      await api.post('/faculty-assignments/follow-ups', {
        student_id: targetId,
        title: followUpTitle.trim(),
        due_date: dueDate,
        notes: followUpNotes.trim() || undefined
      });
      setFollowUpTitle('');
      setFollowUpNotes('');
      fetchFollowUps();
      const studentLabel = currentStudent?.name || student?.name || 'Student';
      notify.success('Follow-Up Scheduled', `Mentoring follow-up for ${studentLabel} scheduled for ${dueDate}.`);
      if (onRefresh) onRefresh();
    } catch (err: any) {
      notify.error('Action Failed', err.response?.data?.detail || 'Failed to schedule follow-up');
    } finally {
      setSubmittingFollowUp(false);
    }
  };

  const handleToggleFollowUpStatus = async (followUpId: number, currentStatus: string) => {
    const nextStatus = currentStatus === 'COMPLETED' ? 'PENDING' : 'COMPLETED';
    try {
      await api.put(`/faculty-assignments/follow-ups/${followUpId}`, {
        status: nextStatus
      });
      fetchFollowUps();
      if (onRefresh) onRefresh();
    } catch (err) {
      console.error(err);
    }
  };

  const handleRefreshLive = async () => {
    const targetId = student?.id || student?.student_id;
    if (refreshingLive || !targetId) return;
    setRefreshingLive(true);
    notify.info('Live Sync Started', `Fetching live LeetCode stats for ${currentStudent?.name || student?.name}...`);
    try {
      await api.post(`/students/${targetId}/refresh-live`);
      notify.success('Live Stats Updated', `Successfully updated live statistics for ${currentStudent?.name || student?.name}.`);
      await fetchStudentDetails();
      if (onRefresh) onRefresh();
    } catch (err: any) {
      notify.error('Refresh Failed', err.response?.data?.detail || 'Failed to refresh live data.');
    } finally {
      setRefreshingLive(false);
    }
  };

  useScrollLock(Boolean(student));

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showEditOverlay) {
          setShowEditOverlay(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose, showEditOverlay]);

  if (!student || typeof document === 'undefined') return null;

  // Stat Value Resolution across nested stats & root student object
  const totalSolved = currentStudent?.stats?.total_solved ?? currentStudent?.total_solved ?? student?.stats?.total_solved ?? student?.total_solved ?? 0;
  const easySolved = currentStudent?.stats?.easy_solved ?? currentStudent?.easy_solved ?? student?.stats?.easy_solved ?? student?.easy_solved ?? 0;
  const mediumSolved = currentStudent?.stats?.medium_solved ?? currentStudent?.medium_solved ?? student?.stats?.medium_solved ?? student?.medium_solved ?? 0;
  const hardSolved = currentStudent?.stats?.hard_solved ?? currentStudent?.hard_solved ?? student?.stats?.hard_solved ?? student?.hard_solved ?? 0;

  const rawRating = currentStudent?.stats?.contest_rating ?? currentStudent?.contest_rating ?? student?.stats?.contest_rating ?? student?.contest_rating;
  const numericRating = rawRating != null ? Number(rawRating) : 0;
  const rating = numericRating > 0 ? numericRating : null;

  const streak = currentStudent?.stats?.current_streak ?? currentStudent?.stats?.max_streak ?? currentStudent?.current_streak ?? currentStudent?.max_streak ?? student?.stats?.current_streak ?? student?.stats?.max_streak ?? student?.current_streak ?? student?.max_streak ?? 0;
  const rawHandle = currentStudent?.stats?.leetcode_username || currentStudent?.leetcode_username || currentStudent?.username || student?.stats?.leetcode_username || student?.leetcode_username || student?.username;
  const leetcodeHandle = rawHandle ? String(rawHandle).replace(/^@/, '').trim() : '';

  const statusLabel = currentStudent?.status_label || student?.status_label || (totalSolved >= 100 ? 'Excellent' : totalSolved >= 30 ? 'Improving' : 'At Risk');

  const displayName = currentStudent?.name || student?.name || 'Student';
  const displayRegNo = currentStudent?.reg_no || student?.reg_no || '';
  const displayDept = typeof (currentStudent?.department || student?.department) === 'object'
    ? (currentStudent?.department?.code || currentStudent?.department?.name || student?.department?.code || student?.department?.name)
    : (currentStudent?.department_name || currentStudent?.department || student?.department_name || student?.department || 'DEPT');
  const displayYearRaw = currentStudent?.year_level || student?.year_level || currentStudent?.year || student?.year || '';
  const normYear = normalizeYear(displayYearRaw, displayRegNo);
  const cleanDisplayYear = normYear || String(displayYearRaw || '').replace(/\b(?:year|yr)\b/gi, '').trim();

  const statusTone =
    statusLabel === 'Excellent' || statusLabel === 'Completed'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
      : statusLabel === 'At Risk'
        ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
        : 'bg-amber-500/15 text-amber-300 border-amber-500/30';

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      data-drawer="student-mentoring-detail"
      className="fixed inset-0 z-[100000] flex justify-center items-end sm:justify-end sm:items-stretch bg-slate-950/80 dark:bg-black/85 backdrop-blur-md animate-fade-in p-0 overflow-hidden no-drawer-swipe touch-pan-y overscroll-x-none"
      style={{ touchAction: 'pan-y', overscrollBehaviorX: 'none' }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        role="document"
        data-bottom-sheet="true"
        className="w-full max-w-xl h-[92dvh] sm:h-[100dvh] bg-white dark:bg-[#0D111A] sm:border-l border-slate-200 dark:border-white/[0.08] shadow-2xl flex flex-col rounded-t-[28px] sm:rounded-none overflow-hidden text-slate-900 dark:text-slate-100 animate-slide-up-drawer sm:animate-none"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <div className="relative bg-gradient-to-br from-[#0c1324] via-[#0a101d] to-[#080d18] text-white shrink-0 border-b border-white/[0.08]">
          {/* Mobile Swipe-Down Handle */}
          <SwipeHandle
            onClose={onClose}
            className="pt-2.5 pb-1 sm:hidden"
            pillClassName="bg-white/35 hover:bg-white/55"
          />

          {/* Close Button */}
          <button
            type="button"
            onClick={onClose}
            className="absolute top-3 sm:top-4 right-3.5 sm:right-4 z-20 !min-h-0 w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center rounded-xl bg-white/[0.08] hover:bg-white/[0.16] active:scale-95 text-slate-300 hover:text-white transition-all cursor-pointer border border-white/[0.12] touch-manipulation"
            title="Close drawer"
            aria-label="Close drawer"
          >
            <X className="w-4 h-4" />
          </button>

          {/* Identity Row */}
          <div className="px-4 sm:px-6 pt-1.5 sm:pt-5 pb-4 pr-14 sm:pr-16">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-12 h-12 sm:w-13 sm:h-13 rounded-2xl bg-white/[0.1] border border-white/[0.15] flex items-center justify-center font-bold text-lg sm:text-xl text-white shrink-0">
                {displayName ? displayName.charAt(0).toUpperCase() : 'S'}
              </div>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-base sm:text-lg font-bold text-white truncate tracking-tight">
                    {displayName}
                  </h2>
                  <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border shrink-0 ${statusTone}`}>
                    {statusLabel}
                  </span>
                </div>

                <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-[11px] sm:text-xs font-mono text-slate-300">
                  {displayRegNo && <span className="font-semibold text-white whitespace-nowrap">{displayRegNo}</span>}
                  {displayRegNo && displayDept && <span className="opacity-40">•</span>}
                  {displayDept && <span className="whitespace-nowrap text-slate-300">{displayDept}</span>}
                  {cleanDisplayYear && (
                    <>
                      <span className="opacity-40">•</span>
                      <span className="whitespace-nowrap text-slate-300">{cleanDisplayYear} Year</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Clean Action Bar */}
            <div className="grid grid-cols-2 gap-2 mt-3.5">
              <button
                type="button"
                onClick={handleRefreshLive}
                disabled={refreshingLive}
                className="h-9 px-3 rounded-xl bg-brand-600 hover:bg-brand-500 active:scale-[0.98] text-white font-semibold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 touch-manipulation"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingLive ? 'animate-spin' : ''}`} />
                <span className="whitespace-nowrap">{refreshingLive ? 'Syncing...' : 'Refresh Live Data'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowEditOverlay(true)}
                className="h-9 px-3 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] active:scale-[0.98] text-white border border-white/[0.14] font-semibold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer touch-manipulation"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span className="whitespace-nowrap">Edit Details</span>
              </button>
            </div>
          </div>
        </div>

        {/* Segmented Tab Switcher */}
        <div className="px-4 sm:px-6 py-2.5 bg-slate-50/90 dark:bg-[#0B0F17] border-b border-slate-200/80 dark:border-white/[0.07] shrink-0 select-none">
          <div className="relative flex p-1 bg-slate-200/70 dark:bg-white/[0.05] rounded-xl w-full">
            <div
              className="absolute inset-y-1 bg-white dark:bg-[#1A2130] rounded-lg shadow-2xs transition-all duration-300 ease-[cubic-bezier(0.23,1,0.32,1)]"
              style={{
                width: 'calc(33.333% - 5.33px)',
                left: activeTab === 'overview' ? '4px' : activeTab === 'notes' ? 'calc(33.333% + 1.33px)' : 'calc(66.666% - 1.33px)'
              }}
            />

            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className={`relative z-10 flex-1 py-2 flex items-center justify-center gap-1.5 transition-colors cursor-pointer rounded-lg text-xs ${
                activeTab === 'overview'
                  ? 'text-slate-900 dark:text-white font-semibold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-medium'
              }`}
            >
              <Activity className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Coding</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('notes')}
              className={`relative z-10 flex-1 py-2 flex items-center justify-center gap-1.5 transition-colors cursor-pointer rounded-lg text-xs ${
                activeTab === 'notes'
                  ? 'text-slate-900 dark:text-white font-semibold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-medium'
              }`}
            >
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span>Notes</span>
              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold leading-none bg-slate-200/80 dark:bg-white/[0.08] text-slate-600 dark:text-slate-300">
                {notes.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('followups')}
              className={`relative z-10 flex-1 py-2 flex items-center justify-center gap-1.5 transition-colors cursor-pointer rounded-lg text-xs ${
                activeTab === 'followups'
                  ? 'text-slate-900 dark:text-white font-semibold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-medium'
              }`}
            >
              <CheckSquare className="w-3.5 h-3.5 shrink-0" />
              <span>Follow-Ups</span>
              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold leading-none bg-slate-200/80 dark:bg-white/[0.08] text-slate-600 dark:text-slate-300">
                {followUps.length}
              </span>
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="p-4 sm:p-6 overflow-y-auto overflow-x-hidden flex-1 space-y-5 overscroll-contain">

          {/* TAB 1: CODING OVERVIEW */}
          {activeTab === 'overview' && (
            <div className="space-y-4">

              {/* LeetCode Handle Card */}
              {leetcodeHandle && (
                <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-50/80 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.08]">
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">LeetCode Handle</p>
                    <p className="text-sm font-mono font-bold text-slate-900 dark:text-white truncate mt-0.5">
                      @{leetcodeHandle}
                    </p>
                  </div>
                  <a
                    href={`https://leetcode.com/u/${leetcodeHandle}/`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors shrink-0 whitespace-nowrap"
                  >
                    <span>Open Profile</span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  </a>
                </div>
              )}

              {/* Problem Breakdown Grid */}
              <div className="grid grid-cols-2 gap-3">
                {[
                  { label: 'Total Solved', value: totalSolved, dot: 'bg-brand-500', sub: 'All difficulties' },
                  { label: 'Easy', value: easySolved, dot: 'bg-emerald-500', sub: totalSolved > 0 ? `${Math.round((easySolved / totalSolved) * 100)}% of total` : 'Solved' },
                  { label: 'Medium', value: mediumSolved, dot: 'bg-amber-500', sub: totalSolved > 0 ? `${Math.round((mediumSolved / totalSolved) * 100)}% of total` : 'Solved' },
                  { label: 'Hard', value: hardSolved, dot: 'bg-rose-500', sub: totalSolved > 0 ? `${Math.round((hardSolved / totalSolved) * 100)}% of total` : 'Solved' },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="p-3.5 rounded-xl bg-slate-50/80 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.08] space-y-1.5"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className={`w-2 h-2 rounded-full ${stat.dot}`} />
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        {stat.label}
                      </span>
                    </div>
                    <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white leading-none">
                      {stat.value}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      {stat.sub}
                    </p>
                  </div>
                ))}
              </div>

              {/* Contest Rating & Active Streak */}
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-slate-50/80 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.08] space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <span>Contest Rating</span>
                    <Award className="w-3.5 h-3.5 text-amber-500" />
                  </div>
                  <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white leading-none">
                    {rating ? Math.round(rating) : 'Unrated'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Weekly contests</p>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50/80 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.08] space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    <span>Active Streak</span>
                    <Flame className="w-3.5 h-3.5 text-emerald-500" />
                  </div>
                  <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white leading-none">
                    {streak} Days
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Max / current</p>
                </div>
              </div>

            </div>
          )}

          {/* TAB 2: PRIVATE NOTES */}
          {activeTab === 'notes' && (
            <div className="space-y-5">

              {/* Add Note Form */}
              <form onSubmit={handleAddNote} className="p-4 rounded-xl bg-slate-50/80 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.08] space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Add Private Mentoring Note
                </h4>
                <textarea
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  placeholder="Record private observation or action recommendation..."
                  rows={3}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#090C12] text-slate-900 dark:text-white placeholder:text-slate-400 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
                  required
                />
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold mr-1">Priority:</span>
                    {[
                      { id: 'NORMAL', label: 'Normal', active: 'bg-brand-500/15 text-brand-700 dark:text-brand-300 border-brand-500/40' },
                      { id: 'WARNING', label: 'Warning', active: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40' },
                      { id: 'CRITICAL', label: 'Critical', active: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40' }
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setEscalation(opt.id)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all border cursor-pointer ${
                          escalation === opt.id
                            ? opt.active
                            : 'bg-white dark:bg-white/[0.03] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-white/[0.1]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="submit"
                    disabled={submittingNote || !newNote.trim()}
                    className="px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Save Note</span>
                  </button>
                </div>
              </form>

              {/* Notes List */}
              <div className="space-y-2.5">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Past Notes</h4>
                {loadingNotes ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 animate-pulse">Loading notes...</p>
                ) : notes.length === 0 ? (
                  <div className="p-5 rounded-xl bg-slate-50/80 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/[0.07] text-center">
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">No private notes recorded yet.</p>
                  </div>
                ) : (
                  notes.map((n: any) => (
                    <div key={n.id} className="p-3.5 rounded-xl bg-slate-50/80 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.08] space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-brand-600 dark:text-brand-400">{n.faculty_name}</span>
                        <span className="text-slate-500 dark:text-slate-400 font-mono text-[11px]">
                          {n.created_at ? new Date(n.created_at).toLocaleDateString() : ''}
                        </span>
                      </div>
                      <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">{n.note}</p>
                    </div>
                  ))
                )}
              </div>

            </div>
          )}

          {/* TAB 3: FOLLOW-UPS */}
          {activeTab === 'followups' && (
            <div className="space-y-5">

              {/* Schedule Follow-Up Form */}
              <form onSubmit={handleAddFollowUp} className="p-4 rounded-xl bg-slate-50/80 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.08] space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Schedule Follow-Up Task
                </h4>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Task Title</label>
                  <input
                    type="text"
                    value={followUpTitle}
                    onChange={(e) => setFollowUpTitle(e.target.value)}
                    placeholder="e.g. Check Weekly 10 Problems"
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#090C12] text-slate-900 dark:text-white placeholder:text-slate-400 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
                    required
                  />
                </div>

                {/* Due Date Selector */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300">
                    <span>Due Date</span>
                    <span className="font-mono text-brand-600 dark:text-brand-400">{dueDate}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { label: '+3d', days: 3 },
                      { label: '+7d', days: 7 },
                      { label: '+14d', days: 14 },
                      { label: '+30d', days: 30 }
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          const d = new Date();
                          d.setDate(d.getDate() + preset.days);
                          setDueDate(d.toISOString().split('T')[0]);
                        }}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.1] hover:border-brand-500 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                    <input
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      className="flex-1 min-w-[130px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#090C12] text-slate-900 dark:text-white text-xs font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Notes (Optional)</label>
                  <textarea
                    value={followUpNotes}
                    onChange={(e) => setFollowUpNotes(e.target.value)}
                    placeholder="Optional instruction details..."
                    rows={2}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#090C12] text-slate-900 dark:text-white placeholder:text-slate-400 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submittingFollowUp || !followUpTitle.trim()}
                  className="px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  <span>Schedule Task</span>
                </button>
              </form>

              {/* Follow-Ups List */}
              <div className="space-y-2.5">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Scheduled Follow-Ups</h4>
                {loadingFollowUps ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 animate-pulse">Loading tasks...</p>
                ) : followUps.length === 0 ? (
                  <div className="p-5 rounded-xl bg-slate-50/80 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/[0.07] text-center">
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">No scheduled follow-up tasks.</p>
                  </div>
                ) : (
                  followUps.map((f: any) => (
                    <div key={f.id} className="p-3.5 rounded-xl bg-slate-50/80 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.08] flex items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                            f.status === 'COMPLETED'
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                              : 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30'
                          }`}>
                            {f.status}
                          </span>
                          <span className="text-xs font-semibold text-slate-900 dark:text-white">{f.title}</span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">Due: {f.due_date}</p>
                        {f.notes && <p className="text-xs text-slate-700 dark:text-slate-300 mt-1">{f.notes}</p>}
                      </div>

                      <button
                        type="button"
                        onClick={() => handleToggleFollowUpStatus(f.id, f.status)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors shrink-0 cursor-pointer ${
                          f.status === 'COMPLETED'
                            ? 'bg-slate-200 dark:bg-white/[0.08] text-slate-700 dark:text-slate-200'
                            : 'bg-emerald-600 text-white hover:bg-emerald-500'
                        }`}
                      >
                        {f.status === 'COMPLETED' ? 'Reopen' : 'Complete'}
                      </button>
                    </div>
                  ))
                )}
              </div>

            </div>
          )}

          <div className="h-4" />
        </div>
      </div>

      <StudentEditOverlay
        isOpen={showEditOverlay}
        student={currentStudent || student}
        onClose={() => setShowEditOverlay(false)}
        onSaveSuccess={() => {
          fetchStudentDetails();
          if (onRefresh) onRefresh();
          setShowEditOverlay(false);
        }}
      />
    </div>,
    document.body
  );
};
