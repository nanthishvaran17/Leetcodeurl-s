import React, { useState } from 'react';
import api from '../../services/api';
import { 
  FileText, Download, Loader2, CheckCircle2, AlertCircle, User, Grid,
  ShieldCheck, Award, Lock, Check, Fingerprint, X
} from 'lucide-react';
import { downloadManager } from '../../services/download/downloadManager';
import { formatDepartmentCode, deriveDepartmentFromRegNo } from '../../utils/filterUtils';

interface ReportsAnalyticsProps {
  studentId?: number;
  deptId?: number | null;
  yearLevel?: string | null;
  studentName?: string;
  regNo?: string;
  deptName?: string;
}

export const ReportsAnalyticsView: React.FC<ReportsAnalyticsProps> = ({ 
  studentId,
  studentName,
  regNo,
  deptName
}) => {
  const [loading, setLoading] = useState(false);
  const [reportType, setReportType] = useState('student');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (!studentId) {
    return (
      <div className="p-8 text-center text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-navy-900/60 rounded-2xl border border-slate-200 dark:border-navy-700">
        <AlertCircle className="w-8 h-8 mx-auto mb-3 text-slate-600 dark:text-slate-300" />
        <h3 className="text-lg font-bold text-slate-700 dark:text-slate-200">No Student Selected</h3>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Please select a student from the dashboard to generate their personalized reports.</p>
      </div>
    );
  }

  const handleGenerateReport = async () => {
    setLoading(true);
    setError(null);
    setSuccess(null);

    try {
      let baseUrl = `/student-reports/generate-direct`;
      let payload = {
        student_id: studentId,
        report_type: reportType,
        format: 'pdf'
      };

      const safeName = studentName ? studentName.replace(/[^a-zA-Z0-9]/g, '_') : 'Student';
      const safeReg = regNo || 'Report';
      let prefix = 'Student_Report';
      if (reportType === 'summary') prefix = 'Student_Summary';
      if (reportType === 'matrix') prefix = 'Student_Contest_Matrix';
      
      const filename = `Nandha_${prefix}_${safeName}_${safeReg}.pdf`;

      const dlRes = await downloadManager.download({
        endpoint: baseUrl,
        method: 'POST',
        data: payload,
        filename,
      });

      if (dlRes.success) {
        setSuccess(`PDF Report downloaded successfully!`);
      } else {
        setError(dlRes.error || 'Failed to download PDF report file.');
        setSuccess(null);
      }
    } catch (err: any) {
      setError(err.response?.data?.detail || err.message || "Failed to generate report. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const reportTypes = [
    { id: 'student', title: 'Student Report', shortTitle: 'STUDENT', subtitle: 'Detailed Student Analytics', icon: <User className="w-5 h-5" /> },
    { id: 'summary', title: 'Performance Summary', shortTitle: 'SUMMARY', subtitle: 'Student Performance Summary', icon: <FileText className="w-5 h-5" /> },
    { id: 'matrix', title: 'Contest Matrix', shortTitle: 'MATRIX', subtitle: 'Student Contest Matrix', icon: <Grid className="w-5 h-5" /> },
  ];

  return (
    <div className="space-y-3.5 sm:space-y-5 animate-fade-in max-w-4xl mx-auto">
      
      {/* Sleek 2026 Bento Status Strip (Compact single-row, avoids repeating the modal header) */}
      <div className="relative overflow-hidden bg-gradient-to-r from-slate-900 via-[#0d1527] to-indigo-950 rounded-2xl border border-white/10 px-4 py-3 sm:px-5 sm:py-3.5 text-white shadow-md shadow-indigo-950/20 flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shrink-0 shadow-sm shadow-indigo-500/30 border border-white/20">
            <ShieldCheck className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] sm:text-xs font-black uppercase tracking-wider text-white truncate">
              Institutional Report Engine
            </p>
            <p className="text-[10.5px] font-semibold text-indigo-200 truncate">
              {studentName || 'Student'} • {regNo || studentId}
            </p>
          </div>
        </div>
        <span className="px-2.5 py-1 rounded-full text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 flex items-center gap-1.5 shrink-0 whitespace-nowrap">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
          VERIFIED
        </span>
      </div>

      {/* Main Bento Form Panel */}
      <div className="bg-white dark:bg-[#0d1425] p-3.5 sm:p-6 rounded-[22px] sm:rounded-3xl border border-slate-200/90 dark:border-white/[0.08] shadow-[0_10px_30px_-12px_rgba(79,70,229,0.12),0_2px_6px_-2px_rgba(15,23,42,0.04)] dark:shadow-[0_16px_38px_-12px_rgba(0,0,0,0.62)] space-y-4 sm:space-y-6">
        
        {/* Step 1: Report Type Selector */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-5 h-5 sm:w-6 sm:h-6 rounded-lg bg-gradient-to-br from-brand-500 to-indigo-600 text-white font-black text-[11px] sm:text-xs flex items-center justify-center shadow-sm shadow-brand-500/25 shrink-0">
                1
              </span>
              <label className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white truncate">
                Select Report Type
              </label>
            </div>
            <span className="text-[10px] font-mono font-extrabold text-indigo-700 dark:text-indigo-200 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/90 dark:border-indigo-700/60 px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap">
              3 Formats
            </span>
          </div>

          {/* Mobile: Sleek App-Style Bento Option Rows | Desktop: 3-Column Bento Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 sm:gap-3.5">
            {reportTypes.map((rt) => {
              const isSelected = reportType === rt.id;
              return (
                <button
                  key={rt.id}
                  type="button"
                  onClick={() => setReportType(rt.id)}
                  className={`group relative p-3 sm:p-4 rounded-2xl text-left transition-all duration-200 cursor-pointer border touch-manipulation active:scale-[0.985] flex md:flex-col items-center md:items-start justify-between gap-3 md:gap-2.5 ${
                    isSelected 
                      ? 'bg-indigo-50/70 dark:bg-indigo-500/15 border-indigo-600 dark:border-indigo-400 ring-1 ring-indigo-600/20 shadow-sm shadow-indigo-500/10' 
                      : 'bg-white dark:bg-white/[0.03] border-slate-200 dark:border-white/10 hover:border-indigo-300 dark:hover:border-white/25'
                  }`}
                >
                  <div className="flex md:flex-col items-center md:items-start gap-3 md:gap-2.5 min-w-0 flex-1">
                    <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-xl flex items-center justify-center shrink-0 transition-all ${
                      isSelected 
                        ? 'bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-500/25' 
                        : 'bg-indigo-50 dark:bg-white/10 text-indigo-700 dark:text-slate-200 border border-indigo-100 dark:border-white/10'
                    }`}>
                      {rt.icon}
                    </div>

                    <div className="min-w-0 flex-1">
                      <h5 className={`font-extrabold text-[13px] sm:text-sm tracking-tight leading-tight ${
                        isSelected ? 'text-indigo-800 dark:text-indigo-200' : 'text-slate-900 dark:text-white'
                      }`}>
                        {rt.shortTitle}
                      </h5>
                      <p className="text-[11.5px] sm:text-xs text-slate-700 dark:text-slate-300 font-semibold leading-snug mt-0.5">
                        {rt.subtitle}
                      </p>
                    </div>
                  </div>

                  {/* Selection Indicator */}
                  <div className={`md:absolute md:top-3.5 md:right-3.5 w-6 h-6 rounded-full flex items-center justify-center shrink-0 transition-all ${
                    isSelected
                      ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-500/30'
                      : 'border-2 border-slate-300 dark:border-white/20 bg-white dark:bg-transparent'
                  }`}>
                    {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Step 2: Output Format (Compact Bento Row) */}
        <div>
          <div className="flex items-center gap-2 mb-2.5">
            <span className="w-5 h-5 sm:w-6 sm:h-6 rounded-lg bg-gradient-to-br from-brand-500 to-indigo-600 text-white font-black text-[11px] sm:text-xs flex items-center justify-center shadow-sm shadow-brand-500/25 shrink-0">
              2
            </span>
            <label className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
              Output Format
            </label>
          </div>

          <div className="p-3 sm:p-4 rounded-2xl bg-slate-50/80 dark:bg-white/[0.03] border border-indigo-500/40 dark:border-indigo-400/40 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/25 flex items-center justify-center shrink-0">
                <FileText className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h5 className="font-extrabold text-[13px] sm:text-sm text-slate-900 dark:text-white tracking-tight leading-tight">
                  Institutional Vector PDF
                </h5>
                <p className="text-[11px] sm:text-xs text-slate-700 dark:text-slate-300 font-semibold mt-0.5 leading-snug">
                  Accredited report with verification stamp &amp; official crest
                </p>
              </div>
            </div>

            <span className="px-2 py-0.5 rounded-lg bg-indigo-600 text-white text-[10px] font-black uppercase tracking-wider shrink-0">
              PDF
            </span>
          </div>
        </div>

        {/* Feedback Alerts — Crisp High-Contrast Theme-Adaptive Banner */}
        {(error || success) && (
          <div className="pt-1 animate-fade-in">
            {error && (
              <div className="p-4 sm:p-4.5 bg-rose-50/95 dark:bg-rose-950/40 border-2 border-rose-500/30 dark:border-rose-500/40 rounded-2xl sm:rounded-3xl flex items-center justify-between gap-3.5 shadow-lg shadow-rose-500/10 dark:shadow-rose-950/40 backdrop-blur-xl animate-in fade-in slide-in-from-top-1 duration-200">
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-rose-600 to-red-500 text-white flex items-center justify-center shrink-0 shadow-md shadow-rose-500/30 border border-white/20">
                    <AlertCircle className="w-5 h-5 text-white stroke-[2.5]" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm sm:text-[15px] font-black text-slate-900 dark:text-white tracking-tight">
                      Generation Alert
                    </p>
                    <p className="text-xs text-rose-700 dark:text-rose-300 font-medium mt-0.5 leading-relaxed">
                      {error}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setError(null)}
                  className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-300 rounded-xl transition-colors cursor-pointer shrink-0"
                  title="Dismiss"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {success && (
              <div className="p-4 sm:p-4.5 bg-emerald-50/95 dark:bg-emerald-950/40 border-2 border-emerald-500/40 dark:border-emerald-500/40 rounded-2xl sm:rounded-3xl flex items-center justify-between gap-3.5 shadow-lg shadow-emerald-500/10 dark:shadow-emerald-950/40 backdrop-blur-xl animate-in fade-in slide-in-from-top-1 duration-200">
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-500 text-white flex items-center justify-center shrink-0 shadow-md shadow-emerald-500/30 border border-white/20">
                    <CheckCircle2 className="w-5 h-5 text-white stroke-[2.5]" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm sm:text-[15px] font-black text-slate-900 dark:text-white tracking-tight">
                      PDF Report Downloaded Successfully!
                    </p>
                    <p className="text-xs text-emerald-800 dark:text-emerald-300 font-semibold mt-0.5 leading-relaxed">
                      Accredited Vector PDF compiled with embedded verification stamp &amp; watermark.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/15 dark:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 font-black text-xs tracking-wider uppercase shadow-xs">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                    DONE
                  </span>
                  <button
                    type="button"
                    onClick={() => setSuccess(null)}
                    className="p-1.5 text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-300 rounded-xl transition-colors cursor-pointer"
                    title="Dismiss"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Step 3: Generate & Download CTA */}
        <div className="pt-0.5">
          <button
            type="button"
            onClick={handleGenerateReport}
            disabled={loading}
            className="w-full min-h-[54px] sm:min-h-[60px] py-3 sm:py-3.5 px-5 bg-gradient-to-r from-brand-600 via-indigo-600 to-violet-600 hover:from-brand-500 hover:via-indigo-500 hover:to-violet-500 active:scale-[0.985] text-white rounded-2xl font-black text-xs sm:text-sm tracking-wider uppercase shadow-xl shadow-indigo-600/30 border border-white/15 transition-all duration-200 cursor-pointer disabled:opacity-75 disabled:cursor-not-allowed group relative overflow-hidden touch-manipulation"
          >
            <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/20 to-transparent -translate-x-full group-hover:translate-x-full transition-transform duration-1000 ease-in-out pointer-events-none" />
            
            <div className="relative z-10 flex items-center justify-center gap-3 w-full">
              {loading ? (
                <>
                  <Loader2 className="w-5 h-5 shrink-0 animate-spin text-white" />
                  <span className="font-sans font-black tracking-wide">COMPILING VECTOR PDF...</span>
                </>
              ) : (
                <>
                  <div className="p-1.5 rounded-xl bg-white/20 border border-white/20">
                    <Download className="w-4 h-4 sm:w-5 sm:h-5 shrink-0 text-white group-hover:translate-y-0.5 transition-transform" />
                  </div>
                  <div className="flex flex-col items-start sm:items-center text-left sm:text-center">
                    <span className="font-sans font-black tracking-wider leading-none">GENERATE &amp; DOWNLOAD REPORT</span>
                    <span className="text-[10px] text-indigo-100 font-mono font-bold tracking-wider uppercase mt-1">Official Accredited PDF • Instant Export</span>
                  </div>
                </>
              )}
            </div>
          </button>
        </div>
      </div>
    </div>
  );
};
