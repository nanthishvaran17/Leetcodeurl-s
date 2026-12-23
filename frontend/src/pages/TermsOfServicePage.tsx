import React, { useState, useMemo } from 'react';
import {
  Shield, Mail, Code, Cpu, Key, Scale, Award, Sparkles, Server, Clock,
  Building, FileSignature, BookOpen, AlertCircle, Ban, Gavel, ShieldCheck,
  Activity, RefreshCw
} from 'lucide-react';
import { LegalDocumentLayout, LegalSectionItem } from '../components/LegalDocumentLayout';

export interface TeamMember {
  name: string;
  role: string;
  badge: string;
  badgeGradient: string;
  image: string;
  initials: string;
  desc: string;
  email?: string;
  isAdvisor?: boolean;
  isLead?: boolean;
  borderColor: string;
  glowColor: string;
  department: string;
}

export const teamMembers: TeamMember[] = [
  {
    name: "Dr. S. Prabhu",
    role: "Head of the Department & Faculty Advisor",
    badge: "Faculty Advisor",
    badgeGradient: "from-amber-500 via-yellow-500 to-amber-600 text-white shadow-amber-500/40",
    image: "/team/hod_dr_s_prabhu.png",
    initials: "SP",
    desc: "Department Leadership, Institutional Governance & Academic Direction",
    department: "CSE (Cyber Security & IoT)",
    isAdvisor: true,
    borderColor: "border-amber-500/50 dark:border-amber-400/50",
    glowColor: "shadow-amber-500/20"
  },
  {
    name: "Mr. Mohammed Affan J A",
    role: "Security & Forensic Anti-Cheat Lead",
    badge: "Security Head",
    badgeGradient: "from-cyan-600 via-teal-500 to-blue-600 text-white shadow-cyan-500/30",
    image: "/team/security_head_affan.jpg",
    initials: "MA",
    desc: "Forensic Contest Verification, Sentinel Guard & Auth Security Architecture",
    department: "CSE (Cyber Security)",
    borderColor: "border-cyan-500/40 dark:border-cyan-400/40",
    glowColor: "shadow-cyan-500/20"
  },
  {
    name: "Mr. S. Nanthish",
    role: "Lead Platform Engineer & Full-Stack Architect",
    badge: "Lead Developer",
    badgeGradient: "from-brand-600 to-brand-700 text-white",
    image: "/team/lead_dev_nanthish_s.jpg",
    initials: "NS",
    desc: "Core Platform Architecture, Real-Time Telemetry Engine & Contest Engine",
    department: "CSE (Cyber Security)",
    isLead: true,
    borderColor: "border-brand-500/60 dark:border-brand-400/60",
    glowColor: ""
  },
  {
    name: "Mr. B. Kavin",
    role: "Quality Assurance & Testing Lead",
    badge: "Testing Head",
    badgeGradient: "from-slate-700 to-slate-800 text-white",
    image: "/team/testing_head_kavin_b.png",
    initials: "KB",
    desc: "End-to-End System Testing, Contest Reconciliation & Stress Benchmarking",
    department: "CSE (Cyber Security)",
    borderColor: "border-slate-500/40 dark:border-slate-400/40",
    glowColor: ""
  }
];

