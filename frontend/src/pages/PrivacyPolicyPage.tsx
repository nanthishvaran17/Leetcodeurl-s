import React, { useMemo } from 'react';
import {
  Shield, Lock, Eye, Database, UserCheck, Mail, Code, Cpu,
  CheckCircle2, Key, ShieldAlert, Globe, Activity, Scale,
  Award, Sparkles, Trash2, Server, ShieldPlus, UserX, Clock,
  HardDrive, Building, AlertTriangle, FileLock2, Fingerprint, ShieldCheck
} from 'lucide-react';
import { teamMembers, TeamAvatar } from './TermsOfServicePage';
import { LegalDocumentLayout, LegalSectionItem } from '../components/LegalDocumentLayout';

const DATA_INTAKE_ROWS = [
  {
    classification: 'Federated OAuth',
    icon: Key,
    iconClass: 'text-blue-500',
    parameters: (
      <>
        Full Name, Institutional Email (<code className="text-[11px] sm:text-xs bg-slate-100 dark:bg-[#1F242E] px-1 py-0.5 rounded text-blue-600 dark:text-blue-400 break-all">@nandhaengg.org</code>), Google Avatar URL
      </>
    ),
    vector: 'Google Identity Services (OAuth 2.0 PKCE)',
    purpose: 'Student authentication without storing passwords',
  },
  {
    classification: 'LeetCode Telemetry',
    icon: Code,
    iconClass: 'text-indigo-500',
    parameters: 'Public handle, solved counts (Easy/Medium/Hard), global ranking, active contest rating',
    vector: 'Public LeetCode GraphQL Endpoints',
    purpose: 'Real-time leaderboard & placement readiness tracking',
  },
  {
    classification: 'Institutional Hierarchy',
    icon: Building,
    iconClass: 'text-purple-500',
    parameters: 'Department, Register Number, Year of Study, Assigned Faculty Mentor',
    vector: 'Verified College Master Roster',
    purpose: 'Accreditation metrics (NBA/NAAC) & department evaluation',
  },
  {
    classification: 'Contest Verification',
    icon: Clock,
    iconClass: 'text-amber-500',
    parameters: 'Submission solve timestamps during official Sunday Contests (8:00 AM – 9:30 AM IST)',
    vector: 'Real-time Contest Sync Engine',
    purpose: 'Anti-cheat forensic auditing & ranking validation',
  },
];

