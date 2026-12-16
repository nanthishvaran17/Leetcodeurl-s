import React, { useState, useEffect } from 'react';
import {
  Sun,
  Moon,
  X,
  Search,
  ShieldCheck,
  ShieldAlert,
  XCircle,
  Award,
  Calendar,
  Building2,
  FileCheck2,
  Download,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
  ArrowLeft,
  Mail,
  Phone,
  MapPin,
  Heart,
  Printer,
  Copy,
  Check,
  Trophy,
  Flame,
  Zap,
  Code
} from 'lucide-react';
import api from '../services/api';
import { useTheme } from '../context/ThemeContext';
import { fetchCertificateFromFirestoreWeb } from '../services/firebaseSync';
import { downloadManager } from '../services/download/downloadManager';

interface CertificateVerificationData {
  status: 'VERIFIED' | 'REVOKED' | 'NOT_VERIFIED';
  is_valid: boolean;
  document_type?: 'CERTIFICATE_OF_EXCELLENCE' | 'FORENSIC_VERIFICATION_REPORT' | 'INSTITUTIONAL_ID_CARD' | string;
  verification_id: string;
  verified?: boolean;
  certificate_id?: string;
  achievement_level?: string;
  student_name?: string;
  full_name?: string;
  register_no?: string;
  department?: string;
  department_name?: string;
  program?: string;
  recognition?: string;
  issue_date?: string;
  certificate_type?: string;
  verification_url?: string;
  institution?: string;
  accreditation?: string;
  revocation_reason?: string;
  message?: string;
  // Forensic specific fields
  contest_name?: string;
  contest_date?: string;
  contest_status?: string;
  participation_status?: string;
  problems_solved?: string;
  contest_score?: string;
  contest_rank?: string;
  contest_rating?: string | number;
  q1_score?: number;
  q2_score?: number;
  q3_score?: number;
  q4_score?: number;
  integrity_status?: string;
  sha_hash?: string;
  source_engine?: string;
  // Institutional ID Card specific fields
  role?: string;
  designation?: string;
  institutional_id?: string;
  email?: string;
  phone?: string;
  dob?: string;
  blood_group?: string;
  cabin?: string;
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  authorized_signatory?: string;
  // Student Digital Pass specific fields
  reg_no?: string;
  total_solved?: number;
  college_rank?: number | string;
  streak_count?: number;
  active_streak?: number;
  easy_solved?: number;
  medium_solved?: number;
  hard_solved?: number;
  skill_level?: string;
  leetcode_username?: string;
  leetcode_url?: string;
  year_level?: string;
}