export const TeamAvatar: React.FC<{ member: TeamMember; size?: 'sm' | 'md' | 'lg' }> = ({ member, size = 'md' }) => {
  const [imgError, setImgError] = useState(false);

  const sizeClasses = {
    sm: "w-12 h-12 text-sm",
    md: "w-16 h-16 sm:w-20 sm:h-20 text-lg sm:text-xl",
    lg: "w-20 h-20 sm:w-24 sm:h-24 text-xl sm:text-2xl"
  }[size];

  return (
    <div className={`relative ${sizeClasses} rounded-2xl overflow-hidden shrink-0 border-2 ${member.borderColor} ${member.glowColor} shadow-md bg-slate-900 flex items-center justify-center font-black text-white group`}>
      {!imgError ? (
        <img
          src={member.image}
          alt={member.name}
          onError={() => setImgError(true)}
          className="w-full h-full object-cover object-top transition-transform duration-500 group-hover:scale-105"
        />
      ) : (
        <div className={`w-full h-full flex flex-col items-center justify-center bg-gradient-to-br ${member.isAdvisor
          ? 'from-amber-600 to-yellow-800'
          : member.isLead
            ? 'from-blue-600 to-indigo-900'
            : member.badge.includes('Security')
              ? 'from-cyan-700 to-slate-900'
              : 'from-brand-700 to-slate-900'
          } font-black text-white tracking-wider`}>
          <span>{member.initials}</span>
        </div>
      )}
    </div>
  );
};

