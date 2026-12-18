import React, { useState, useEffect, useCallback } from "react";
import {
  FileText, Download, CheckCircle2, ShieldCheck,
  Users, Layers, Award, RefreshCw, AlertCircle
} from "lucide-react";
import { downloadManager } from "../services/download/downloadManager";
import api from "../services/api";

interface AccreditationData {
  institution: string;
  report_type: string;
  generated_at: string;
  academic_year: string;
  naac_criteria_2_3: {
    metric_title: string;
    total_enrolled: number;
    actively_participating: number;
    participation_percentage: number;
    target_benchmark_met: boolean;
  };
  naac_criteria_5_1: {
    metric_title: string;
    advanced_tier_coders: number;
    advanced_percentage: number;
    placement_readiness_index: string;
  };
  nba_mentoring_audit: {
    faculty_mentors: number;
    mentee_ratio: string;
    assigned_students: number;
    coverage_pct: number;
  };
  department_benchmarks: Array<{
    dept_code: string;
    dept_name: string;
    total_students: number;
    total_problems_solved: number;
    avg_per_student: number;
    naac_compliance_score: number;
  }>;
}

export const AccreditationStudioPage: React.FC = () => {
  const [data, setData] = useState<AccreditationData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const fetchMetrics = useCallback(async () => {
    setLoading(true);
    setFetchError(null);
    try {
      const resp = await api.get("/accreditation/metrics");
      setData(resp.data);
    } catch (err: any) {
      setFetchError(err?.response?.data?.detail || "Unable to load accreditation metrics. Please try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMetrics();
    const handlePull = () => fetchMetrics();
    window.addEventListener('pull_to_refresh', handlePull);
    return () => window.removeEventListener('pull_to_refresh', handlePull);
  }, [fetchMetrics]);

  const [downloadingFormat, setDownloadingFormat] = useState<string | null>(null);

  const handleDownload = async (format: "EXCEL" | "PDF") => {
    if (downloadingFormat) return;
    setDownloadingFormat(format);
    setDownloadError(null);
    const isPdf = format === "PDF";
    try {
      const result = await downloadManager.download({
        endpoint: isPdf ? '/reports/export-pdf' : '/reports/export-official-college-summary',
        filename: isPdf ? 'Executive_PDF_Summary.pdf' : 'Nandha_College_Official_Weekly_Report.xlsx',
        mimeType: isPdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      if (result && result.success === false) {
        setDownloadError(result.error || "Unable to export report. Please try again.");
      }
    } catch (err: any) {
      setDownloadError(err?.message || "Accreditation export failed.");
    } finally {
      setDownloadingFormat(null);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-4 sm:p-6 md:p-8 pb-32 md:pb-10 font-sans">
      <div className="w-full max-w-full mx-auto space-y-6">
        {/* Top Back Navigation Strip */}
        <div className="flex items-center justify-between">
          <a
            href="#/"
            className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer group"
          >
            <span className="p-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 group-hover:border-slate-300 dark:group-hover:border-slate-700">&larr;</span>
            <span>Return to Dashboard</span>
          </a>
        </div>

        {/* Header Banner */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/25 text-xs font-semibold uppercase tracking-wider mb-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /> NAAC &amp; NBA Documentation
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              NAAC &amp; NBA Accreditation Report Studio
            </h1>
            <p className="text-slate-600 dark:text-slate-400 text-xs sm:text-sm mt-1">
              Department metrics and mentoring records prepared for NAAC Criteria 2, Criteria 5, and NBA reviews.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={fetchMetrics}
              disabled={loading}
              aria-label="Refresh Audit Data"
              title="Refresh Audit Data"
              className="h-10 w-10 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors flex items-center justify-center cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            </button>

            <button
              type="button"
              onClick={() => handleDownload("PDF")}
              disabled={Boolean(downloadingFormat)}
              className="h-10 px-4 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs sm:text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
            >
              <FileText className="w-4 h-4" />
              <span>{downloadingFormat === "PDF" ? "Exporting PDF..." : "Export PDF"}</span>
            </button>

            <button
              type="button"
              onClick={() => handleDownload("EXCEL")}
              disabled={Boolean(downloadingFormat)}
              className="h-10 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              <span>{downloadingFormat === "EXCEL" ? "Exporting XLSX..." : "Download Audit XLSX"}</span>
            </button>
          </div>
        </div>

        {(fetchError || downloadError) && (
          <div role="alert" className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/30 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-rose-700 dark:text-rose-300 font-semibold">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{fetchError || downloadError}</span>
            </div>
            {fetchError && (
              <button
                type="button"
                onClick={fetchMetrics}
                className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer shrink-0"
              >
                Retry
              </button>
            )}
          </div>
        )}

        {loading && !data ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[1, 2, 3].map((i) => (
              <div key={i} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 h-48 animate-pulse" />
            ))}
          </div>
        ) : (
          <>
            {/* 3 Executive Compliance Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {/* Card 1: NAAC Criteria 2.3 */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xs">
                <div className="w-10 h-10 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mb-4 border border-emerald-200 dark:border-emerald-500/20">
                  <Layers className="w-5 h-5" />
                </div>
                <span className="text-xs font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30">
                  NAAC Criteria 2.3.1
                </span>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-2">Problem-Solving &amp; Coding Lab Index</h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">Experiential learning engagement benchmark</p>

                <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800 flex items-end justify-between">
                  <div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">Participation Rate</span>
                    <div className="text-3xl font-bold text-emerald-600 dark:text-emerald-400 font-mono">
                      {data?.naac_criteria_2_3?.participation_percentage ?? 0}%
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1 bg-emerald-50 dark:bg-emerald-500/15 px-2.5 py-1 rounded-full border border-emerald-200 dark:border-emerald-500/25">
                    <CheckCircle2 className="w-3.5 h-3.5" /> {(data?.naac_criteria_2_3?.participation_percentage ?? 0) >= 70 ? 'Benchmark Met' : 'Active Tracking'}
                  </span>
                </div>
              </div>

              {/* Card 2: NAAC Criteria 5.1 & 5.2 */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xs">
                <div className="w-10 h-10 rounded-lg bg-brand-50 dark:bg-brand-600/20 text-brand-600 dark:text-brand-400 flex items-center justify-center mb-4 border border-brand-200 dark:border-brand-500/25">
                  <Award className="w-5 h-5" />
                </div>
                <span className="text-xs font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-md bg-brand-50 dark:bg-brand-600/20 text-brand-700 dark:text-brand-300 border border-brand-200 dark:border-brand-500/30">
                  NAAC Criteria 5.1.3
                </span>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-2">Student Problem-Solving Activity</h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">Advanced 100+ problem milestone progression</p>

                <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800 flex items-end justify-between">
                  <div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">Placement Ready Coders</span>
                    <div className="text-3xl font-bold text-brand-600 dark:text-brand-400 font-mono">
                      {data?.naac_criteria_5_1?.advanced_tier_coders ?? 0}
                    </div>
                  </div>
                  <span className="text-xs font-mono font-semibold text-brand-700 dark:text-brand-300 bg-brand-50 dark:bg-brand-600/15 px-2.5 py-1 rounded-full border border-brand-200 dark:border-brand-500/25">
                    {data?.naac_criteria_5_1?.advanced_percentage != null ? `${data.naac_criteria_5_1.advanced_percentage}% of Roster` : 'Placement Ready'}
                  </span>
                </div>
              </div>

              {/* Card 3: NBA Criterion 4 & 5 */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xs">
                <div className="w-10 h-10 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center mb-4 border border-amber-200 dark:border-amber-500/25">
                  <Users className="w-5 h-5" />
                </div>
                <span className="text-xs font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30">
                  NBA Criterion 4 &amp; 5
                </span>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-2">Faculty Mentoring Coverage (1:20 Ratio)</h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">Continuous outcome monitoring and mentee ratio</p>

                <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800 flex items-end justify-between">
                  <div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">Institutional Ratio</span>
                    <div className="text-3xl font-bold text-amber-600 dark:text-amber-400 font-mono">
                      {data?.nba_mentoring_audit?.mentee_ratio || "—"}
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/15 px-2.5 py-1 rounded-full border border-amber-200 dark:border-amber-500/25">
                    {data?.nba_mentoring_audit?.coverage_pct != null ? `${data.nba_mentoring_audit.coverage_pct}% Covered` : 'Active Mentoring'}
                  </span>
                </div>
              </div>
            </div>

            {/* Department Compliance Matrix Table */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xs">
              <div className="flex items-center justify-between mb-5">
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">Department Quality Compliance Benchmarks</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">Department-wise problem counts and NAAC readiness metrics</p>
                </div>
                <span className="text-xs text-slate-600 dark:text-slate-300 font-mono">
                  {data?.academic_year || 'Institutional Audit'}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs uppercase bg-slate-100 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-y border-slate-200 dark:border-slate-800">
                    <tr>
                      <th scope="col" className="py-3 px-4">Dept Code</th>
                      <th scope="col" className="py-3 px-4">Department Name</th>
                      <th scope="col" className="py-3 px-4 text-center">Enrolled</th>
                      <th scope="col" className="py-3 px-4 text-center">Problems Solved</th>
                      <th scope="col" className="py-3 px-4 text-center">Avg / Student</th>
                      <th scope="col" className="py-3 px-4 text-right">NAAC Compliance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono text-xs">
                    {(!data?.department_benchmarks || data.department_benchmarks.length === 0) ? (
                      <tr>
                        <td colSpan={6} className="py-6 px-4 text-center text-slate-500 dark:text-slate-400 font-sans">
                          No department accreditation data available yet.
                        </td>
                      </tr>
                    ) : data.department_benchmarks.map((dept) => (
                      <tr key={dept.dept_code} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                        <td className="py-3 px-4 font-bold text-slate-900 dark:text-white">{dept.dept_code}</td>
                        <td className="py-3 px-4 font-sans text-slate-700 dark:text-slate-300">{dept.dept_name}</td>
                        <td className="py-3 px-4 text-center text-slate-700 dark:text-slate-300">{dept.total_students}</td>
                        <td className="py-3 px-4 text-center text-emerald-600 dark:text-emerald-400 font-bold">{dept.total_problems_solved.toLocaleString()}</td>
                        <td className="py-3 px-4 text-center text-brand-600 dark:text-brand-400 font-bold">{dept.avg_per_student}</td>
                        <td className="py-3 px-4 text-right">
                          <span className="px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/25 font-semibold">
                            {dept.naac_compliance_score}%
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