export const CertificateVerificationPage: React.FC<{ verificationId?: string }> = ({ verificationId: propId }) => {
  const { theme, toggleTheme } = useTheme();
  const getPathId = () => {
    if (typeof window === 'undefined') return '';
    const full = (window.location.pathname.length > 1 ? window.location.pathname : '') || 
                 (window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.pathname);
    const prefixes = ['/verify/', '/verify-certificate/', '/certificate/verify/', '/certificates/verify/', '/verify-contest/'];
    const p = prefixes.find(prefix => full.startsWith(prefix));
    if (p) {
      return decodeURIComponent(full.replace(p, '')).split('/')[0].split('?')[0].trim();
    }
    return '';
  };

  const getSearchParams = () => {
    if (typeof window === 'undefined') return new URLSearchParams();
    const hash = window.location.hash;
    const qIndex = hash.indexOf('?');
    if (qIndex !== -1) {
      return new URLSearchParams(hash.slice(qIndex));
    }
    return new URLSearchParams(window.location.search);
  };

  const initialId = (propId || getPathId()).trim();
  const [verificationId, setVerificationId] = useState<string>(initialId);
  const [searchInput, setSearchInput] = useState<string>(initialId);
  const [data, setData] = useState<CertificateVerificationData | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(initialId));
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<boolean>(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setError(null);
    setDownloadError(null);
    if (!verificationId) {
      setLoading(false);
      setData(null);
      return;
    }
    fetchVerification(verificationId);
  }, [verificationId]);

  const handleSearchSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = searchInput.trim();
    if (!clean) return;
    if (clean === verificationId) {
      fetchVerification(clean);
    } else {
      setVerificationId(clean);
    }
    if (typeof window !== 'undefined') {
      window.location.hash = `#/verify/${encodeURIComponent(clean)}`;
    }
  };

  useEffect(() => {
    const handlePull = () => {
      if (verificationId) {
        fetchVerification(verificationId);
      }
    };
    window.addEventListener('pull_to_refresh', handlePull);
    return () => window.removeEventListener('pull_to_refresh', handlePull);
  }, [verificationId]);

  const fetchVerification = async (targetId?: string) => {
    const activeId = (targetId || verificationId).trim();
    if (!activeId) {
      setLoading(false);
      setData(null);
      return;
    }
    setLoading(true);
    setError(null);
    const searchParams = getSearchParams();
    let backendNetworkOrServerFailed = false;

    try {
      const allParams = searchParams.toString();
      const queryStr = allParams ? `?${allParams}` : '';
      const res = await api.get(`/certificates/verify/${encodeURIComponent(activeId)}${queryStr}`);
      if (res.data && res.data.verified !== false && res.data.status !== 'NOT_FOUND') {
        const returnedId = (res.data.verification_id || res.data.certificate_id || '').trim().toLowerCase();
        const requestedId = activeId.trim().toLowerCase();
        const isIdentityDoc = res.data.document_type === 'INSTITUTIONAL_ID_CARD' || res.data.document_type === 'STUDENT_DIGITAL_PASS';
        if (!isIdentityDoc && returnedId && requestedId && !requestedId.includes(returnedId) && !returnedId.includes(requestedId)) {
          setError('VERIFICATION INTEGRITY ERROR');
          setData({
            status: 'NOT_VERIFIED',
            is_valid: false,
            verification_id: activeId,
            message: 'Verification Integrity Mismatch — Returned record does not match trace ID.'
          });
          setLoading(false);
          return;
        }
        setData(res.data);
        setLoading(false);
        return;
      }
    } catch (err: any) {
      const status = err?.response?.status;
      if (!status || status >= 500) {
        backendNetworkOrServerFailed = true;
      }
    }

    try {
      const firestoreCert = await fetchCertificateFromFirestoreWeb(activeId);
      if (firestoreCert) {
        setData(firestoreCert as CertificateVerificationData);
        setLoading(false);
        return;
      }
    } catch (firestoreErr) {
      if (backendNetworkOrServerFailed) {
        setError('SERVER_ERROR');
        setData(null);
        setLoading(false);
        return;
      }
    }

    if (backendNetworkOrServerFailed) {
      setError('SERVER_ERROR');
      setData(null);
      setLoading(false);
      return;
    }

    setData({
      status: 'NOT_VERIFIED',
      is_valid: false,
      verification_id: activeId,
      message: 'Certificate / Identity Card Not Found in Institutional Registry'
    });
    setError('NOT_FOUND');
    setLoading(false);
  };

  const [copiedHash, setCopiedHash] = useState<boolean>(false);
  const handleCopyHash = (text: string) => {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text);
      setCopiedHash(true);
      setTimeout(() => setCopiedHash(false), 2000);
    }
  };

  const handleExportVCard = () => {
    const personName = data?.full_name || data?.student_name || 'Staff Member';
    const vcard = `BEGIN:VCARD\r\nVERSION:3.0\r\nN:${personName};;;;\r\nFN:${personName}\r\nTITLE:${data?.designation || data?.role || 'Staff'}\r\nORG:Nandha Engineering College (Autonomous);${data?.department || data?.department_name || ''}\r\nTEL;TYPE=WORK,VOICE:${data?.phone || ''}\r\nEMAIL;TYPE=WORK:${data?.email || ''}\r\nNOTE:Institutional ID: ${data?.institutional_id || data?.verification_id} | Status: VERIFIED ACTIVE\r\nURL:https://nandhaengg.org\r\nEND:VCARD`;
    const blob = new Blob([vcard], { type: 'text/vcard;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${personName.replace(/\s+/g, '_')}_Official_Contact.vcf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const searchParams = getSearchParams();

  const isStudentPass = data?.document_type === 'STUDENT_DIGITAL_PASS' ||
    (data?.verification_id && data.verification_id.toUpperCase().includes('PASS')) ||
    (data?.role && data.role.toUpperCase() === 'STUDENT') ||
    Boolean(searchParams.get('type') === 'student_pass');

  const isStaffIdCard = !isStudentPass && (
    data?.document_type === 'INSTITUTIONAL_ID_CARD' ||
    (data?.verification_id && (
      data.verification_id.toUpperCase().startsWith('NEC-STAFF') ||
      data.verification_id.toUpperCase().startsWith('STAFF-') ||
      data.verification_id.toUpperCase().startsWith('FACULTY-') ||
      data.verification_id.toUpperCase().startsWith('ID-')
    )) ||
    Boolean(data?.role && (
      data.role.toLowerCase().includes('admin') ||
      data.role.toLowerCase().includes('faculty') ||
      data.role.toLowerCase().includes('staff') ||
      data.role.toLowerCase().includes('hod')
    ))
  );

  const isForensicDoc = !isStudentPass && !isStaffIdCard && (
    data?.document_type === 'FORENSIC_VERIFICATION_REPORT' ||
    (data?.verification_id && data.verification_id.toUpperCase().includes('FORENSIC')) ||
    (data?.certificate_type && data.certificate_type.toLowerCase().includes('forensic'))
  );

  // Authoritative student values (never fabricate defaults)
  const studentReg = data?.reg_no || data?.register_no || searchParams.get('reg') || '';
  const studentName = data?.student_name || data?.full_name || searchParams.get('name') || '—';
  const studentDept = data?.department || data?.department_name || searchParams.get('dept') || '—';
  const studentYear = data?.year_level || searchParams.get('year') || '—';
  const studentSolved = data?.total_solved ?? (searchParams.get('solved') ? parseInt(searchParams.get('solved')!, 10) : 0);
  const studentRank = data?.college_rank ?? (searchParams.get('rank') ? parseInt(searchParams.get('rank')!, 10) : null);
  const studentStreak = data?.streak_count ?? data?.active_streak ?? (searchParams.get('streak') ? parseInt(searchParams.get('streak')!, 10) : 0);
  const studentRating = data?.contest_rating ?? searchParams.get('rating') ?? null;
  const studentEasy = data?.easy_solved ?? (searchParams.get('easy') ? parseInt(searchParams.get('easy')!, 10) : 0);
  const studentMed = data?.medium_solved ?? (searchParams.get('med') ? parseInt(searchParams.get('med')!, 10) : 0);
  const studentHard = data?.hard_solved ?? (searchParams.get('hard') ? parseInt(searchParams.get('hard')!, 10) : 0);
  const studentSkill = data?.skill_level || (studentSolved > 100 ? 'Advanced' : studentSolved > 30 ? 'Proficient' : 'Foundation');
  const studentUsername = data?.leetcode_username || searchParams.get('user') || '';
  const studentLcUrl = data?.leetcode_url || (studentUsername ? `https://leetcode.com/u/${studentUsername}/` : 'https://leetcode.com/');

  const handleDownloadPdf = async () => {
    if (!verificationId) return;
    setDownloading(true);
    setDownloadError(null);

    const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
    const regParam = searchParams.get('reg') || searchParams.get('reg_no') || data?.register_no || '';
    const contestParam = searchParams.get('contest') || '';
    const nameParam = searchParams.get('name') || data?.student_name || '';

    const queryParams = new URLSearchParams();
    if (regParam) queryParams.set('reg', regParam);
    if (contestParam) queryParams.set('contest', contestParam);
    if (nameParam) queryParams.set('name', nameParam);
    const queryStr = queryParams.toString() ? `?${queryParams.toString()}` : '';

    try {
      const downloadEndpoint = isForensicDoc
        ? `/certificates/${encodeURIComponent(verificationId)}/download-forensic-pdf${queryStr}`
        : `/certificates/${encodeURIComponent(verificationId)}/download-pdf${queryStr}`;

      const cleanStudentName = (data?.student_name || 'Student').replace(/[^A-Za-z0-9_]+/g, '_').toUpperCase();
      const filename = isForensicDoc
        ? `${cleanStudentName}_${data?.register_no || ''}_Forensic_Audit_Report.pdf`
        : `${cleanStudentName}_${data?.register_no || ''}_Certificate.pdf`;

      const dlResult = await downloadManager.download({
        endpoint: downloadEndpoint,
        filename,
        mimeType: 'application/pdf',
      });

      if (!dlResult.success) {
        setDownloadError(dlResult.error || "Unable to download certificate PDF. Please verify your connection or try again.");
      }
    } catch (err: any) {
      console.error("Certificate PDF Download error:", err);
      setDownloadError("Unable to download certificate PDF. Please verify your connection or try again.");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#090C12] text-slate-800 dark:text-slate-100 flex flex-col justify-between selection:bg-emerald-500 selection:text-white font-sans transition-colors duration-200">

      {/* Top Navbar */}
      <header className="relative z-10 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 sm:px-8 py-3.5 flex items-center justify-between max-w-6xl mx-auto w-full transition-colors">
        <div className="flex items-center space-x-3">
          <img
            src="/nandha_emblem.png"
            alt="Nandha Engineering College Logo"
            className="w-10 h-10 object-contain"
            onError={(e) => {
              (e.target as HTMLElement).style.display = 'none';
            }}
          />
          <div>
            <h1 className="text-sm font-bold tracking-tight text-slate-900 dark:text-white uppercase">
              Nandha Engineering College
            </h1>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Institutional Credential Verification Gateway
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-2">
          <button
            type="button"
            onClick={toggleTheme}
            className="h-9 w-9 rounded-lg text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 flex items-center justify-center transition-colors cursor-pointer"
            title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            aria-label="Toggle Theme"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-700" />}
          </button>

          <a
            href="#/"
            className="h-9 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white flex items-center space-x-1.5 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Home</span>
          </a>
        </div>
      </header>

      {/* Main Container */}
      <main className="relative z-10 flex-1 flex items-center justify-center p-4 sm:p-6 my-4 sm:my-8">
        <div className="max-w-2xl w-full">
          
          {/* Top Search Bar (when already inspecting a verified or failed record) */}
          {(verificationId || data) && (
            <form onSubmit={handleSearchSubmit} className="mb-6 flex gap-2 w-full max-w-xl mx-auto">
              <div className="relative flex-1">
                <label htmlFor="verifyTopInput" className="sr-only">Student Reg No, Staff ID, or Certificate Code</label>
                <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
                <input
                  id="verifyTopInput"
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Enter Student Reg No, Staff ID, or Certificate Code..."
                  className="w-full h-10 pl-10 pr-9 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 focus:border-brand-500 rounded-lg text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 outline-none transition-colors font-mono"
                />
                {searchInput && (
                  <button
                    type="button"
                    onClick={() => { setSearchInput(''); setVerificationId(''); setData(null); setError(null); }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-white p-1 cursor-pointer"
                    aria-label="Clear search"
                    title="Clear"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                className="h-10 px-5 bg-brand-600 hover:bg-brand-700 text-white font-semibold text-xs rounded-lg transition-colors shrink-0 flex items-center gap-1.5 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Verify</span>
              </button>
            </form>
          )}

          {/* 1A. EMPTY / DIRECT PORTAL WELCOME STATE */}
          {!loading && !verificationId && !data && (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-10 space-y-6 text-center">
              
              {/* Crest / Shield Icon */}
              <div className="w-16 h-16 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                <ShieldCheck className="w-8 h-8" />
              </div>

              {/* Title & Badge */}
              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 uppercase tracking-wider">
                  <span>Institutional Credential Registry</span>
                </div>
                <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight">
                  Institutional Credential Verification Portal
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 max-w-lg mx-auto leading-relaxed">
                  Enter an official Student Register Number, Faculty Institutional ID, or Certificate Verification Code to verify records against the institutional registry.
                </p>
              </div>

              {/* Search Form */}
              <form onSubmit={handleSearchSubmit} className="w-full max-w-lg mx-auto pt-1">
                <div className="flex flex-col sm:flex-row items-stretch gap-2">
                  <div className="relative flex-1 flex items-center">
                    <label htmlFor="verifyHeroInput" className="sr-only">Student Reg No, Staff ID, or Certificate Code</label>
                    <Search className="w-4 h-4 absolute left-3.5 text-slate-400 dark:text-slate-500 shrink-0 pointer-events-none" />
                    <input
                      id="verifyHeroInput"
                      type="text"
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder="Enter Reg No, Staff ID, or Certificate..."
                      className="w-full h-10 pl-10 pr-8 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-medium text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 outline-none focus:border-brand-500"
                    />
                    {searchInput && (
                      <button
                        type="button"
                        onClick={() => setSearchInput('')}
                        className="absolute right-2.5 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-white rounded-lg transition-colors cursor-pointer"
                        aria-label="Clear input"
                        title="Clear"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <button
                    type="submit"
                    className="h-10 px-5 bg-brand-600 hover:bg-brand-700 text-white font-semibold text-sm rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer shrink-0"
                  >
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>Verify Credential</span>
                  </button>
                </div>
              </form>

              {/* Supported Credential Types */}
              <div className="space-y-2 text-left pt-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                    Supported Verification Formats
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <span className="text-xs font-bold uppercase text-amber-600 dark:text-amber-400 block">
                      Student DSA Pass
                    </span>
                    <p className="text-xs font-semibold text-slate-800 dark:text-white mt-1">
                      Enter Register Number
                    </p>
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400 block mt-0.5">
                      Scan Student ID Pass QR
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <span className="text-xs font-bold uppercase text-brand-600 dark:text-brand-400 block">
                      Faculty / Staff ID
                    </span>
                    <p className="text-xs font-semibold text-slate-800 dark:text-white mt-1">
                      Enter Institutional Staff ID
                    </p>
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400 block mt-0.5">
                      Scan Faculty Card QR
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <span className="text-xs font-bold uppercase text-emerald-600 dark:text-emerald-400 block">
                      Certificate
                    </span>
                    <p className="text-xs font-semibold text-slate-800 dark:text-white mt-1">
                      Enter Certificate ID
                    </p>
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400 block mt-0.5">
                      Scan Official Audit QR
                    </span>
                  </div>
                </div>
              </div>

              {/* Instructions */}
              <div className="pt-2 text-left bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs text-slate-600 dark:text-slate-400 space-y-1.5">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                  How are credentials authenticated on this gateway?
                </span>
                <p>-  <strong>Faculty &amp; Staff:</strong> Official Institutional ID Cards validated against college personnel records.</p>
                <p>-  <strong>Student DSA Passes:</strong> Real-time verification of solved DSA metrics and institutional rankings.</p>
                <p>-  <strong>Certificates of Excellence:</strong> Digital credentials verified with cryptographic SHA-256 seals.</p>
              </div>

            </div>
          )}

          {/* Loading State */}
          {loading && (
            <div className="p-12 text-center rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
              <div className={`w-10 h-10 border-4 ${isForensicDoc ? 'border-brand-500/30 border-t-brand-600' : 'border-emerald-500/30 border-t-emerald-500'} rounded-full animate-spin mx-auto`}></div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Verifying Institutional Credential...</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">Querying registry for {verificationId}</p>
            </div>
          )}

          {/* 1D. VERIFIED STUDENT DIGITAL PASS STATE */}
          {!loading && data && data.status === 'VERIFIED' && isStudentPass && (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-emerald-500/40 p-5 sm:p-8 space-y-6">

              {/* Status Header */}
              <div className="text-center space-y-2.5">
                <div className="inline-flex items-center space-x-2 px-4 py-1.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 text-xs font-bold uppercase tracking-wider">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Verified Student DSA Pass</span>
                </div>
                
                <h2 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
                  Student Digital DSA Identity &amp; Metrics Pass
                </h2>
                
                <p className="text-xs text-slate-600 dark:text-slate-400 max-w-lg mx-auto leading-relaxed">
                  Verified against the official DSA ledger of <strong>Nandha Engineering College (Autonomous)</strong>.
                </p>
              </div>

              {/* Student Identity Card Banner */}
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5">

                {/* Profile Header */}
                <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 text-center sm:text-left border-b border-slate-200 dark:border-slate-800 pb-5">
                  <div className="relative shrink-0">
                    <div className="w-16 h-16 rounded-full bg-brand-600 flex items-center justify-center text-2xl font-bold text-white">
                      {studentName.charAt(0).toUpperCase()}
                    </div>
                    <span className="absolute -bottom-1 -right-1 bg-emerald-500 text-white p-1 rounded-full" title="Verified Active Student">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </span>
                  </div>

                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                      <span className="px-2.5 py-0.5 rounded-md bg-brand-500/15 border border-brand-500/30 text-brand-700 dark:text-brand-300 font-bold text-xs uppercase">
                        Student Pass
                      </span>
                      <span className="px-2.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 font-bold text-xs">
                        {studentYear}
                      </span>
                    </div>

                    <h3 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
                      {studentName}
                    </h3>

                    <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      {studentDept}
                    </p>

                    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1 font-mono text-xs">
                      <span className="bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-300 px-2.5 py-0.5 rounded border border-amber-500/30 font-bold">
                        REG: {studentReg || '—'}
                      </span>
                      {studentUsername && (
                        <a
                          href={studentLcUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-400 px-2.5 py-0.5 rounded border border-amber-500/30 font-semibold flex items-center gap-1 transition-colors"
                        >
                          <Code className="w-3 h-3" />
                          <span>@{studentUsername}</span>
                          <ExternalLink className="w-3 h-3 opacity-70" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>

                {/* Core KPI Metrics Grid (4 items) */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                  <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                    <div className="flex items-center justify-center gap-1 text-xs font-semibold text-amber-600 dark:text-amber-400">
                      <Trophy className="w-3.5 h-3.5" />
                      <span>College Rank</span>
                    </div>
                    <div className="text-xl font-bold text-amber-600 dark:text-amber-300 font-mono">
                      {studentRank !== null && studentRank !== undefined && String(studentRank).trim() !== '' ? `#${studentRank}` : '—'}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Standing</div>
                  </div>

                  <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                    <div className="flex items-center justify-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Total Solved</span>
                    </div>
                    <div className="text-xl font-bold text-emerald-600 dark:text-emerald-300 font-mono">
                      {studentSolved}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Verified</div>
                  </div>

                  <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                    <div className="flex items-center justify-center gap-1 text-xs font-semibold text-brand-600 dark:text-brand-400">
                      <Flame className="w-3.5 h-3.5" />
                      <span>Active Streak</span>
                    </div>
                    <div className="text-xl font-bold text-brand-600 dark:text-brand-300 font-mono">
                      {studentStreak} Days
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Consistency</div>
                  </div>

                  <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                    <div className="flex items-center justify-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
                      <Zap className="w-3.5 h-3.5 text-amber-500" />
                      <span>Skill Tier</span>
                    </div>
                    <div className="text-xl font-bold text-slate-900 dark:text-white">
                      {studentSkill}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">DSA Level</div>
                  </div>
                </div>

                {/* Detailed Breakdown & Contest Rating */}
                <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
                    <span className="uppercase text-xs text-slate-500 dark:text-slate-400 tracking-wider">Difficulty Breakdown</span>
                    <span className="font-mono text-brand-600 dark:text-brand-400">
                      Contest Rating: {studentRating !== null && studentRating !== undefined && String(studentRating).trim() !== '' ? studentRating : 'Unrated'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center text-xs">
                    <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-500/30">
                      <div className="text-xs font-bold text-emerald-700 dark:text-emerald-400 uppercase">Easy</div>
                      <div className="text-lg font-bold text-emerald-600 dark:text-emerald-300 font-mono">{studentEasy}</div>
                    </div>
                    <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-500/30">
                      <div className="text-xs font-bold text-amber-700 dark:text-amber-400 uppercase">Medium</div>
                      <div className="text-lg font-bold text-amber-600 dark:text-amber-300 font-mono">{studentMed}</div>
                    </div>
                    <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/30">
                      <div className="text-xs font-bold text-rose-700 dark:text-rose-400 uppercase">Hard</div>
                      <div className="text-lg font-bold text-rose-600 dark:text-rose-300 font-mono">{studentHard}</div>
                    </div>
                  </div>
                </div>

                {/* Institutional Accreditation Checklist */}
                <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                    Official Accreditation &amp; Digital Authorization
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                    <div className="flex items-center space-x-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>Active DSA Student Record Verified</span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>Nandha Autonomous Session 2026–27</span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>Anna University &amp; AICTE Approved</span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>Principal Dr. U. S. Ragupathy Digitally Signed</span>
                    </div>
                  </div>
                </div>

                {/* Cryptographic Trace & SHA-256 Hash */}
                <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs font-mono">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="text-xs text-emerald-700 dark:text-emerald-400 font-bold uppercase tracking-wider">
                      Cryptographic Seal &amp; Audit Trail
                    </span>
                    {data.sha_hash && (
                      <button
                        type="button"
                        onClick={() => handleCopyHash(data.sha_hash!)}
                        className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      >
                        {copiedHash ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedHash ? 'Copied' : 'Copy Hash'}</span>
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 break-all font-semibold">
                    {data.sha_hash || '—'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    ID: {data.verification_id || verificationId} - Nandha Engineering College Autonomous Cell, Erode - 638 052
                  </p>
                </div>

              </div>

              {/* Action Buttons */}
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                {studentUsername && (
                  <a
                    href={studentLcUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full sm:w-auto h-10 px-5 bg-amber-500 hover:bg-amber-600 text-slate-950 font-semibold text-xs rounded-lg flex items-center justify-center space-x-2 transition-colors cursor-pointer"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>View Public LeetCode Profile</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="w-full sm:w-auto h-10 px-5 bg-brand-600 hover:bg-brand-700 text-white font-semibold text-xs rounded-lg flex items-center justify-center space-x-2 transition-colors cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>Print Official Verification Slip</span>
                </button>
              </div>

            </div>
          )}

          {/* 1C. VERIFIED INSTITUTIONAL IDENTITY CARD STATE */}
          {!loading && data && data.status === 'VERIFIED' && isStaffIdCard && (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-emerald-500/40 p-6 sm:p-10 space-y-6">

              {/* Status Header */}
              <div className="text-center space-y-2.5">
                <div className="inline-flex items-center space-x-2 px-4 py-1.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 text-xs font-bold uppercase tracking-wider">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Verified Active Identity</span>
                </div>
                
                <h2 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
                  Official Institutional Digital Identity Card
                </h2>
                
                <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                  Authenticated against the personnel ledger of <strong>Nandha Engineering College (Autonomous)</strong>.
                </p>
              </div>

              {/* Main ID Card Visual Component */}
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-6 space-y-6">

                {/* Profile Banner */}
                <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5 border-b border-slate-200 dark:border-slate-800 pb-6 text-center sm:text-left">
                  <div className="relative shrink-0">
                    <div className="w-20 h-20 rounded-xl bg-brand-600 flex items-center justify-center text-2xl font-bold text-white">
                      {((data.full_name || data.student_name || 'U').charAt(0)).toUpperCase()}
                    </div>
                    <span className="absolute -bottom-1 -right-1 bg-emerald-500 text-white p-1 rounded-full" title="Active & Verified">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </span>
                  </div>

                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="inline-block px-2.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 font-bold text-xs uppercase">
                      {data.role || 'FACULTY'}
                    </div>
                    <h3 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
                      {data.full_name || data.student_name || 'Staff Member'}
                    </h3>
                    <div className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                      {data.designation || data.role || 'Faculty Member'}
                    </div>
                    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1 font-mono text-xs">
                      <span className="bg-white dark:bg-slate-900 text-brand-700 dark:text-brand-300 px-2.5 py-0.5 rounded border border-brand-500/30 font-bold">
                        ID: {data.institutional_id || data.verification_id}
                      </span>
                      <span className="bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 px-2.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 font-semibold">
                        {data.department || data.department_name || 'Academic Department'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Details Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-amber-500" />
                      <span>DOB (Verified)</span>
                    </span>
                    <strong className="text-slate-900 dark:text-white block font-mono text-sm">
                      {data.dob || '—'}
                    </strong>
                  </div>

                  <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Heart className="w-3.5 h-3.5 text-rose-500" />
                      <span>Blood Group</span>
                    </span>
                    <strong className="text-rose-600 dark:text-rose-400 block font-mono text-sm font-bold">
                      {data.blood_group || '—'}
                    </strong>
                  </div>

                  <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Official Mobile</span>
                    </span>
                    {data.phone ? (
                      <a href={`tel:${data.phone}`} className="text-emerald-600 dark:text-emerald-400 hover:underline block font-mono text-sm font-bold">
                        {data.phone}
                      </a>
                    ) : (
                      <span className="text-slate-500 dark:text-slate-400 block font-mono text-xs">—</span>
                    )}
                  </div>

                  <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Mail className="w-3.5 h-3.5 text-brand-500" />
                      <span>Official Email</span>
                    </span>
                    {data.email ? (
                      <a href={`mailto:${data.email}`} className="text-brand-600 dark:text-brand-300 hover:underline block font-mono text-xs truncate">
                        {data.email}
                      </a>
                    ) : (
                      <span className="text-slate-500 dark:text-slate-400 block font-mono text-xs">—</span>
                    )}
                  </div>

                  <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1 sm:col-span-2">
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-brand-500" />
                      <span>Campus Location / Cabin</span>
                    </span>
                    <strong className="text-slate-800 dark:text-slate-200 block text-xs font-semibold">
                      {data.cabin || '—'}
                    </strong>
                  </div>

                  <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-500/30 space-y-1 sm:col-span-2">
                    <span className="text-xs font-bold text-rose-700 dark:text-rose-300 uppercase tracking-wider flex items-center gap-1.5">
                      <Heart className="w-3.5 h-3.5 text-rose-500" />
                      <span>Emergency &amp; Medical Contact</span>
                    </span>
                    <p className="text-xs text-slate-700 dark:text-slate-200">
                      <strong>Contact:</strong> {data.emergency_contact_name || '—'}
                    </p>
                    <p className="text-xs text-rose-600 dark:text-rose-300 font-mono">
                      <strong>Phone:</strong> {data.emergency_contact_phone || '—'}
                    </p>
                  </div>
                </div>

                {/* Institutional Verification Checklist */}
                <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-2.5">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                    Official Accreditation &amp; Signatures
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                    <div className="flex items-center space-x-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>Institutional Employment Roll Validated</span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>Nandha Autonomous Faculty Directory Active</span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>AICTE Faculty ID Certified</span>
                    </div>
                    <div className="flex items-center space-x-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>Administrative Officer Cryptographically Signed</span>
                    </div>
                  </div>
                </div>

                {/* Cryptographic Trace & SHA-256 Hash */}
                <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs font-mono">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="text-xs text-emerald-700 dark:text-emerald-400 font-bold uppercase tracking-wider">
                      Cryptographic Seal &amp; Audit Trail
                    </span>
                    {data.sha_hash && (
                      <button
                        type="button"
                        onClick={() => handleCopyHash(data.sha_hash!)}
                        className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      >
                        {copiedHash ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedHash ? 'Copied' : 'Copy Hash'}</span>
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 break-all font-semibold">
                    {data.sha_hash || '—'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    ID: {data.verification_id || verificationId} - Nandha Engineering College Personnel Cell, Erode - 638 052
                  </p>
                </div>

              </div>

              {/* Action Buttons */}
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleExportVCard}
                  className="w-full sm:w-auto h-10 px-5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-white font-semibold text-xs rounded-lg flex items-center justify-center space-x-2 transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Export Contact (.vcf)</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="w-full sm:w-auto h-10 px-5 bg-brand-600 hover:bg-brand-700 text-white font-semibold text-xs rounded-lg flex items-center justify-center space-x-2 transition-colors cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>Print Institutional Verification Slip</span>
                </button>
              </div>

            </div>
          )}

          {/* 1E. VERIFIED FORENSIC AUDIT REPORT STATE */}
          {!loading && data && data.status === 'VERIFIED' && isForensicDoc && (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-brand-500/40 p-6 sm:p-10 space-y-6">

              <div className="text-center space-y-2.5">
                <div className="inline-flex items-center space-x-2 px-4 py-1.5 rounded-full bg-brand-50 dark:bg-brand-500/15 text-brand-700 dark:text-brand-300 border border-brand-200 dark:border-brand-500/30 text-xs font-bold uppercase tracking-wider">
                  <ShieldCheck className="w-4 h-4 text-brand-600 dark:text-brand-400" />
                  <span>Forensic Contest Audit Verified</span>
                </div>
                
                <h2 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
                  Official Contest Forensic Verification Report
                </h2>
                
                <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                  Audited contest performance record for institutional verification.
                </p>
              </div>

              <div className="p-6 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-6">
                
                <div className="border-b border-slate-200 dark:border-slate-800 pb-4 text-center">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Contest Candidate</span>
                  <h3 className="text-2xl font-bold text-slate-900 dark:text-white tracking-wide mt-0.5">
                    {data.student_name}
                  </h3>
                  <div className="flex items-center justify-center space-x-2 mt-1">
                    <span className="font-mono text-xs font-bold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 px-2.5 py-0.5 rounded border border-slate-200 dark:border-slate-700">
                      Reg No: {data.register_no}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-1">
                    <span className="text-slate-500 dark:text-slate-400 font-semibold uppercase tracking-wider text-xs flex items-center space-x-1">
                      <Trophy className="w-3.5 h-3.5 text-amber-500" />
                      <span>Contest Name</span>
                    </span>
                    <strong className="text-slate-900 dark:text-slate-200 block font-semibold leading-snug">
                      {data.contest_name}
                    </strong>
                  </div>

                  <div className="space-y-1">
                    <span className="text-slate-500 dark:text-slate-400 font-semibold uppercase tracking-wider text-xs flex items-center space-x-1">
                      <Calendar className="w-3.5 h-3.5 text-brand-500" />
                      <span>Contest Date</span>
                    </span>
                    <strong className="text-slate-900 dark:text-slate-200 block font-mono">
                      {data.contest_date}
                    </strong>
                  </div>

                  <div className="space-y-1">
                    <span className="text-slate-500 dark:text-slate-400 font-semibold uppercase tracking-wider text-xs flex items-center space-x-1">
                      <Zap className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Problems Solved</span>
                    </span>
                    <strong className="text-emerald-700 dark:text-emerald-400 block font-bold font-mono">
                      {data.problems_solved || '0/4'}
                    </strong>
                  </div>

                  <div className="space-y-1">
                    <span className="text-slate-500 dark:text-slate-400 font-semibold uppercase tracking-wider text-xs flex items-center space-x-1">
                      <Award className="w-3.5 h-3.5 text-brand-500" />
                      <span>Contest Score</span>
                    </span>
                    <strong className="text-brand-700 dark:text-brand-400 block font-bold font-mono">
                      {data.contest_score || '0'} Points
                    </strong>
                  </div>
                </div>

                {/* Score Breakdown */}
                <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Question Breakdown
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                    {([['Q1', data.q1_score], ['Q2', data.q2_score], ['Q3', data.q3_score], ['Q4', data.q4_score]] as const).map(([label, pts]) => (
                      <div key={label} className="flex justify-between items-center p-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                        <span className="text-slate-600 dark:text-slate-400">{label}</span>
                        <span className={(pts || 0) > 0 ? "text-emerald-600 dark:text-emerald-400 font-bold" : "text-slate-400"}>
                          {(pts || 0) > 0 ? `${pts} Pts` : '0 Pts'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

              </div>

              {/* Cryptographic Trace & SHA-256 Audit Trail */}
              <div className="p-4 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-xs font-mono">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <span className="text-slate-500 text-xs block">FORENSIC TRACE ID</span>
                    <strong className="text-brand-600 dark:text-brand-400 text-sm font-bold">{data.verification_id}</strong>
                  </div>
                  <div className="flex items-center space-x-2">
                    <span className={`px-2.5 py-1 rounded-md text-xs font-bold border ${data.integrity_status === 'FAILED' ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20' : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20'}`}>
                      {data.integrity_status === 'FAILED' ? 'INTEGRITY MISMATCH' : 'AUTHENTIC & SEALED'}
                    </span>
                  </div>
                </div>

                {data.sha_hash && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 break-all">
                    <span>SHA-256: </span>
                    <code className="text-brand-700 dark:text-brand-400 font-mono font-semibold">{data.sha_hash}</code>
                  </div>
                )}
              </div>

              {/* Actions */}
              <div className="flex flex-col items-center justify-center space-y-2 pt-2">
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  disabled={downloading}
                  className="h-10 px-5 bg-brand-600 hover:bg-brand-700 text-white font-semibold text-xs rounded-lg flex items-center space-x-2 transition-colors cursor-pointer disabled:opacity-60"
                >
                  {downloading ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                      <span>Generating Forensic Report...</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      <span>Download Official Forensic Audit Report</span>
                    </>
                  )}
                </button>
                {downloadError && (
                  <p className="text-xs text-rose-500 font-medium">{downloadError}</p>
                )}
              </div>

            </div>
          )}

          {/* 1B. VERIFIED CERTIFICATE OF EXCELLENCE STATE */}
          {!loading && data && data.status === 'VERIFIED' && !isStudentPass && !isStaffIdCard && !isForensicDoc && (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-emerald-500/40 p-6 sm:p-10 space-y-6">

              <div className="text-center space-y-2.5">
                <div className="inline-flex items-center space-x-2 px-4 py-1.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30 text-xs font-bold uppercase tracking-wider">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Official Certificate Verified</span>
                </div>
                
                <h2 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
                  Certificate of Excellence
                </h2>
                
                <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                  Authenticated against the official institutional ledger of Nandha Engineering College (Autonomous).
                </p>
              </div>

              <div className="p-6 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-6">
                
                <div className="border-b border-slate-200 dark:border-slate-800 pb-4 text-center">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Awarded To</span>
                  <h3 className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 tracking-wide mt-0.5">
                    {data.student_name}
                  </h3>
                  <div className="flex items-center justify-center space-x-2 mt-1">
                    <span className="font-mono text-xs font-bold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 px-2.5 py-0.5 rounded border border-slate-200 dark:border-slate-700">
                      Reg No: {data.register_no}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-1">
                    <span className="text-slate-500 dark:text-slate-400 font-semibold uppercase tracking-wider text-xs flex items-center space-x-1">
                      <Building2 className="w-3.5 h-3.5 text-amber-500" />
                      <span>Department</span>
                    </span>
                    <strong className="text-slate-900 dark:text-slate-200 block font-semibold leading-snug">
                      {data.department_name}
                    </strong>
                  </div>

                  <div className="space-y-1">
                    <span className="text-slate-500 dark:text-slate-400 font-semibold uppercase tracking-wider text-xs flex items-center space-x-1">
                      <Award className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Recognition Distinction</span>
                    </span>
                    <strong className="text-emerald-700 dark:text-emerald-400 block font-bold">
                      {data.recognition || 'Top Performer'}
                    </strong>
                  </div>

                  <div className="space-y-1">
                    <span className="text-slate-500 dark:text-slate-400 font-semibold uppercase tracking-wider text-xs flex items-center space-x-1">
                      <FileCheck2 className="w-3.5 h-3.5 text-brand-500" />
                      <span>Tracking Program</span>
                    </span>
                    <span className="text-slate-700 dark:text-slate-300 block font-medium">
                      {data.program || 'Institutional LeetCode Continuous Performance Tracking System'}
                    </span>
                  </div>

                  <div className="space-y-1">
                    <span className="text-slate-500 dark:text-slate-400 font-semibold uppercase tracking-wider text-xs flex items-center space-x-1">
                      <Calendar className="w-3.5 h-3.5 text-brand-500" />
                      <span>Issue Date</span>
                    </span>
                    <strong className="text-slate-900 dark:text-slate-200 block font-mono">
                      {data.issue_date}
                    </strong>
                  </div>
                </div>

              </div>

              <div className="p-4 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between flex-wrap gap-4 text-xs font-mono">
                <div>
                  <span className="text-slate-500 text-xs block">VERIFICATION IDENTIFIER</span>
                  <strong className="text-emerald-700 dark:text-emerald-400 text-sm font-bold">{data.verification_id}</strong>
                </div>

                <div className="flex items-center space-x-2">
                  <span className="px-2.5 py-1 rounded-md bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20 text-xs font-bold">
                    STATUS: ACTIVE
                  </span>
                  <span className="px-2.5 py-1 rounded-md bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20 text-xs font-bold">
                    NAAC &apos;A&apos;
                  </span>
                </div>
              </div>

              {/* Actions */}
              <div className="flex flex-col items-center justify-center space-y-2 pt-2">
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  disabled={downloading}
                  className="h-10 px-5 bg-brand-600 hover:bg-brand-700 text-white font-semibold text-xs rounded-lg flex items-center space-x-2 transition-colors cursor-pointer disabled:opacity-60"
                >
                  {downloading ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                      <span>Generating PDF...</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      <span>Download Official PDF Certificate</span>
                    </>
                  )}
                </button>
                {downloadError && (
                  <p className="text-xs text-rose-500 font-medium">{downloadError}</p>
                )}
              </div>

            </div>
          )}

          {/* 2. REVOKED CERTIFICATE STATE */}
          {!loading && data && data.status === 'REVOKED' && (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-500/40 p-8 space-y-6 text-center">
              <div className="w-16 h-16 rounded-full bg-rose-500/10 border border-rose-500/30 text-rose-500 flex items-center justify-center mx-auto">
                <ShieldAlert className="w-8 h-8" />
              </div>

              <div className="space-y-2">
                <span className="px-3.5 py-1 rounded-full text-xs font-bold bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-300 dark:border-rose-500/30">
                  CERTIFICATE REVOKED
                </span>
                <h3 className="text-xl font-bold text-slate-900 dark:text-white">This Credential Has Been Officially Revoked</h3>
                <p className="text-xs text-rose-600 dark:text-rose-300 max-w-md mx-auto">
                  {data.revocation_reason || "The issuing authority has invalidated this certificate ID."}
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-600 dark:text-slate-400 space-y-1">
                <div>Verification ID: <strong className="text-rose-600 dark:text-rose-400">{data.verification_id}</strong></div>
                {data.student_name && <div>Original Recipient: {data.student_name} ({data.register_no})</div>}
              </div>
            </div>
          )}

          {/* 3. SERVER ERROR / SERVICE UNAVAILABLE STATE */}
          {!loading && error === 'SERVER_ERROR' && (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-500/40 p-8 space-y-6 text-center">
              <div className="w-16 h-16 rounded-full bg-rose-500/10 border border-rose-500/30 text-rose-500 flex items-center justify-center mx-auto">
                <AlertTriangle className="w-8 h-8" />
              </div>

              <div className="space-y-2">
                <span className="px-3.5 py-1 rounded-full text-xs font-bold bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-300 dark:border-rose-500/30">
                  SERVICE TEMPORARILY UNAVAILABLE
                </span>
                <h3 className="text-xl font-bold text-slate-900 dark:text-white">Verification Service Temporarily Unavailable</h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                  Unable to reach the institutional certificate database. Please check your connection and try again.
                </p>
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => fetchVerification(verificationId)}
                  className="h-10 px-5 bg-brand-600 hover:bg-brand-700 text-white font-semibold text-xs rounded-lg inline-flex items-center space-x-2 transition-colors cursor-pointer"
                >
                  <span>Retry Verification</span>
                </button>
              </div>
            </div>
          )}

          {/* 4. NOT VERIFIED / NOT FOUND STATE */}
          {!loading && error !== 'SERVER_ERROR' && (!data || data.status === 'NOT_VERIFIED' || error) && (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-500/40 p-8 space-y-6 text-center">
              <div className="w-16 h-16 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-500 flex items-center justify-center mx-auto">
                <XCircle className="w-8 h-8" />
              </div>

              <div className="space-y-2">
                <span className="px-3.5 py-1 rounded-full text-xs font-bold bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-300 dark:border-amber-500/30">
                  CERTIFICATE NOT VERIFIED
                </span>
                <h3 className="text-xl font-bold text-slate-900 dark:text-white">Credential Not Found</h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                  The identifier <code className="bg-slate-100 dark:bg-slate-950 px-2 py-0.5 rounded text-amber-700 dark:text-amber-300 font-mono border border-slate-200 dark:border-slate-800">{verificationId || 'N/A'}</code> was not found in the institutional registry.
                </p>
              </div>

              <div className="pt-2">
                <a
                  href="#/"
                  className="h-10 px-5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-white font-semibold text-xs rounded-lg inline-flex items-center space-x-2 border border-slate-200 dark:border-slate-700 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Return to Institutional Portal</span>
                </a>
              </div>
            </div>
          )}

        </div>
      </main>

      {/* Footer */}
      <footer className="relative z-10 border-t border-slate-200 dark:border-slate-900 py-4 px-6 text-center text-xs text-slate-500 dark:text-slate-400">
        <p>
          © {new Date().getFullYear()} Nandha Engineering College (Autonomous), Erode — 638 052. All Rights Reserved.
        </p>
      </footer>

    </div>
  );
};
export default CertificateVerificationPage;