export const TermsOfServicePage: React.FC = () => {
  const sections: LegalSectionItem[] = useMemo(() => [
    {
      id: 'acceptance',
      number: '01',
      title: 'Acceptance of Terms & Binding Agreement',
      shortTitle: 'Acceptance & Agreement',
      icon: FileSignature,
      badge: 'Mandatory Consent',
      badgeGradient: 'from-blue-600 via-indigo-600 to-cyan-500 text-white shadow-blue-500/25',
      summary: 'Binding operational conditions, institutional jurisdiction, and mandatory Google OAuth consent.',
      content: (
        <div className="space-y-6">
          <p className="text-slate-700 dark:text-slate-300 leading-relaxed text-sm sm:text-base">
            By authenticating into, browsing, or utilizing the <strong className="text-slate-900 dark:text-white font-bold">Nandha LeetCode Tracker Platform</strong> via institutional Google OAuth, you explicitly enter into a legally binding operational agreement governed under the authority of <strong className="text-slate-900 dark:text-white font-bold">Nandha Engineering College (Autonomous)</strong>.
          </p>

          <div className="p-4 sm:p-5 rounded-2xl bg-amber-500/10 border-2 border-amber-500/30 text-amber-900 dark:text-amber-200 text-xs sm:text-sm font-bold flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-extrabold uppercase tracking-wider text-[11px] text-amber-700 dark:text-amber-400">
                Institutional Condition of Use
              </div>
              <p className="leading-relaxed">
                If you do not agree to these terms, you must immediately revoke your Google OAuth authorization and cease access to the platform. Continued utilization constitutes unreserved acceptance of all operational and academic conduct directives.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4 pt-1">
            <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="p-2 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 w-fit">
                <Building className="w-4 h-4" />
              </div>
              <h4 className="font-bold text-slate-900 dark:text-white text-sm">Autonomous Collegiate Jurisdiction</h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                These terms operate in full concordance with the statutory regulations, examination directives, and disciplinary codes of Nandha Engineering College.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="p-2 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 w-fit">
                <Scale className="w-4 h-4" />
              </div>
              <h4 className="font-bold text-slate-900 dark:text-white text-sm">Severability &amp; Continuance</h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                If any provision of this agreement is deemed unenforceable by legal or academic authorities, all remaining clauses shall remain in full force and effect.
              </p>
            </div>
          </div>
        </div>
      )
    },
    {
      id: 'purpose',
      number: '02',
      title: 'Platform Scope, Educational Mission & Usage Limits',
      shortTitle: 'Scope & Usage',
      icon: BookOpen,
      badge: 'Academic Hub',
      badgeGradient: 'bg-brand-600 text-white',
      summary: 'Educational skill benchmarking, placement evaluation, and strict non-commercialization.',
      content: (
        <div className="space-y-6">
          <p className="text-slate-700 dark:text-slate-300 leading-relaxed text-sm sm:text-base">
            The platform functions as an <strong className="text-slate-900 dark:text-white font-bold">Institutional Analytics & Coding Intelligence Hub</strong>. It aggregates public LeetCode problem-solving metrics, computes real-time department leaderboards, and tracks student progress for academic growth.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 space-y-1.5">
              <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider">
                Authorized Cohort
              </span>
              <h4 className="font-bold text-slate-900 dark:text-white text-sm">Designated Stakeholders</h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Platform access is reserved strictly for enrolled students, faculty mentors, department heads, and placement officers of Nandha Engineering College.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 space-y-1.5">
              <span className="text-[11px] font-bold text-purple-600 dark:text-purple-400 uppercase tracking-wider">
                Placement &amp; Training
              </span>
              <h4 className="font-bold text-slate-900 dark:text-white text-sm">Career Readiness Profiling</h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Performance data assists placement officers in assessing industry readiness and presenting verified candidate metrics to recruiting organizations.
              </p>
            </div>
          </div>

          {/* Strict Non-Commercial Box */}
          <div className="p-4 sm:p-5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-900 dark:text-rose-200 text-xs sm:text-sm font-medium space-y-1">
            <div className="font-black text-rose-600 dark:text-rose-400 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
              <Ban className="w-4 h-4" />
              <span>Strict Prohibition on Scraping & Commercial Exploitation</span>
            </div>
            <p className="leading-relaxed">
              Automated scraping, bulk data harvesting, unauthorized reverse-engineering, or commercial exploitation of student rankings or platform algorithms is strictly prohibited.
            </p>
          </div>
        </div>
      )
    },
    {
      id: 'integrity',
      number: '03',
      title: 'Academic Conduct, Contest Integrity & Sentinel Guard',
      shortTitle: 'Academic Integrity',
      icon: ShieldCheck,
      badge: 'Sentinel Guard Enforced',
      badgeGradient: 'from-emerald-600 via-teal-600 to-cyan-500 text-white shadow-emerald-500/25',
      summary: 'Strict anti-cheat protocols, submission hashing, and academic disciplinary escalation.',
      content: (
        <div className="space-y-6">
          <p className="text-slate-700 dark:text-slate-300 leading-relaxed text-sm sm:text-base">
            Every user is mandated to link their authentic personal LeetCode handle. The platform utilizes an automated <strong className="text-slate-900 dark:text-white font-bold">Contest Integrity Engine & Sentinel Guard</strong> to verify submission authenticity during weekly contests and live sessions.
          </p>

          {/* 3 Pillars of Prohibited Conduct */}
          <div className="space-y-3">
            {[
              {
                rule: "Identity Masquerading & Fake Handles",
                desc: "Linking someone else's LeetCode account, registering synthetic dummy handles, or claiming problem statistics not authored by the student.",
                tag: "Zero Tolerance"
              },
              {
                rule: "Automated Script Solvers & Plagiarized Code",
                desc: "Employing submission bots, automated headless browser scripts, AI code injectors, or submitting copied code during timed Sunday contests.",
                tag: "Forensically Monitored"
              },
              {
                rule: "Disciplinary Escalation to Academic Council",
                desc: "Flagged violations are immediately reported to the respective Department HOD and the Academic Disciplinary Cell for formal inquiry.",
                tag: "Disciplinary Recourse"
              }
            ].map((item, idx) => (
              <div key={idx} className="p-4 rounded-xl bg-slate-50/70 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <h4 className="font-bold text-slate-900 dark:text-white text-sm">{item.rule}</h4>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{item.desc}</p>
                </div>
                <span className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 shrink-0 w-fit self-start sm:self-auto">
                  {item.tag}
                </span>
              </div>
            ))}
          </div>

          <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/50 flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed font-medium">
              <strong className="text-emerald-700 dark:text-emerald-300">Forensic Contest Verification:</strong> Submission solve timestamps are cross-referenced with official LeetCode GraphQL audit trails. Any temporal discrepancy results in instantaneous leaderboard score revocation.
            </div>
          </div>
        </div>
      )
    },
    {
      id: 'availability',
      number: '04',
      title: 'Service Availability, API Sync Quotas & Maintenance',
      shortTitle: 'Service Availability',
      icon: RefreshCw,
      badge: 'Infrastructure Operations',
      badgeGradient: 'bg-brand-600 text-white',
      summary: 'Dynamic synchronization frequency, rate limit handling, and scheduled maintenance.',
      content: (
        <div className="space-y-6">
          <p className="text-slate-700 dark:text-slate-300 leading-relaxed text-sm sm:text-base">
            While we strive for 99.9% uptime, platform services depend on upstream cloud infrastructure, serverless clusters, and external LeetCode endpoints:
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 sm:gap-4">
            <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="p-2 rounded-lg bg-brand-500/10 text-brand-600 dark:text-brand-400 w-fit">
                <Activity className="w-4 h-4" />
              </div>
              <h4 className="font-bold text-slate-900 dark:text-white text-sm">Dynamic Sync Cycles</h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Background scraping frequencies adapt dynamically to prevent LeetCode API throttling and maintain database health.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="p-2 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 w-fit">
                <Clock className="w-4 h-4" />
              </div>
              <h4 className="font-bold text-slate-900 dark:text-white text-sm">Maintenance Windows</h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Periodic system upgrades and schema migrations may temporarily pause live leaderboard recalculations with prior notification.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-slate-50/70 dark:bg-[#111622] border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="p-2 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 w-fit">
                <Server className="w-4 h-4" />
              </div>
              <h4 className="font-bold text-slate-900 dark:text-white text-sm">High-Speed Caching</h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                SQLite WAL caching layers sustain uninterrupted contest viewability even during peak Sunday traffic spikes.
              </p>
            </div>
          </div>
        </div>
      )
    },
    {
      id: 'ip',
      number: '05',
      title: 'Intellectual Property & Core Architecture Directorate',
      shortTitle: 'Governance & Team',
      icon: Cpu,
      badge: 'Institutional Council',
      badgeGradient: 'bg-brand-600 text-white',
      summary: 'Institutional ownership, faculty leadership, and core engineering authorship.',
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
              The platform architecture, real-time sync engines, neural telemetry, and security algorithms were engineered and deployed under institutional governance at <strong className="text-slate-900 dark:text-white font-bold">Nandha Engineering College (Autonomous)</strong>.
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

          {/* Core Engineering Trio - Corporate Security Directorate Style (Nanthish FIRST!) */}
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
              <div className="p-5 rounded-2xl bg-white dark:bg-[#111622] border border-slate-200/90 dark:border-white/[0.1] shadow-xs hover:shadow-md hover:-translate-y-0.5 transition-all duration-200 flex flex-col justify-between gap-4 relative overflow-hidden group">

                <div className="space-y-3 relative z-10">
                  <div className="flex items-center justify-between gap-2">
                    <TeamAvatar member={teamMembers[2]} size="sm" />
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider bg-brand-600 text-white">
                      Lead Developer
                    </span>
                  </div>

                  <div>
                    <h5 className="font-black text-slate-900 dark:text-white text-base group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                      {teamMembers[2].name}
                    </h5>
                    <p className="text-xs font-bold text-indigo-600 dark:text-indigo-400 mt-0.5">
                      Lead Platform Engineer & Full-Stack Architect
                    </p>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed font-medium">
                    Core Platform Architecture, Real-Time Telemetry Engine, Neon Lakebase synchronization, and zero-trust data pipeline.
                  </p>

                  <div className="space-y-1.5 pt-1 text-[11px] text-slate-600 dark:text-slate-300 font-medium">
                    <div className="flex items-center gap-1.5">
                      <span>Distributed Telemetry Engine</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span>Neon PostgreSQL Architecture</span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400 relative z-10">
                  <span>{teamMembers[2].department}</span>
                  <a
                    href="mailto:nanthishvaran17@gmail.com"
                    className="text-brand-600 dark:text-brand-400 font-bold hover:underline inline-flex items-center gap-1"
                  >
                    <Mail className="w-3 h-3" />
                    <span>Contact</span>
                  </a>
                </div>
              </div>

              {/* Member 2: Security Head (Mr. Mohammed Affan J A) - Second! */}
              <div className="p-5 rounded-2xl bg-white dark:bg-[#111622] border border-slate-200/90 dark:border-white/[0.08] shadow-xs hover:shadow-md hover:-translate-y-0.5 transition-all duration-200 flex flex-col justify-between gap-4 relative overflow-hidden group">

                <div className="space-y-3 relative z-10">
                  <div className="flex items-center justify-between gap-2">
                    <TeamAvatar member={teamMembers[1]} size="sm" />
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-gradient-to-r from-cyan-600 to-blue-600 text-white shadow-sm">
                      Security Head
                    </span>
                  </div>

                  <div>
                    <h5 className="font-black text-slate-900 dark:text-white text-base group-hover:text-cyan-600 dark:group-hover:text-cyan-400 transition-colors">
                      {teamMembers[1].name}
                    </h5>
                    <p className="text-xs font-bold text-cyan-600 dark:text-cyan-400 mt-0.5">
                      Security & Forensic Anti-Cheat Lead
                    </p>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed font-medium">
                    Architect of Sentinel Guard, forensic anti-cheat verification, and OAuth token security protocols protecting contest integrity.
                  </p>

                  <div className="space-y-1.5 pt-1 text-[11px] text-slate-600 dark:text-slate-300 font-medium">
                    <div className="flex items-center gap-1.5">
                      <span>Sentinel Anti-Cheat Engine</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span>Forensic Solve Hashing</span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400 relative z-10">
                  {teamMembers[1].department}
                </div>
              </div>

              {/* Member 3: Testing Head (Mr. B. Kavin) - Third! */}
              <div className="p-5 rounded-2xl bg-white dark:bg-[#111622] border border-slate-200/90 dark:border-white/[0.08] shadow-xs hover:shadow-md hover:-translate-y-0.5 transition-all duration-200 flex flex-col justify-between gap-4 relative overflow-hidden group">

                <div className="space-y-3 relative z-10">
                  <div className="flex items-center justify-between gap-2">
                    <TeamAvatar member={teamMembers[3]} size="sm" />
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider bg-slate-700 text-white">
                      Testing Head
                    </span>
                  </div>

                  <div>
                    <h5 className="font-bold text-slate-900 dark:text-white text-base">
                      {teamMembers[3].name}
                    </h5>
                    <p className="text-xs font-bold text-brand-600 dark:text-brand-400 mt-0.5">
                      Quality Assurance & Testing Lead
                    </p>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed font-medium">
                    End-to-End System Testing, contest stress benchmarking, load reconciliation, and automated regression validation suites.
                  </p>

                  <div className="space-y-1.5 pt-1 text-[11px] text-slate-600 dark:text-slate-300 font-medium">
                    <div className="flex items-center gap-1.5">
                      <span>Contest Stress Benchmarking</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span>End-to-End Regression Audits</span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400 relative z-10">
                  {teamMembers[3].department}
                </div>
              </div>

            </div>
          </div>
        </div>
      )
    },
    {
      id: 'contact',
      number: '06',
      title: 'Governance & Operational Escalation Desks',
      shortTitle: 'Escalation Desks',
      icon: Mail,
      badge: 'Official Desks',
      badgeGradient: 'from-rose-600 via-orange-500 to-amber-500 text-white shadow-rose-500/25',
      summary: 'Direct support channels for handle corrections, security reports, and technical escalations.',
      content: (
        <div className="space-y-6">
          <p className="text-slate-700 dark:text-slate-300 leading-relaxed text-sm sm:text-base">
            For operational inquiries, LeetCode handle corrections, contest escalations, or security reports, reach out directly to the designated official desks:
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">

            {/* Technical Desk */}
            <div className="p-5 sm:p-6 rounded-xl bg-slate-900 text-white border border-slate-800 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-lg bg-brand-600/20 text-brand-400 border border-brand-500/30 shrink-0">
                    <Code className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-brand-400">
                      Primary Engineering Desk
                    </span>
                    <h5 className="font-bold text-white text-base">Technical &amp; Platform Architecture</h5>
                  </div>
                </div>

                <p className="text-xs text-slate-300 leading-relaxed">
                  Direct technical escalation for handle corrections, contest synchronization verifications, and system bugs.
                </p>

                <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-xs space-y-1">
                  <div className="text-slate-400">Lead Platform Engineer:</div>
                  <div className="font-bold text-white">Mr. S. Nanthish (Lead Platform Architect)</div>
                  <div className="text-[11px] text-emerald-400">SLA Response Window: Within 24 Hours</div>
                </div>
              </div>

              <a
                href="mailto:nanthishvaran17@gmail.com?subject=[Terms%20Operational%20Escalation]"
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
                  Academic conduct appeals, anti-cheat dispute escalation, and formal collegiate inquiries.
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
      )
    }
  ], []);

  return (
    <LegalDocumentLayout
      headerTitle="Terms of Service & Operational Framework"
      mobileSwitchLabel="Privacy"
      mobileSwitchPath="/privacy"
      heroBadges={[
        {
          label: 'Institutional Code of Conduct Enforced',
          icon: ShieldCheck,
          className: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30',
        },
        {
          label: 'Autonomous Academic Framework',
          className: 'bg-blue-500/20 text-blue-300 border border-blue-500/30',
        },
        {
          label: 'v3.2.0 Directive',
          className: 'bg-white/10 text-slate-300 border border-white/10',
        },
      ]}
      heroTitlePrimary="Terms of Service &"
      heroTitleSecondary="Operational Framework"
      heroDescription="Official institutional agreement establishing operational guidelines, contest integrity mandates, and zero-trust academic conduct policies for the Nandha LeetCode Tracker Platform."
      heroMeta={[
        { icon: Clock, label: 'Effective Date', value: 'Academic Session 2026–27' },
        { icon: Building, label: 'Audited By', value: 'CSE (Cyber Security & IoT)' },
        { icon: Shield, label: 'Status', value: '100% Authentic Roster', valueClassName: 'text-emerald-400' },
      ]}
      highlights={[
        {
          icon: Key,
          iconBgClass: 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
          title: 'Authentic Identity 1:1',
          description: 'Profiles map directly to verified college register numbers. Synthetic accounts are prohibited.',
        },
        {
          icon: ShieldCheck,
          iconBgClass: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
          title: 'Sentinel Anti-Cheat',
          description: 'Automated submission verification. Bots or code plagiarism trigger disqualification.',
        },
        {
          icon: Building,
          iconBgClass: 'bg-purple-500/10 text-purple-600 dark:text-purple-400',
          title: 'Institutional IP',
          description: 'Telemetry, ranking algorithms, and contest engines belong to Nandha Engineering College.',
        },
        {
          icon: Gavel,
          iconBgClass: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
          title: 'Academic Recourse',
          description: 'Direct escalation paths to the Department Head and Academic Disciplinary Cell.',
        },
      ]}
      searchId="termsSearch"
      searchPlaceholder="Search terms clauses (e.g., 'anti-cheat', 'OAuth', 'HOD')..."
      indexTitle="Terms Index"
      sections={sections}
      defaultSectionId="acceptance"
      documentFooterPrefix="Nandha Engineering College Directive"
      zeroTrustTitle="Zero-Trust Framework"
      zeroTrustDesc="Platform telemetry is protected by encrypted storage at rest. We never store passwords or synthetic user records."
    />
  );
};
