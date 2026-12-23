import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, Copy, Check,
  Layers, Printer, Search, Building
} from 'lucide-react';

export interface LegalSectionItem {
  id: string;
  number: string;
  title: string;
  shortTitle: string;
  icon: React.ElementType;
  badge: string;
  badgeGradient: string;
  summary: string;
  content: React.ReactNode;
}

export interface LegalHighlightItem {
  icon: React.ElementType;
  iconBgClass: string;
  title: string;
  description: string;
}

interface LegalDocumentLayoutProps {
  headerTitle: string;
  mobileSwitchLabel: string;
  mobileSwitchPath: '/privacy' | '/terms';
  heroBadges: { label: string; icon?: React.ElementType; className: string }[];
  heroTitlePrimary: string;
  heroTitleSecondary: string;
  heroDescription: string;
  heroMeta: { icon: React.ElementType; label: string; value: string; valueClassName?: string }[];
  highlights: LegalHighlightItem[];
  searchId: string;
  searchPlaceholder: string;
  indexTitle: string;
  sections: LegalSectionItem[];
  defaultSectionId: string;
  documentFooterPrefix: string;
  zeroTrustTitle: string;
  zeroTrustDesc: string;
}

export const LegalDocumentLayout: React.FC<LegalDocumentLayoutProps> = ({
  headerTitle,
  mobileSwitchLabel,
  mobileSwitchPath,
  heroBadges,
  heroTitlePrimary,
  heroTitleSecondary,
  heroDescription,
  heroMeta,
  highlights,
  searchId,
  searchPlaceholder,
  indexTitle,
  sections,
  defaultSectionId,
  documentFooterPrefix,
  zeroTrustTitle,
  zeroTrustDesc,
}) => {
  const [activeSection, setActiveSection] = useState<string>(defaultSectionId);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isCopied, setIsCopied] = useState(false);
  const [readingProgress, setReadingProgress] = useState(0);

  const sectionContentRef = useRef<HTMLElement | null>(null);
  const mobileChipRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    const handleScroll = () => {
      const totalHeight = document.documentElement.scrollHeight - window.innerHeight;
      if (totalHeight > 0) {
        const progress = Math.min(100, Math.max(0, (window.scrollY / totalHeight) * 100));
        setReadingProgress(Math.round(progress));
      }
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const filteredSections = useMemo(() => {
    if (!searchQuery.trim()) return sections;
    const q = searchQuery.toLowerCase();
    return sections.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.summary.toLowerCase().includes(q) ||
        s.shortTitle.toLowerCase().includes(q)
    );
  }, [sections, searchQuery]);

  useEffect(() => {
    if (filteredSections.length > 0 && !filteredSections.find((s) => s.id === activeSection)) {
      setActiveSection(filteredSections[0].id);
    }
  }, [filteredSections, activeSection]);

  // Keep active mobile tab pill centered in horizontal strip
  useEffect(() => {
    const chipEl = mobileChipRefs.current[activeSection];
    if (chipEl) {
      chipEl.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [activeSection]);

  const activeIndex = useMemo(() => {
    const idx = filteredSections.findIndex((s) => s.id === activeSection);
    return idx >= 0 ? idx : 0;
  }, [filteredSections, activeSection]);

  const activeData = filteredSections[activeIndex] || sections[0];
  const ActiveIcon = activeData.icon;

  const handleNavigateBack = () => {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      window.location.href = '/';
    }
  };

  const handleSwitchLegalPage = () => {
    window.history.pushState({ legalPage: mobileSwitchPath }, '', mobileSwitchPath);
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCopyLink = () => {
    navigator.clipboard.writeText(window.location.href);
    setIsCopied(true);
    setTimeout(() => setIsCopied(false), 2200);
  };

  const selectSection = (id: string, shouldScroll = false) => {
    setActiveSection(id);
    if (shouldScroll && sectionContentRef.current) {
      sectionContentRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const goToAdjacentSection = (delta: -1 | 1) => {
    if (filteredSections.length === 0) return;
    const nextIndex = (activeIndex + delta + filteredSections.length) % filteredSections.length;
    selectSection(filteredSections[nextIndex].id, true);
  };

  return (
    <div className="min-h-screen bg-[#f8fafc] dark:bg-[#0F1115] text-slate-900 dark:text-slate-100 font-sans selection:bg-brand-600 selection:text-white transition-colors duration-200 pb-[calc(2.5rem+env(safe-area-inset-bottom))] relative overflow-x-clip">
      {/* Reading Progress Top Bar */}
      <div className="fixed top-[env(safe-area-inset-top,0px)] left-0 right-0 h-0.5 sm:h-1 bg-slate-200 dark:bg-slate-900 z-50">
        <div
          className="h-full bg-brand-600 transition-all duration-150"
          style={{ width: `${readingProgress}%` }}
        />
      </div>

      {/* Institutional Top Navigation Header (Safe-Area Aware for Android & iOS) */}
      <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#111622]/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 pt-[env(safe-area-inset-top)]">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-14 sm:h-20 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2.5 sm:gap-4 min-w-0">
            <button
              type="button"
              onClick={handleNavigateBack}
              className="w-9 h-9 sm:w-10 sm:h-10 inline-flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#1B2130] dark:hover:bg-[#232A3B] text-slate-700 dark:text-slate-200 transition-colors shrink-0 active:scale-95"
              title="Return to platform"
              aria-label="Go back"
            >
              <ArrowLeft className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-brand-600 dark:text-brand-400 truncate">
                  Nandha Engineering College
                </span>
                <span className="hidden md:inline-block text-[11px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                  Trust Center
                </span>
              </div>
              <h1 className="text-xs sm:text-lg font-black text-slate-900 dark:text-white truncate tracking-tight">
                {headerTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSwitchLegalPage}
              className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#1B2130] dark:hover:bg-[#232A3B] text-slate-700 dark:text-slate-200 text-[11px] sm:text-xs font-bold transition-colors active:scale-95"
            >
              <span>{mobileSwitchLabel}</span>
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#1B2130] dark:hover:bg-[#232A3B] text-slate-700 dark:text-slate-200 text-xs font-bold transition-colors"
              title="Print official document"
            >
              <Printer className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              <span>Print / PDF</span>
            </button>

            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl bg-brand-50 dark:bg-brand-950/50 hover:bg-brand-100 dark:hover:bg-brand-900/50 text-brand-700 dark:text-brand-300 text-[11px] sm:text-xs font-bold transition-colors border border-brand-200/60 dark:border-brand-800/60 active:scale-95"
            >
              {isCopied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{isCopied ? 'Copied' : 'Share'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile & Tablet Sticky Section Chip Strip */}
      {filteredSections.length > 0 && (
        <div className="lg:hidden sticky top-[calc(3.5rem+env(safe-area-inset-top))] sm:top-[calc(5rem+env(safe-area-inset-top))] z-30 bg-white/95 dark:bg-[#111622]/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar px-3 sm:px-6 py-2">
            {filteredSections.map((s) => {
              const isActive = activeSection === s.id;
              return (
                <button
                  key={s.id}
                  ref={(el) => { mobileChipRefs.current[s.id] = el; }}
                  type="button"
                  onClick={() => selectSection(s.id, true)}
                  className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold transition-colors whitespace-nowrap active:scale-95 ${
                    isActive
                      ? 'bg-brand-600 text-white shadow-sm'
                      : 'bg-slate-100 dark:bg-[#1B2130] text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700/60'
                  }`}
                >
                  <span className={`font-mono text-[10px] ${isActive ? 'text-white/80' : 'text-slate-400'}`}>
                    {s.number}
                  </span>
                  <span>{s.shortTitle}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Main Container */}
      <main className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-4 sm:pt-10 relative z-10">
        {/* Hero Banner */}
        <div className="relative rounded-2xl sm:rounded-3xl bg-[#111622] text-white p-5 sm:p-8 lg:p-10 border border-white/[0.08] shadow-sm overflow-hidden mb-5 sm:mb-8">
          <div className="relative z-10 max-w-3xl space-y-3 sm:space-y-4">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              {heroBadges.map((b, i) => {
                const BadgeIcon = b.icon;
                return (
                  <span key={i} className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] sm:text-[11px] font-bold uppercase tracking-wider ${b.className}`}>
                    {BadgeIcon && <BadgeIcon className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />}
                    <span>{b.label}</span>
                  </span>
                );
              })}
            </div>

            <h2 className="text-xl sm:text-3xl lg:text-4xl font-black text-white tracking-tight leading-snug">
              {heroTitlePrimary} <br className="hidden sm:block" />
              <span className="text-slate-300 font-bold">{heroTitleSecondary}</span>
            </h2>

            <p className="text-xs sm:text-base text-slate-300 font-medium leading-relaxed">
              {heroDescription}
            </p>

            <div className="pt-1 flex flex-wrap items-center gap-y-2 gap-x-4 sm:gap-x-6 text-[11px] sm:text-xs text-slate-300 font-medium">
              {heroMeta.map((m, i) => {
                const MetaIcon = m.icon;
                return (
                  <div key={i} className="flex items-center gap-1.5">
                    <MetaIcon className={`w-3.5 h-3.5 shrink-0 ${m.valueClassName ? 'text-emerald-400' : 'text-slate-400'}`} />
                    <span>
                      {m.label}: <strong className={m.valueClassName || 'text-white'}>{m.value}</strong>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Executive Highlights Grid (2x2 on Mobile, 4 cols on Desktop) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4 mb-5 sm:mb-8">
          {highlights.map((h, i) => {
            const HIcon = h.icon;
            return (
              <div
                key={i}
                className="p-3.5 sm:p-5 rounded-xl sm:rounded-2xl bg-white dark:bg-[#16191F] border border-slate-200 dark:border-slate-800 shadow-xs space-y-2"
              >
                <div className={`p-2 rounded-lg w-fit ${h.iconBgClass}`}>
                  <HIcon className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <h3 className="font-bold text-slate-900 dark:text-white text-xs sm:text-sm leading-snug">
                  {h.title}
                </h3>
                <p className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {h.description}
                </p>
              </div>
            );
          })}
        </div>

        {/* Live Filter / Search Bar */}
        <div className="mb-5 sm:mb-7 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-3">
          <div className="relative flex-1 sm:max-w-lg">
            <label htmlFor={searchId} className="sr-only">{searchPlaceholder}</label>
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id={searchId}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full h-10 sm:h-11 pl-10 pr-16 rounded-xl bg-white dark:bg-[#16191F] border border-slate-200 dark:border-slate-800 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 font-semibold cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          <div className="text-[11px] sm:text-xs font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1.5 self-end sm:self-auto">
            <span>
              {filteredSections.length === sections.length
                ? `${sections.length} policy sections`
                : `Showing ${filteredSections.length} of ${sections.length} sections`}
            </span>
          </div>
        </div>

        {/* Layout Grid: Desktop Sidebar Index + Responsive Section Content */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          {/* Desktop Left Sidebar */}
          <nav className="hidden lg:block lg:col-span-4 min-w-0 space-y-4 lg:sticky lg:top-28">
            <div className="bg-white dark:bg-[#16191F] rounded-2xl border border-slate-200 dark:border-slate-800 p-2 shadow-xs">
              <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-2">
                  <Layers className="w-4 h-4 text-brand-500" />
                  {indexTitle}
                </span>
                <span className="text-[11px] font-bold text-brand-600 dark:text-brand-400">
                  {filteredSections.length} Active
                </span>
              </div>

              <div className="p-1.5 space-y-1">
                {filteredSections.map((s) => {
                  const Icon = s.icon;
                  const isActive = activeSection === s.id;
                  return (
                    <button
                      type="button"
                      key={s.id}
                      onClick={() => selectSection(s.id, false)}
                      className={`relative w-full text-left px-3.5 py-3 rounded-lg transition-colors duration-150 flex items-center justify-between cursor-pointer ${
                        isActive
                          ? 'bg-brand-600 text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#1F242E]'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className={`text-xs font-mono font-bold shrink-0 ${isActive ? 'text-white/80' : 'text-slate-400'}`}>
                          {s.number}
                        </span>
                        <div className={`p-1.5 rounded-lg shrink-0 ${isActive ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-[#1F242E] text-slate-500 dark:text-slate-400'}`}>
                          <Icon className="w-3.5 h-3.5" />
                        </div>
                        <span className="font-semibold text-xs sm:text-sm truncate">
                          {s.shortTitle}
                        </span>
                      </div>
                      <ChevronRight className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-white' : 'opacity-40'}`} />
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-[#111622] text-white border border-slate-800 space-y-2">
              <div className="flex items-center gap-2 text-brand-400 font-bold text-xs uppercase tracking-wider">
                <span>{zeroTrustTitle}</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed font-medium">
                {zeroTrustDesc}
              </p>
            </div>
          </nav>

          {/* Main Section Content Card */}
          <section
            ref={sectionContentRef}
            className="lg:col-span-8 min-w-0 scroll-mt-[7.5rem] sm:scroll-mt-32"
          >
            {filteredSections.length === 0 ? (
              <div className="bg-white dark:bg-[#16191F] rounded-2xl border border-slate-200 dark:border-slate-800 p-8 text-center space-y-3">
                <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
                  No sections matched &ldquo;{searchQuery}&rdquo;
                </p>
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition-colors"
                >
                  Show All Sections
                </button>
              </div>
            ) : (
              <div
                key={activeData.id}
                className="bg-white dark:bg-[#16191F] rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-7 space-y-5 sm:space-y-6"
              >
                {/* Section Header */}
                <div className="pb-4 sm:pb-5 border-b border-slate-100 dark:border-slate-800 flex items-start gap-3 sm:gap-4">
                  <div className={`p-2.5 sm:p-3.5 rounded-xl sm:rounded-2xl bg-gradient-to-br ${activeData.badgeGradient} shrink-0 shadow-sm`}>
                    <ActiveIcon className="w-5 h-5 sm:w-6 sm:h-6 text-white" />
                  </div>
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-[11px] sm:text-xs font-mono font-bold text-brand-600 dark:text-brand-400">
                        SECTION {activeData.number}
                      </span>
                      <span className="text-[11px] sm:text-xs font-bold text-slate-500 dark:text-slate-400">
                        {activeData.badge}
                      </span>
                    </div>
                    <h3 className="text-lg sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight leading-snug break-words">
                      {activeData.title}
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-medium leading-relaxed">
                      {activeData.summary}
                    </p>
                  </div>
                </div>

                {/* Section Body */}
                <div className="pt-1 min-w-0 break-words">
                  {activeData.content}
                </div>

                {/* Section Footer Navigation (Prev + Next) */}
                <div className="pt-4 sm:pt-5 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 font-medium">
                    {documentFooterPrefix} — Section {activeData.number} of {sections.length}
                  </div>
                  <div className="flex items-center justify-between sm:justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => goToAdjacentSection(-1)}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-[#1F242E] dark:hover:bg-[#272E3B] text-slate-700 dark:text-slate-200 text-xs font-bold transition-colors active:scale-95"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Previous</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => goToAdjacentSection(1)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition-colors active:scale-95"
                    >
                      <span>Next Section</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Institutional Seal Footer Card */}
        <div className="mt-10 sm:mt-14 p-5 sm:p-8 rounded-2xl sm:rounded-3xl bg-white dark:bg-[#16191F] border border-slate-200 dark:border-slate-800 text-center space-y-3 sm:space-y-4">
          <div className="w-12 h-12 sm:w-14 sm:h-14 mx-auto rounded-2xl bg-brand-600/10 text-brand-600 dark:text-brand-400 flex items-center justify-center font-black">
            <Building className="w-6 h-6 sm:w-7 sm:h-7" />
          </div>
          <div>
            <h4 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
              Nandha Engineering College (Autonomous)
            </h4>
            <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xl mx-auto leading-relaxed">
              Affiliated to Anna University - Accredited by NAAC with &apos;A&apos; Grade &amp; NBA - Erode - 638 052, Tamil Nadu, India.
              Governed under the Department of Computer Science and Engineering (Cyber Security &amp; IoT).
            </p>
          </div>
          <div className="pt-1 grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap lg:justify-center gap-x-5 gap-y-1.5 text-[11px] sm:text-xs font-semibold text-slate-600 dark:text-slate-400">
            <span>Faculty Advisor: <strong className="text-slate-900 dark:text-slate-200">Dr. S. Prabhu</strong></span>
            <span>Lead Architect: <strong className="text-slate-900 dark:text-slate-200">Mr. S. Nanthish</strong></span>
            <span>Security Lead: <strong className="text-slate-900 dark:text-slate-200">Mr. Mohammed Affan J A</strong></span>
            <span>QA &amp; Testing Lead: <strong className="text-slate-900 dark:text-slate-200">Mr. B. Kavin</strong></span>
          </div>
        </div>
      </main>
    </div>
  );
};
