import React, { useState, useEffect } from 'react';
import {
  CheckCircle2,
  ShieldAlert,
  Award,
  ArrowRight,
  Send,
  Clock,
  ExternalLink,
  Copy,
  Check,
  CheckCircle,
  Download,
  RefreshCw,
  AlertCircle
} from 'lucide-react';
import api from '../services/api';
import { getPortalUrl } from '../config/apiConfig';
import { useAuth } from '../context/AuthContext';

export const ForCollegesPage: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = String(user?.role || '').toLowerCase().includes('admin');

  // Form state
  const [collegeName, setCollegeName] = useState('');
  const [collegeCode, setCollegeCode] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [designation, setDesignation] = useState('Principal');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [district, setDistrict] = useState('Coimbatore');
  const [approxStudents, setApproxStudents] = useState('500');
  const [notes, setNotes] = useState('');
  
  const [submitting, setSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Admin Outreach Studio State
  const [activeAdminTab, setActiveAdminTab] = useState<'pitch_copy' | 'leads_list' | 'quick_send'>('pitch_copy');
  const [copiedLang, setCopiedLang] = useState<'en' | 'ta' | null>(null);
  const [quickSendEmail, setQuickSendEmail] = useState('');
  const [quickSendCollege, setQuickSendCollege] = useState('');
  const [quickSendStatus, setQuickSendStatus] = useState<string | null>(null);
  const [leadsList, setLeadsList] = useState<any[]>([]);
  const [loadingLeads, setLoadingLeads] = useState(false);
  const [leadsError, setLeadsError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!collegeName.trim() || !contactPerson.trim() || !email.trim() || !phone.trim()) {
      setErrorMessage('Please fill in all required institutional details.');
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);

    try {
      const res = await api.post('/leads/register', {
        college_name: collegeName.trim(),
        college_code: collegeCode.trim() || undefined,
        contact_person: contactPerson.trim(),
        designation: designation,
        email: email.trim(),
        phone: phone.trim(),
        district: district,
        approx_students: parseInt(approxStudents, 10) || 500,
        notes: notes.trim() || undefined
      });

      if (res.data?.success) {
        setSubmitSuccess(true);
      } else {
        setErrorMessage(res.data?.detail || 'Failed to submit registration.');
      }
    } catch (err: any) {
      setErrorMessage(err.response?.data?.detail || 'Network error occurred while submitting. Please verify your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const loadLeads = async () => {
    setLoadingLeads(true);
    setLeadsError(null);
    try {
      const res = await api.get('/leads/list');
      setLeadsList(res.data?.leads || []);
    } catch (e: any) {
      setLeadsError(e?.response?.data?.detail || 'Failed to load registered leads. Please try again.');
    } finally {
      setLoadingLeads(false);
    }
  };

  useEffect(() => {
    const handlePull = () => {
      loadLeads();
    };
    window.addEventListener('pull_to_refresh', handlePull);
    return () => window.removeEventListener('pull_to_refresh', handlePull);
  }, []);

  const handleQuickSend = async () => {
    if (!quickSendEmail.trim()) return;
    setQuickSendStatus('Sending...');
    try {
      await api.post('/leads/dispatch-pitch', {
        recipient_emails: [quickSendEmail.trim()],
        custom_college_name: quickSendCollege.trim() || 'Your Engineering College'
      });
      setQuickSendStatus('Pitch successfully sent!');
      setQuickSendEmail('');
      setQuickSendCollege('');
      setTimeout(() => setQuickSendStatus(null), 4000);
    } catch (err: any) {
      setQuickSendStatus(`Failed: ${err.message}`);
    }
  };

  const englishPitchText = `Subject: Track Student LeetCode Progress & Weekly Contests Across Campus

Respected Principal / Placement Officer,

In the ongoing tier-1 recruitment season, companies like TCS Prime, Cognizant GenC Next, Amazon, and Zoho assess candidates strictly on automated algorithmic coding.

We have developed LeetCode Institutional Intelligence, a student progress and contest tracking platform that captures every student's Sunday contest performance (08:00–09:30 AM IST) with 0% faculty manual effort.

Key Benefits for Your Institution:
1. Automated Contest Audit & Attendance and duplicate-account checks.
2. 1-Click Executive PDF Reports for NBA/NAAC criteria 2 & 5 accreditation.
3. Real-Time Leaderboards & Student readiness grouping.

We are pleased to offer a complimentary 14-day institutional pilot for your college.

Live Demo: ${getPortalUrl('/#/for-colleges')}

Warm regards,
Institutional Partnerships Team
Nandha Engineering College - placements@nandhaengg.org`;

  const tamilPitchText = `பொருள்: கல்லூரி மாணவர்களின் கேம்பஸ் பிளேஸ்மென்ட் தயார்நிலைக்கான தானியங்கி LeetCode அனலிட்டிக்ஸ் தளம்

மதிப்பிற்குரிய முதல்வர் / பிளேஸ்மென்ட் அதிகாரி அவர்களுக்கு,

இன்றைய முன்னணி ஐடி மற்றும் ப்ராடக்ட் நிறுவனங்களின் (TCS Prime, Cognizant, Amazon, Zoho) நேர்முகத் தேர்வில் LeetCode கோடிங் மிக முக்கியமான தகுதியாக உள்ளது.

இதற்காக, கல்லூரி பேராசிரியர்களுக்கு எந்தவித கைமுறை வேலையுமின்றி (Zero Manual Work), மாணவர்கள் ஞாயிறு தோறும் எழுதும் LeetCode Weekly Contest முடிவுகள், அவர்களின் முயற்சி நேரம் மற்றும் ரேட்டிங்கை துல்லியமாக ஆட்டோமேஷன் செய்யும் LeetCode Institutional Intelligence தளத்தை அறிமுகப்படுத்துகிறோம்.

முக்கிய பலன்கள்:
1. தானியங்கி போட்டி கண்காணிப்பு & ஏமாற்றுதலை தடுக்கும் Forensic Audit.
2. NBA / NAAC அக்ரடிடேஷனுக்கான 1-கிளிக் Executive PDF & Excel அறிக்கைகள்.
3. மாணவர்கள் எந்த கம்பெனிக்கு தகுதியானவர்கள் என்பதை காட்டும் Placement Readiness Matrix.

தங்கள் கல்லூரிக்கு 14 நாட்கள் இலவச முன்னோட்ட அனுமதி (Free 14-Day Pilot) வழங்க தயாராக உள்ளோம்.

நேரடி டெமோ பார்வை: ${getPortalUrl('/#/for-colleges')}

நன்றியுடன்,
LeetCode Intelligence Team
Nandha Engineering College - placements@nandhaengg.org`;

  const copyToClipboard = (text: string, lang: 'en' | 'ta') => {
    navigator.clipboard.writeText(text);
    setCopiedLang(lang);
    setTimeout(() => setCopiedLang(null), 2500);
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-sans selection:bg-brand-600 selection:text-white pb-24">
      {/* Hero Banner */}
      <div className="pt-12 pb-16 sm:pt-16 sm:pb-20 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-6">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-brand-700 dark:text-brand-300 text-xs font-bold uppercase tracking-wider">
            <span>Institutional Portal For Engineering Colleges</span>
          </div>

          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-slate-900 dark:text-white max-w-4xl mx-auto leading-tight">
            Automated <span className="text-brand-600 dark:text-brand-400">LeetCode Tracking &amp; Contest Audit</span> for Engineering Colleges
          </h1>

          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-2xl mx-auto font-medium leading-relaxed">
            Replace manual contest spreadsheet audits with scheduled Sunday contest synchronization, timestamp verification, and NBA/NAAC placement readiness reports.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <a
              href="#register-pilot"
              className="h-10 px-5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold text-sm transition-colors inline-flex items-center gap-2 cursor-pointer"
            >
              <span>Request 14-Day Pilot</span>
              <ArrowRight className="w-4 h-4" />
            </a>
            <a
              href="#/weekly-contest"
              className="h-10 px-5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-sm transition-colors inline-flex items-center gap-2 cursor-pointer"
            >
              <ExternalLink className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <span>View Weekly Contest Tracker</span>
            </a>
            <a
              href="/api/leads/sample-audit-pdf"
              target="_blank"
              rel="noopener noreferrer"
              download="Sample_Institutional_Contest_Report.pdf"
              className="h-10 px-4 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-300 dark:hover:text-white dark:hover:bg-slate-900 font-semibold text-sm transition-colors inline-flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>Sample PDF Report</span>
            </a>
          </div>

          {/* Institutional Highlights */}
          <div className="pt-8 flex flex-wrap justify-center items-center gap-6 sm:gap-10 text-xs font-semibold text-slate-600 dark:text-slate-400 border-t border-slate-200 dark:border-slate-800/80 max-w-3xl mx-auto">
            <div className="flex items-center gap-2">
              <CheckCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>Scheduled Contest Sync</span>
            </div>
            <div className="flex items-center gap-2">
              <CheckCircle className="w-4 h-4 text-brand-600 dark:text-brand-400" />
              <span>NBA / NAAC Audit Exports</span>
            </div>
            <div className="flex items-center gap-2">
              <CheckCircle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>Submission Timestamp Verification</span>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content: Features & Institutional Value */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-12">
        {/* 3 Pillars Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="w-10 h-10 rounded-lg bg-brand-600/10 dark:bg-brand-600/15 text-brand-600 dark:text-brand-400 flex items-center justify-center border border-brand-500/20">
              <Clock className="w-5 h-5" />
            </div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Scheduled Sunday Contests</h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Every Sunday 08:00–09:30 AM IST, student contest participation is synchronized directly from LeetCode without manual screenshots.
            </p>
          </div>

          <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="w-10 h-10 rounded-lg bg-amber-500/10 dark:bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center border border-amber-500/20">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Submission Window Verification</h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Evaluates official contest timestamps to separate genuine 08:00–09:30 AM IST solves from post-contest upsolves.
            </p>
          </div>

          <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="w-10 h-10 rounded-lg bg-emerald-500/10 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center border border-emerald-500/20">
              <Award className="w-5 h-5" />
            </div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Executive PDF &amp; Accreditation</h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Download formatted PDF and Excel reports structured for Principal reviews and NBA Criteria 2 &amp; 5 records.
            </p>
          </div>
        </div>

        {/* Onboarding Registration Form */}
        <div id="register-pilot" className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-10">
          <div className="max-w-2xl mx-auto space-y-6">
            <div className="text-center space-y-2">
              <span className="text-xs font-bold text-brand-600 dark:text-brand-400 uppercase tracking-wider">Institutional Pilot Program</span>
              <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
                Request 14-Day Free Pilot For Your Institution
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Provide your college details below to schedule portal provisioning.
              </p>
            </div>

            {submitSuccess ? (
              <div className="p-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-500/40 text-center space-y-4">
                <div className="w-12 h-12 rounded-full bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 mx-auto flex items-center justify-center">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <h3 className="text-lg font-bold text-emerald-700 dark:text-emerald-300">Registration Submitted</h3>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  Thank you. Your pilot request for <strong>{collegeName}</strong> has been recorded for <strong>{email}</strong>. Our engineering team will follow up with setup details.
                </p>
                <button
                  type="button"
                  onClick={() => setSubmitSuccess(false)}
                  className="h-10 px-4 rounded-lg bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 transition-colors cursor-pointer"
                >
                  Register Another Institution
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4 pt-2">
                {errorMessage && (
                  <div role="alert" className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-semibold">
                    {errorMessage}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="collegeName" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">College / Institution Name *</label>
                    <input
                      id="collegeName"
                      type="text"
                      required
                      placeholder="e.g. Kongu Engineering College"
                      value={collegeName}
                      onChange={(e) => setCollegeName(e.target.value)}
                      className="w-full h-10 px-3.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-brand-500 transition-colors"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="collegeCode" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">College Code (Optional)</label>
                    <input
                      id="collegeCode"
                      type="text"
                      placeholder="e.g. TNEA 7322"
                      value={collegeCode}
                      onChange={(e) => setCollegeCode(e.target.value)}
                      className="w-full h-10 px-3.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-brand-500 transition-colors"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="contactPerson" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Contact Person Name *</label>
                    <input
                      id="contactPerson"
                      type="text"
                      required
                      placeholder="e.g. Dr. K. Saravanan"
                      value={contactPerson}
                      onChange={(e) => setContactPerson(e.target.value)}
                      className="w-full h-10 px-3.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-brand-500 transition-colors"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="designation" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Designation *</label>
                    <select
                      id="designation"
                      value={designation}
                      onChange={(e) => setDesignation(e.target.value)}
                      className="w-full h-10 px-3.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-brand-500 transition-colors cursor-pointer"
                    >
                      <option value="Principal">Principal</option>
                      <option value="Training & Placement Officer (TPO)">Training &amp; Placement Officer (TPO)</option>
                      <option value="HOD - Computer Science">HOD - Computer Science &amp; Engg</option>
                      <option value="HOD - Information Technology">HOD - Information Technology</option>
                      <option value="Dean - Academic / Placements">Dean - Academic / Placements</option>
                      <option value="Director">Director / Management</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="officialEmail" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Official Email *</label>
                    <input
                      id="officialEmail"
                      type="email"
                      required
                      placeholder="e.g. principal@college.edu.in"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full h-10 px-3.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-brand-500 transition-colors"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="contactPhone" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Phone / WhatsApp *</label>
                    <input
                      id="contactPhone"
                      type="tel"
                      required
                      placeholder="e.g. +91 98765 43210"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="w-full h-10 px-3.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-brand-500 transition-colors"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="districtInput" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">District / Region</label>
                    <input
                      id="districtInput"
                      type="text"
                      placeholder="e.g. Coimbatore, Erode, Chennai"
                      value={district}
                      onChange={(e) => setDistrict(e.target.value)}
                      className="w-full h-10 px-3.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-brand-500 transition-colors"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="approxStudents" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Approx. Students (Year II to IV)</label>
                    <select
                      id="approxStudents"
                      value={approxStudents}
                      onChange={(e) => setApproxStudents(e.target.value)}
                      className="w-full h-10 px-3.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-brand-500 transition-colors cursor-pointer"
                    >
                      <option value="250">100 - 250 Students</option>
                      <option value="500">250 - 500 Students</option>
                      <option value="1000">500 - 1,000 Students</option>
                      <option value="2500">1,000 - 2,500 Students</option>
                      <option value="5000">2,500+ Students</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="specialNotes" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Special Requirements (Optional)</label>
                  <textarea
                    id="specialNotes"
                    rows={2}
                    placeholder="e.g. We want to track 3rd year CSE and IT departments."
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-brand-500 transition-colors"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full h-10 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 mt-2"
                >
                  <Send className="w-4 h-4" />
                  <span>{submitting ? 'Submitting Registration...' : 'Submit Institutional Pilot Request'}</span>
                </button>
              </form>
            )}
          </div>
        </div>

        {/* ADMIN EXCLUSIVE: Principal Outreach Studio */}
        {isAdmin && (
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-6">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-brand-600 dark:text-brand-400">
                  Admin Tool
                </span>
                <h3 className="text-xl font-bold text-slate-900 dark:text-white mt-1">
                  Institutional Pitch &amp; Outreach Studio
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  Manage registered college leads and send onboarding proposals to Engineering College Principals.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveAdminTab('pitch_copy')}
                  className={`h-9 px-3.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    activeAdminTab === 'pitch_copy'
                      ? 'bg-brand-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Ready Pitches
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveAdminTab('leads_list');
                    loadLeads();
                  }}
                  className={`h-9 px-3.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    activeAdminTab === 'leads_list'
                      ? 'bg-brand-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Registered Leads
                </button>
                <button
                  type="button"
                  onClick={() => setActiveAdminTab('quick_send')}
                  className={`h-9 px-3.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    activeAdminTab === 'quick_send'
                      ? 'bg-brand-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Email Proposal
                </button>
              </div>
            </div>

            {/* Sub-tab 1: Ready-to-copy Pitches */}
            {activeAdminTab === 'pitch_copy' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-brand-600 dark:text-brand-400">English Proposal Pitch</span>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(englishPitchText, 'en')}
                      className="h-8 flex items-center gap-1.5 px-3 rounded-lg bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      {copiedLang === 'en' ? <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedLang === 'en' ? 'Copied' : 'Copy Pitch'}</span>
                    </button>
                  </div>
                  <pre className="text-xs text-slate-700 dark:text-slate-300 font-mono whitespace-pre-wrap max-h-72 overflow-y-auto bg-white dark:bg-slate-900 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                    {englishPitchText}
                  </pre>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-brand-600 dark:text-brand-400">Tamil Proposal Pitch</span>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(tamilPitchText, 'ta')}
                      className="h-8 flex items-center gap-1.5 px-3 rounded-lg bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      {copiedLang === 'ta' ? <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedLang === 'ta' ? 'Copied' : 'Copy Pitch'}</span>
                    </button>
                  </div>
                  <pre className="text-xs text-slate-700 dark:text-slate-300 font-mono whitespace-pre-wrap max-h-72 overflow-y-auto bg-white dark:bg-slate-900 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                    {tamilPitchText}
                  </pre>
                </div>
              </div>
            )}

            {/* Sub-tab 2: Leads List */}
            {activeAdminTab === 'leads_list' && (
              <div className="space-y-3">
                {loadingLeads ? (
                  <div className="text-center py-8 text-xs text-slate-500 dark:text-slate-400 font-medium">Loading leads...</div>
                ) : leadsError ? (
                  <div role="alert" className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/30 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs text-rose-700 dark:text-rose-300 font-semibold">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{leadsError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={loadLeads}
                      className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry</span>
                    </button>
                  </div>
                ) : leadsList.length === 0 ? (
                  <div className="text-center py-8 text-xs text-slate-500 dark:text-slate-400 font-medium">
                    No institutional leads registered yet. Share <span className="text-brand-600 dark:text-brand-400">{getPortalUrl('/#/for-colleges')}</span> with partner institutions.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider">
                          <th scope="col" className="py-2.5 px-3">College</th>
                          <th scope="col" className="py-2.5 px-3">Contact Person</th>
                          <th scope="col" className="py-2.5 px-3">Email &amp; Phone</th>
                          <th scope="col" className="py-2.5 px-3">Region</th>
                          <th scope="col" className="py-2.5 px-3">Students</th>
                          <th scope="col" className="py-2.5 px-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60">
                        {leadsList.map((lead) => (
                          <tr key={lead.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                            <td className="py-3 px-3 font-semibold text-slate-900 dark:text-white">
                              {lead.college_name} {lead.college_code && `(${lead.college_code})`}
                            </td>
                            <td className="py-3 px-3 text-slate-700 dark:text-slate-300">
                              {lead.contact_person}
                              <span className="block text-xs text-slate-500 dark:text-slate-400 font-normal">{lead.designation}</span>
                            </td>
                            <td className="py-3 px-3 font-mono text-slate-700 dark:text-slate-300">
                              {lead.email}
                              <span className="block text-xs text-slate-500 dark:text-slate-400">{lead.phone}</span>
                            </td>
                            <td className="py-3 px-3 text-slate-500 dark:text-slate-400">{lead.district || '—'}</td>
                            <td className="py-3 px-3 font-semibold text-brand-600 dark:text-brand-400">{lead.approx_students}</td>
                            <td className="py-3 px-3">
                              <span className="px-2 py-0.5 rounded-full text-xs font-semibold uppercase tracking-wider bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                                {lead.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* Sub-tab 3: 1-Click Emailer */}
            {activeAdminTab === 'quick_send' && (
              <div className="p-5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 max-w-xl mx-auto space-y-4">
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">Send Institutional Pitch to Principal / TPO</h4>
                
                {quickSendStatus && (
                  <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-brand-700 dark:text-brand-300">
                    {quickSendStatus}
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="quickSendEmail" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">Recipient Email (Principal / TPO)</label>
                  <input
                    id="quickSendEmail"
                    type="email"
                    placeholder="e.g. principal@skcet.ac.in"
                    value={quickSendEmail}
                    onChange={(e) => setQuickSendEmail(e.target.value)}
                    className="w-full h-10 px-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-brand-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="quickSendCollege" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">College Name</label>
                  <input
                    id="quickSendCollege"
                    type="text"
                    placeholder="e.g. Sri Krishna College of Engineering and Technology"
                    value={quickSendCollege}
                    onChange={(e) => setQuickSendCollege(e.target.value)}
                    className="w-full h-10 px-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-brand-500"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleQuickSend}
                  className="w-full h-10 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold text-xs transition-colors cursor-pointer"
                >
                  Send Institutional Proposal
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