export const PrivacyPolicyPage: React.FC = () => {
  const sections: LegalSectionItem[] = useMemo(() => [
    {
      id: 'collection',
      number: '01',
      title: 'Information Ingestion & Telemetry Scope',
      shortTitle: 'Data Ingestion',
      icon: Database,
      badge: 'Data Intake Matrix',
      badgeGradient: 'from-blue-600 via-indigo-600 to-cyan-500 text-white shadow-blue-500/25',
      summary: 'Explicit inventory of Google OAuth identity, public LeetCode telemetry, and academic credentials.',
      content: (
        <div className="space-y-5 sm:space-y-6">
          <p className="text-slate-700 dark:text-slate-300 leading-relaxed text-xs sm:text-base">
            The <strong className="text-slate-900 dark:text-white font-bold">Nandha LeetCode Tracker Platform</strong> operates strictly on a principle of minimal data ingestion. When a student or faculty member accesses the platform, we collect only the necessary parameters required for academic benchmarking, leaderboard calculation, and contest verification.
          </p>

          {/* Mobile Card View (Zero horizontal overflow on narrow phones) */}
          <div className="md:hidden space-y-2.5">
            {DATA_INTAKE_ROWS.map((row, idx) => {
              const RowIcon = row.icon;
              return (
                <div
                  key={idx}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#111622] space-y-2"
                >
                  <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white text-xs">
                    <RowIcon className={`w-4 h-4 shrink-0 ${row.iconClass}`} />
                    <span>{row.classification}</span>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">Parameters: </span>
                    {row.parameters}
                  </div>
                  <div className="grid grid-cols-1 gap-1 pt-1.5 border-t border-slate-200/70 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400">
                    <div>
                      <span className="font-semibold text-slate-700 dark:text-slate-300">Source: </span>
                      {row.vector}
                    </div>
                    <div>
                      <span className="font-semibold text-slate-700 dark:text-slate-300">Purpose: </span>
                      {row.purpose}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop / Tablet Data Intake Matrix Table */}
          <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] shadow-xs">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="bg-slate-50 dark:bg-[#1B2130] text-slate-700 dark:text-slate-200 font-bold uppercase text-[11px] tracking-wider border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-4">Data Classification</th>
                  <th className="py-3 px-4">Ingested Parameters</th>
                  <th className="py-3 px-4">Collection Vector</th>
                  <th className="py-3 px-4">Legal &amp; Academic Purpose</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-600 dark:text-slate-300">
                {DATA_INTAKE_ROWS.map((row, idx) => {
                  const RowIcon = row.icon;
                  return (
                    <tr key={idx} className="hover:bg-slate-50/50 dark:hover:bg-[#1B2130]/50 transition-colors">
                      <td className="py-3.5 px-4 font-bold text-slate-900 dark:text-white flex items-center gap-2">
                        <RowIcon className={`w-4 h-4 shrink-0 ${row.iconClass}`} />
                        {row.classification}
                      </td>
                      <td className="py-3.5 px-4">{row.parameters}</td>
                      <td className="py-3.5 px-4">{row.vector}</td>
                      <td className="py-3.5 px-4 font-medium">{row.purpose}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Enterprise Guarantees Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4 pt-1">
            <div className="p-4 rounded-xl bg-blue-50/60 dark:bg-[#111622] border border-blue-200/70 dark:border-slate-800 flex items-start gap-3">
              <div className="p-2 rounded-lg bg-blue-600 text-white shrink-0 mt-0.5">
                <ShieldCheck className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <div className="min-w-0">
                <h4 className="font-bold text-slate-900 dark:text-white text-sm">Authentic Roster Guarantee</h4>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                  Every account is strictly mapped to authentic institutional register numbers. Falsified or synthetic student entities are systematically quarantined and prohibited.
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-indigo-50/60 dark:bg-[#111622] border border-indigo-200/70 dark:border-slate-800 flex items-start gap-3">
              <div className="p-2 rounded-lg bg-indigo-600 text-white shrink-0 mt-0.5">
                <FileLock2 className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <div className="min-w-0">
                <h4 className="font-bold text-slate-900 dark:text-white text-sm">Zero Credential Custody</h4>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                  We never possess, see, or store passwords for LeetCode or Google. All communications utilize short-lived OAuth 2.0 PKCE cryptographic access tokens.
                </p>
              </div>
            </div>
          </div>
        </div>
      )
    },
    {
      id: 'purpose',
      number: '02',
      title: 'Lawful Processing Purpose & Usage Policy',
      shortTitle: 'Processing Purpose',
      icon: Eye,
      badge: 'Academic Directive',
      badgeGradient: 'bg-brand-600 text-white',
      summary: 'Strict educational skill indexing, institutional accreditation, and placement readiness profiling.',
      content: (
        <div className="space-y-6">
          <p className="text-slate-700 dark:text-slate-300 leading-relaxed text-sm sm:text-base">
            In accordance with institutional guidelines and educational data compliance standards, student telemetry is processed exclusively for bona fide academic advancement:
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {[
              {
                title: "Department Skill Indexing",
                desc: "Calculating department-wide coding metrics, problem consistency scores, and active problem difficulty ratios.",
                icon: Activity
              },
              {
                title: "Placement & Career Benchmarking",
                desc: "Matching student problem solve profiles with hiring eligibility criteria for elite product and service technology firms.",
                icon: Award
              },
              {
                title: "Autonomous NAAC / NBA Audits",
                desc: "Generating anonymized, institutionally compliant skill outcomes required for mandatory academic accreditation cycles.",
                icon: Building
              },
              {
                title: "Proactive Risk Detection",
                desc: "Identifying stagnant or decelerating solve patterns early so designated faculty mentors can provide targeted mentoring.",
                icon: ShieldAlert
              }
            ].map((item, idx) => {
              const ItemIcon = item.icon;
              return (
                <div key={idx} className="p-4 rounded-xl bg-slate-50/70 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 flex items-start gap-3">
                  <div className="p-2 rounded-xl bg-purple-500/10 text-purple-600 dark:text-purple-400 shrink-0 mt-0.5">
                    <ItemIcon className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="font-bold text-slate-900 dark:text-white text-sm">{item.title}</h4>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">{item.desc}</p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Strict Prohibitions Box */}
          <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-rose-500/10 via-rose-500/5 to-transparent border border-rose-200 dark:border-rose-900/40">
            <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400 font-bold text-sm mb-2">
              <AlertTriangle className="w-4 h-4" />
              <span>Non-Commercialization Covenant</span>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed font-medium">
              We maintain a zero-tolerance policy against data commercialization. We do not sell, rent, license, or monetize student telemetry. No behavioral ad trackers, marketing pixels, or third-party brokers have access to our systems.
            </p>
          </div>
        </div>
      )
    },
    {
      id: 'security',
      number: '03',
      title: 'Cryptographic Security & Storage Architecture',
      shortTitle: 'Security & Storage',
      icon: Lock,
      badge: 'Zero-Trust Architecture',
      badgeGradient: 'from-emerald-600 to-teal-500 text-white shadow-emerald-500/25',
      summary: 'Neon PostgreSQL encryption at rest, SQLite WAL caching, and automated token rotation.',
      content: (
        <div className="space-y-6">
          <p className="text-slate-700 dark:text-slate-300 leading-relaxed text-sm sm:text-base">
            The platform is engineered upon an enterprise Zero-Trust posture inspired by modern cloud security benchmarks established by Google Cloud, AWS, and Cloudflare:
          </p>

          {/* Architecture Pillars */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 sm:gap-4">
            <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 w-fit">
                <Server className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <h4 className="font-bold text-slate-900 dark:text-white text-sm">Neon PostgreSQL Lakebase</h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Primary cloud records are housed in Neon serverless PostgreSQL, protected by AES-256 disk encryption at rest and isolated VPC networking.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="p-2 rounded-lg bg-teal-500/10 text-teal-600 dark:text-teal-400 w-fit">
                <HardDrive className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <h4 className="font-bold text-slate-900 dark:text-white text-sm">SQLite WAL In-Memory Cache</h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                High-throughput contest leaderboards run on Write-Ahead Logging (WAL) memory layers to prevent data deadlocks and race conditions.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="p-2 rounded-lg bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 w-fit">
                <ShieldPlus className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <h4 className="font-bold text-slate-900 dark:text-white text-sm">TLS 1.3 Transmission</h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                All client-server exchanges use enforced HTTPS / encrypted API transport protocols, protecting tokens and telemetry from interception.
              </p>
            </div>
          </div>

          {/* Security Protocols List */}
          <div className="p-5 rounded-2xl bg-slate-900 text-white border border-slate-800 space-y-3">
            <div className="flex items-center gap-2 text-emerald-400 font-bold text-sm">
              <CheckCircle2 className="w-4 h-4" />
              <span>Standard Enterprise Controls Enforced</span>
            </div>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-slate-300">
              <li className="flex items-center gap-2">
                Short-lived JWT authentication with automatic session expiration
              </li>
              <li className="flex items-center gap-2">
                Origin validation and CORS restrictions on all API surfaces
              </li>
              <li className="flex items-center gap-2">
                Forensic tamper-evident contest submission hash logs
              </li>
              <li className="flex items-center gap-2">
                Daily encrypted database snapshot backups with instant recovery
              </li>
            </ul>
          </div>
        </div>
      )
    },
    {
      id: 'sharing',
      number: '04',
      title: 'Institutional Sharing & Access Boundaries',
      shortTitle: 'Sharing & Visibility',
      icon: UserCheck,
      badge: 'Access Governance',
      badgeGradient: 'from-amber-600 via-orange-500 to-yellow-500 text-white shadow-amber-500/25',
      summary: 'Granular visibility tiers separating public leaderboards, faculty oversight, and external boundaries.',
      content: (
        <div className="space-y-6">
          <p className="text-slate-700 dark:text-slate-300 leading-relaxed text-sm sm:text-base">
            Telemetry is segregated into three distinct boundary zones to uphold student privacy while fostering competitive coding excellence:
          </p>

          <div className="space-y-3">
            <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">
                  <Globe className="w-3.5 h-3.5" /> Zone 1: Public Campus Leaderboard
                </div>
                <h4 className="font-bold text-slate-900 dark:text-white text-sm sm:text-base">Campus & Kiosk Display</h4>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Visible to logged-in peers: Student Name, Register Number, Department, Total Solved Count, and Global Contest Rank.
                </p>
              </div>
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 w-fit shrink-0">
                Peer Visible
              </span>
            </div>

            <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 dark:text-blue-400 uppercase tracking-wider">
                  <Building className="w-3.5 h-3.5" /> Zone 2: Faculty & HOD Oversight
                </div>
                <h4 className="font-bold text-slate-900 dark:text-white text-sm sm:text-base">Academic Mentorship Portal</h4>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Visible to assigned advisors: Detailed growth velocity, weekly problem activity timelines, contest audit logs, and attendance telemetry.
                </p>
              </div>
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 w-fit shrink-0">
                Faculty Only
              </span>
            </div>

            <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-600 dark:text-rose-400 uppercase tracking-wider">
                  <UserX className="w-3.5 h-3.5" /> Zone 3: External Commercial Brokers
                </div>
                <h4 className="font-bold text-slate-900 dark:text-white text-sm sm:text-base">External Third Parties & Ad Networks</h4>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Zero access. Student profiles and performance metrics are strictly air-gapped from external commercial entities.
                </p>
              </div>
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 w-fit shrink-0">
                Strictly Prohibited
              </span>
            </div>
          </div>
        </div>
      )
    },
    {
      id: 'deletion',
      number: '05',
      title: 'Google Play & GDPR Account Deletion Rights',
      shortTitle: 'Account Deletion',
      icon: Trash2,
      badge: 'Google Play Compliant',
      badgeGradient: 'from-rose-600 via-pink-600 to-rose-700 text-white shadow-rose-500/25',
      summary: 'Unconditional right to delete account, purge personal telemetry, and institutional retention terms.',
      content: (
        <div className="space-y-6">
          <p className="text-slate-700 dark:text-slate-300 leading-relaxed text-sm sm:text-base">
            In compliance with the <strong className="text-slate-900 dark:text-white font-bold">Google Play Store User Data Policy</strong>, India&apos;s Digital Personal Data Protection (DPDP) Act 2023, and global GDPR guidelines, students maintain the unconditional right to erase their account and associated identity records.
          </p>

          {/* Deletion Breakdown */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-5 rounded-2xl bg-rose-50/70 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/50 space-y-3">
              <div className="flex items-center gap-2 text-rose-700 dark:text-rose-400 font-bold text-sm">
                <Trash2 className="w-4 h-4 shrink-0" />
                <span>Permanently Purged Within 24 Hours</span>
              </div>
              <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <span>Full name, email address, phone number, and profile bio</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <span>Google OAuth federated tokens and active device session records</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <span>WebAuthn passkey public keys & local biometric registration references</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <span>Push notification FCM tokens and device identifiers</span>
                </li>
              </ul>
            </div>

            <div className="p-4 sm:p-5 rounded-xl bg-slate-50 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center gap-2 text-slate-800 dark:text-slate-200 font-bold text-sm">
                <Building className="w-4 h-4 text-blue-500 shrink-0" />
                <span>Autonomous Accreditation Retention</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                As Nandha Engineering College is an autonomous accredited educational institution, problem submission statistics and contest metrics are decoupled from your identity and retained in strictly anonymized form for mandatory NBA/NAAC academic accreditation audits.
              </p>
              <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-[#1B2130] text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Identity dissociation ensures your personal name is never associated with archived historical contest logs.
              </div>
            </div>
          </div>

          {/* Action Center Card */}
          <div className="p-4 sm:p-5 rounded-xl bg-slate-900 text-white border border-slate-800 space-y-4">
            <div>
              <h4 className="font-bold text-white text-base">How to Exercise Account Deletion</h4>
              <p className="text-xs text-slate-400 mt-0.5">Two guaranteed pathways for instantaneous or verified deletion processing:</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div className="p-3.5 rounded-xl bg-white/5 border border-white/10 space-y-2">
                <span className="text-[11px] font-bold text-rose-400 uppercase tracking-wider">Method A: Self-Serve In-App</span>
                <p className="text-xs text-slate-300">
                  Open application navigation: <strong>Settings → Security → Danger Zone → Delete My Account</strong>.
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-white/5 border border-white/10 space-y-2">
                <span className="text-[11px] font-bold text-blue-400 uppercase tracking-wider">Method B: Direct Dispatch</span>
                <p className="text-xs text-slate-300">
                  Email the Technical Desk at <a href="mailto:nanthishvaran17@gmail.com?subject=Account%20Deletion%20Request" className="text-blue-400 font-bold underline">nanthishvaran17@gmail.com</a> with your register number.
                </p>
              </div>
            </div>
          </div>
        </div>
      )
    },
    {
      id: 'telemetry',
      number: '06',
      title: 'Cookies, Client Caching & Biometrics Policy',
      shortTitle: 'Cookies & Passkeys',
      icon: Fingerprint,
      badge: 'Client Privacy',
      badgeGradient: 'from-cyan-600 via-blue-600 to-indigo-600 text-white shadow-cyan-500/25',
      summary: 'Zero third-party tracking cookies, localized session caching, and secure enclave passkeys.',
      content: (
        <div className="space-y-6">
          <p className="text-slate-700 dark:text-slate-300 leading-relaxed text-sm sm:text-base">
            The platform does not deploy third-party advertising or cross-site tracking cookies. We utilize local client-side storage solely to sustain system operations:
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 sm:gap-4">
            <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="text-xs font-bold text-cyan-600 dark:text-cyan-400 uppercase tracking-wider">
                Session Storage
              </div>
              <h4 className="font-bold text-slate-900 dark:text-white text-sm">OAuth JWT Access Token</h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Stores your cryptographic session token. Automatically invalidated upon explicit sign-out or session expiration.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="text-xs font-bold text-blue-600 dark:text-blue-400 uppercase tracking-wider">
                Local Storage
              </div>
              <h4 className="font-bold text-slate-900 dark:text-white text-sm">UI &amp; Theme Preferences</h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Retains dark/light visual theme, sidebar dock position, and active leaderboard filter preferences.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider">
                Hardware Enclave
              </div>
              <h4 className="font-bold text-slate-900 dark:text-white text-sm">Passkey / WebAuthn</h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Biometric data (Fingerprint / FaceID) never touches our servers. The device hardware enclave verifies identity locally.
              </p>
            </div>
          </div>
        </div>
      )
    },
    {
      id: 'governance',
      number: '07',
      title: 'Institutional Governance & Engineering Desks',
      shortTitle: 'Governance & Team',
      icon: Cpu,
      badge: 'Institutional Council',
      badgeGradient: 'bg-brand-600 text-white',
      summary: 'Executive cybersecurity council, forensic anti-cheat leadership, full-stack platform architecture, and institutional oversight.',
      content: (
        <div className="space-y-8">

          {/* Institutional Preamble */}
          <div className="p-4 sm:p-6 rounded-2xl bg-slate-100 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
                Official Institutional Council
              </span>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                  Autonomous Institution
                </span>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                  NAAC &apos;A&apos; Grade & NBA
                </span>
              </div>
            </div>
            <p className="text-slate-700 dark:text-slate-300 leading-relaxed text-xs sm:text-sm">
              Data privacy protocols, zero-trust token encryption, and telemetry protections are governed under autonomous institutional supervision at <strong className="text-slate-900 dark:text-white font-bold">Nandha Engineering College (Autonomous)</strong>. Oversight is jointly administered by the Department Head and the appointed Core Engineering Directorate.
            </p>
          </div>

          {/* Faculty Advisor Hero Executive Card (Dr. S. Prabhu) */}
          <div className="relative overflow-hidden p-4 sm:p-7 rounded-2xl bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 shadow-xs">
            <div className="absolute top-0 left-0 right-0 h-1 bg-brand-600" />

            <div className="relative z-10 flex flex-col sm:flex-row items-start sm:items-center gap-4 sm:gap-6 pt-1">
              <div className="relative shrink-0">
                <TeamAvatar member={teamMembers[0]} size="lg" />
                <div className="absolute -bottom-2 -right-2 p-1.5 rounded-xl bg-amber-500 text-white shadow-md">
                  <Award className="w-4 h-4" />
                </div>
              </div>

              <div className="space-y-2.5 flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] sm:text-[11px] font-black uppercase tracking-wider bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                    <ShieldCheck className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    Faculty Advisor &amp; Institutional Head
                  </span>
                </div>

                <div>
                  <h3 className="text-lg sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                    {teamMembers[0].name}
                  </h3>
                  <p className="text-xs sm:text-sm font-bold text-brand-600 dark:text-brand-400 mt-0.5">
                    {teamMembers[0].role} - Department of CSE (Cyber Security &amp; IoT)
                  </p>
                </div>

                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed font-medium">
                  Directs institutional policy, accreditation compliance (NBA / NAAC), and academic data protection guidelines. Exercises ultimate faculty authority over platform integrity and student privacy directives.
                </p>

                <div className="pt-1 flex flex-wrap items-center gap-2 text-[11px] sm:text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-[#1B2130] border border-slate-200/80 dark:border-slate-700">
                    <Building className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
                    <span>Institutional Governance</span>
                  </div>
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-[#1B2130] border border-slate-200/80 dark:border-slate-700">
                    <Scale className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    <span>NAAC / NBA Accreditation</span>
                  </div>
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-[#1B2130] border border-slate-200/80 dark:border-slate-700">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Ethical Telemetry Oversight</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Core Engineering Trio - Corporate Security Directorate Style */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-indigo-500" />
                <h4 className="text-xs font-black uppercase tracking-widest text-slate-700 dark:text-slate-300">
                  Core Engineering & Security Directorate
                </h4>
              </div>
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                Department of CSE (Cyber Security)
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">

              {/* Member 1: Lead Developer (Mr. S. Nanthish) - First! */}
              <div className="p-5 rounded-xl bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4">

                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <TeamAvatar member={teamMembers[2]} size="sm" />
                    <span className="px-2.5 py-0.5 rounded-md text-xs font-bold uppercase tracking-wider bg-brand-600 text-white">
                      Lead Developer
                    </span>
                  </div>

                  <div>
                    <h5 className="font-bold text-slate-900 dark:text-white text-base">
                      {teamMembers[2].name}
                    </h5>
                    <p className="text-xs font-semibold text-brand-600 dark:text-brand-400 mt-0.5">
                      Lead Platform Engineer &amp; Full-Stack Architect
                    </p>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    Core Platform Architecture, Real-Time Telemetry Engine, Neon Lakebase synchronization, and data pipeline.
                  </p>

                  <div className="space-y-1.5 pt-1 text-xs text-slate-600 dark:text-slate-300 font-medium">
                    <div className="flex items-center gap-1.5">
                      <span>Distributed Telemetry Engine</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span>Neon PostgreSQL Architecture</span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <span>{teamMembers[2].department}</span>
                  <a
                    href="mailto:nanthishvaran17@gmail.com"
                    className="text-brand-600 dark:text-brand-400 font-semibold hover:underline inline-flex items-center gap-1"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    <span>Contact Desk</span>
                  </a>
                </div>
              </div>

              {/* Member 2: Security Head (Mr. Mohammed Affan J A) - Second! */}
              <div className="p-5 rounded-xl bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4">

                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <TeamAvatar member={teamMembers[1]} size="sm" />
                    <span className="px-2.5 py-0.5 rounded-md text-xs font-bold uppercase tracking-wider bg-slate-800 text-white dark:bg-slate-700">
                      Security Head
                    </span>
                  </div>

                  <div>
                    <h5 className="font-bold text-slate-900 dark:text-white text-base">
                      {teamMembers[1].name}
                    </h5>
                    <p className="text-xs font-semibold text-brand-600 dark:text-brand-400 mt-0.5">
                      Security &amp; Forensic Anti-Cheat Lead
                    </p>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    Architect of Sentinel Guard, forensic anti-cheat verification, and OAuth token security protocols protecting contest integrity.
                  </p>

                  <div className="space-y-1.5 pt-1 text-xs text-slate-600 dark:text-slate-300 font-medium">
                    <div className="flex items-center gap-1.5">
                      <span>Sentinel Anti-Cheat Engine</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span>Forensic Solve Hashing</span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  {teamMembers[1].department}
                </div>
              </div>

              {/* Member 3: Testing Head (Mr. B. Kavin) - Third! */}
              <div className="p-5 rounded-xl bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4">

                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <TeamAvatar member={teamMembers[3]} size="sm" />
                    <span className="px-2.5 py-0.5 rounded-md text-xs font-bold uppercase tracking-wider bg-slate-800 text-white dark:bg-slate-700">
                      Testing Head
                    </span>
                  </div>

                  <div>
                    <h5 className="font-bold text-slate-900 dark:text-white text-base">
                      {teamMembers[3].name}
                    </h5>
                    <p className="text-xs font-semibold text-brand-600 dark:text-brand-400 mt-0.5">
                      Quality Assurance &amp; Testing Lead
                    </p>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    End-to-End System Testing, contest stress benchmarking, load reconciliation, and automated regression validation suites.
                  </p>

                  <div className="space-y-1.5 pt-1 text-xs text-slate-600 dark:text-slate-300 font-medium">
                    <div className="flex items-center gap-1.5">
                      <span>Contest Stress Benchmarking</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span>End-to-End Regression Audits</span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  {teamMembers[3].department}
                </div>
              </div>

            </div>
          </div>

          {/* Escalation Desks */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Institutional Contact &amp; Rapid Escalation Desks
            </h4>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">

              {/* Technical Desk */}
              <div className="p-6 rounded-xl bg-slate-900 text-white border border-slate-800 flex flex-col justify-between gap-5">
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 rounded-lg bg-brand-600/20 text-brand-400 border border-brand-500/30">
                      <Code className="w-5 h-5" />
                    </div>
                    <div>
                      <span className="text-xs font-bold uppercase tracking-wider text-brand-400">
                        Primary Engineering Desk
                      </span>
                      <h5 className="font-bold text-white text-base">Technical &amp; Platform Architecture</h5>
                    </div>
                  </div>

                  <p className="text-xs text-slate-300 leading-relaxed">
                    Direct technical escalation for data export requests, account deletion execution, Neon database verification, and platform telemetry audits.
                  </p>

                  <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-xs space-y-1">
                    <div className="text-slate-400">Lead Platform Engineer:</div>
                    <div className="font-bold text-white">Mr. S. Nanthish (Lead Platform Architect)</div>
                    <div className="text-xs text-emerald-400">SLA Response Window: Within 24 Hours</div>
                  </div>
                </div>

                <a
                  href="mailto:nanthishvaran17@gmail.com?subject=[Data%20Privacy%20Directive%20Escalation]"
                  className="w-full min-h-[2.75rem] inline-flex flex-wrap items-center justify-center gap-2 py-2.5 px-4 bg-brand-600 hover:bg-brand-700 text-white font-semibold text-xs rounded-lg transition-colors text-center break-all"
                >
                  <Mail className="w-4 h-4 shrink-0" />
                  <span>Contact Desk: nanthishvaran17@gmail.com</span>
                </a>
              </div>

              {/* Institutional Governance Desk */}
              <div className="p-5 sm:p-6 rounded-xl bg-slate-900 text-white border border-slate-800 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 rounded-lg bg-amber-500/20 text-amber-400 border border-amber-500/30 shrink-0">
                      <Building className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400">
                        Institutional Governance Desk
                      </span>
                      <h5 className="font-bold text-white text-base">Academic &amp; Statutory Oversight</h5>
                    </div>
                  </div>

                  <p className="text-xs text-slate-300 leading-relaxed">
                    Institutional ethics oversight, statutory data compliance (DPDP Act 2023), and formal accreditation audits (NAAC / NBA).
                  </p>

                  <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-xs space-y-1">
                    <div className="text-slate-400">Faculty Advisor &amp; Institutional Head:</div>
                    <div className="font-bold text-white">Dr. S. Prabhu (Head of the Department)</div>
                    <div className="text-[11px] text-amber-300">Department of CSE (Cyber Security &amp; IoT)</div>
                  </div>
                </div>

                <div className="py-2.5 px-4 bg-slate-950 rounded-lg text-center text-xs font-semibold text-slate-200 border border-slate-800">
                  Nandha Engineering College (Autonomous), Erode - 638 052
                </div>
              </div>

            </div>
          </div>

          {/* Cryptographic Attestation & Directive Seal */}
          <div className="p-4 sm:p-6 rounded-xl bg-slate-900 text-white border border-slate-800 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
                <span className="text-xs font-black uppercase tracking-wider text-emerald-400">
                  Official Governance Attestation
                </span>
              </div>
              <span className="font-mono text-[11px] text-slate-400 break-all">
                REF: NEC-PRIV-2026-CSE-IOT-AUTH
              </span>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              This directive certifies that the <strong className="text-white">Nandha LeetCode Tracker Platform</strong> operates under an uncompromising Zero-Trust architecture. We guarantee 100% data authenticity with an authentic student roster, zero stored passwords, zero synthetic records, and full compliance with the Google Play Store User Data Policy and DPDP Act 2023.
            </p>

            <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-slate-400">
              <span>Digitally Sealed &amp; Active for Academic Session 2026</span>
              <div className="font-semibold text-slate-300">
                Signed: Dr. S. Prabhu (HOD) &amp; Mr. S. Nanthish (Lead Platform Architect)
              </div>
            </div>
          </div>

        </div>
      )
    }
  ], []);

  return (
    <LegalDocumentLayout
      headerTitle="Privacy Directive & Data Governance"
      mobileSwitchLabel="Terms"
      mobileSwitchPath="/terms"
      heroBadges={[
        {
          label: 'Google Play Data Safety Certified',
          icon: ShieldCheck,
          className: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30',
        },
        {
          label: 'DPDP Act 2023 Aligned',
          className: 'bg-blue-500/20 text-blue-300 border border-blue-500/30',
        },
        {
          label: 'v3.2.0 Directive',
          className: 'bg-white/10 text-slate-300 border border-white/10',
        },
      ]}
      heroTitlePrimary="Enterprise Privacy &"
      heroTitleSecondary="Data Protection Directive"
      heroDescription="Official institutional statement detailing cryptographic data protection, zero-password federated authentication, and unconditional deletion rights governing the Nandha LeetCode Tracker Platform."
      heroMeta={[
        { icon: Clock, label: 'Effective Date', value: 'Academic Session 2026–27' },
        { icon: Building, label: 'Audited By', value: 'CSE (Cyber Security & IoT)' },
        { icon: Shield, label: 'Status', value: '100% Authentic Roster', valueClassName: 'text-emerald-400' },
      ]}
      highlights={[
        {
          icon: Key,
          iconBgClass: 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
          title: 'Zero Password Custody',
          description: 'Google OAuth 2.0 PKCE federated login. Passwords never touch our servers or databases.',
        },
        {
          icon: UserX,
          iconBgClass: 'bg-purple-500/10 text-purple-600 dark:text-purple-400',
          title: 'Zero Commercialization',
          description: 'Non-profit academic infrastructure. Zero advertising trackers or data brokers.',
        },
        {
          icon: Lock,
          iconBgClass: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
          title: 'Encrypted Storage',
          description: 'Protected at rest with isolated VPC boundaries, WAL caching, and encrypted snapshots.',
        },
        {
          icon: Trash2,
          iconBgClass: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
          title: 'Self-Serve Deletion',
          description: 'Instant in-app account erasure & telemetry purge meeting Google Play standards.',
        },
      ]}
      searchId="privacySearch"
      searchPlaceholder="Search privacy topics (e.g., 'deletion', 'OAuth', 'retention')..."
      indexTitle="Directive Index"
      sections={sections}
      defaultSectionId="collection"
      documentFooterPrefix="Nandha Engineering College Directive"
      zeroTrustTitle="Zero-Trust Infrastructure"
      zeroTrustDesc="Engineered with encrypted database storage and SQLite WAL isolated caching. Passwords are never ingested, and telemetry is authenticated via signed JWT tokens."
    />
  );
};
