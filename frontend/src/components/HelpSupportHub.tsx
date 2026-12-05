import React, { useMemo, useState } from 'react';
import {
  HelpCircle,
  Search,
  X,
  ChevronDown,
  ChevronRight,
  Mail,
  Copy,
  Check,
  Terminal,
  Lock,
  Fingerprint,
  FileBadge,
  GraduationCap,
  MapPin,
  ExternalLink,
} from 'lucide-react';
import { copyToClipboard } from '../utils/clipboard';
import { triggerHaptic } from '../utils/haptics';

type SupportCategory = 'all' | 'sync' | 'security' | 'id_card';

export interface HelpSupportHubProps {
  onNavigateTab: (tab: 'profile' | 'security' | 'privacy' | 'id_card', subSection?: 'links') => void;
  onNotifySuccess: (title: string, message?: string) => void;
  compact?: boolean;
}

const SUPPORT_EMAIL = 'nanthishvaran17@gmail.com';
const SUPPORT_OFFICE = 'Main Campus · Administrative Block A-102';

export const HelpSupportHub: React.FC<HelpSupportHubProps> = ({
  onNavigateTab,
  onNotifySuccess,
  compact = false,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<SupportCategory>('all');
  const [expandedId, setExpandedId] = useState<string | null>('sync-how');
  const [copiedEmail, setCopiedEmail] = useState(false);

  const quickShortcuts = useMemo(
    () => [
      {
        id: 'shortcut-sync',
        category: 'sync' as const,
        title: 'LeetCode Handle',
        desc: 'Update username & links',
        icon: Terminal,
        tone: 'bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400',
        onClick: () => onNavigateTab('profile', 'links'),
      },
      {
        id: 'shortcut-privacy',
        category: 'security' as const,
        title: 'Privacy Controls',
        desc: 'Manage phone visibility',
        icon: Lock,
        tone: 'bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400',
        onClick: () => onNavigateTab('privacy'),
      },
      {
        id: 'shortcut-security',
        category: 'security' as const,
        title: '2FA & Passkeys',
        desc: 'Face ID & authenticator',
        icon: Fingerprint,
        tone: 'bg-violet-50 dark:bg-violet-950/50 text-violet-600 dark:text-violet-400',
        onClick: () => onNavigateTab('security'),
      },
      {
        id: 'shortcut-idcard',
        category: 'id_card' as const,
        title: 'Digital ID Card',
        desc: 'Download 300 DPI badge',
        icon: FileBadge,
        tone: 'bg-cyan-50 dark:bg-cyan-950/50 text-cyan-600 dark:text-cyan-400',
        onClick: () => onNavigateTab('id_card'),
      },
    ],
    [onNavigateTab]
  );

  const faqs = useMemo(
    () => [
      {
        id: 'sync-how',
        category: 'sync' as const,
        q: 'How does automatic LeetCode stat syncing work?',
        a: 'Every 30 minutes, the portal syncs total solved problems, difficulty split, contest rating, and activity streaks from your linked public LeetCode username. Your LeetCode password is never required.',
        actionLabel: 'Check LeetCode Handle',
        actionIcon: Terminal,
        onAction: () => onNavigateTab('profile', 'links'),
      },
      {
        id: 'phone-privacy',
        category: 'security' as const,
        q: 'Who can see my mobile phone number?',
        a: 'By default, your phone number is hidden from students. Only you and authorized campus administrators (Principal / HOD) can view it unless you enable mentee visibility inside Privacy Settings.',
        actionLabel: 'Open Privacy Settings',
        actionIcon: Lock,
        onAction: () => onNavigateTab('privacy'),
      },
      {
        id: 'twofa-setup',
        category: 'security' as const,
        q: 'How do I turn on Face ID, Fingerprint, or 2-Factor Auth?',
        a: 'Go to Security & Login in Settings. You can add a device passkey (Fingerprint, Face ID, or Windows Hello) for 1-tap sign-in, or link Google Authenticator using a dynamic QR code.',
        actionLabel: 'Open Security & Login',
        actionIcon: Fingerprint,
        onAction: () => onNavigateTab('security'),
      },
      {
        id: 'id-card-print',
        category: 'id_card' as const,
        q: 'How do I download or print my institutional Digital ID Card?',
        a: 'Open the Digital ID Card tab in Settings. Pick a card theme, preview both Front & Back sides, and tap Download to save a print-ready 300 DPI PNG image.',
        actionLabel: 'Open Digital ID Card',
        actionIcon: FileBadge,
        onAction: () => onNavigateTab('id_card'),
      },
      {
        id: 'dept-correction',
        category: 'all' as const,
        q: 'How can I update my Name, Designation, or Department?',
        a: 'Official institutional records (Faculty ID, Designation, and Department) are synced from the college registrar roster. Email the Campus IT Helpdesk below with your correct details to get them updated.',
        actionLabel: 'Email Correction Request',
        actionIcon: Mail,
        onAction: () => {
          triggerHaptic('selection');
          window.open(`mailto:${SUPPORT_EMAIL}?subject=Designation%20%2F%20Department%20Correction%20Request`, '_system');
        },
      },
    ],
    [onNavigateTab]
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredShortcuts = useMemo(() => {
    return quickShortcuts.filter((s) => {
      if (activeCategory !== 'all' && s.category !== activeCategory) return false;
      if (!normalizedQuery) return true;
      return `${s.title} ${s.desc}`.toLowerCase().includes(normalizedQuery);
    });
  }, [quickShortcuts, activeCategory, normalizedQuery]);

  const filteredFaqs = useMemo(() => {
    return faqs.filter((f) => {
      if (activeCategory !== 'all' && f.category !== 'all' && f.category !== activeCategory) {
        return false;
      }
      if (!normalizedQuery) return true;
      return `${f.q} ${f.a} ${f.actionLabel}`.toLowerCase().includes(normalizedQuery);
    });
  }, [faqs, activeCategory, normalizedQuery]);

  const handleCopySupportEmail = async () => {
    const ok = await copyToClipboard(SUPPORT_EMAIL);
    if (ok) {
      setCopiedEmail(true);
      triggerHaptic('success');
      onNotifySuccess('Email Copied', SUPPORT_EMAIL);
      setTimeout(() => setCopiedEmail(false), 2000);
    }
  };

  const handleOpenMail = () => {
    triggerHaptic('selection');
    window.open(`mailto:${SUPPORT_EMAIL}?subject=Campus%20IT%20Support%20Request`, '_system');
  };

  return (
    <div className={compact ? 'space-y-4' : 'space-y-4 sm:space-y-5 animate-fade-in'}>
      {/* 1. Clean Hero Search & Category Bar */}
      <div className="bg-white dark:bg-navy-900 rounded-2xl p-4 sm:p-5 border border-slate-200/90 dark:border-navy-800 shadow-xs space-y-3.5">
        {!compact && (
          <div className="flex items-start sm:items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400 flex items-center justify-center shrink-0 border border-brand-200/60 dark:border-brand-800/60">
                <HelpCircle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white font-display">
                  How can we help you?
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Search guides, open settings directly, or contact Campus IT Support
                </p>
              </div>
            </div>

            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              <span>IT Desk Active</span>
            </span>
          </div>
        )}

        {/* Instant Search Input */}
        <div className="relative flex items-center">
          <Search className="w-4 h-4 text-slate-500 dark:text-slate-400 absolute left-3.5 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search help topics (e.g. LeetCode sync, 2FA, ID card, phone)..."
            className="w-full h-11 pl-10 pr-10 rounded-2xl border border-slate-200 dark:border-navy-700 bg-slate-50/80 dark:bg-navy-950/70 text-xs sm:text-[13px] font-medium text-slate-900 dark:text-white outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15 placeholder:text-slate-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="min-h-0 h-6 w-6 rounded-full absolute right-3 bg-slate-200/80 dark:bg-navy-800 text-slate-600 dark:text-slate-300 flex items-center justify-center hover:bg-slate-300 dark:hover:bg-navy-700 cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Category Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            { id: 'all', label: 'All Topics' },
            { id: 'sync', label: 'LeetCode Sync' },
            { id: 'security', label: 'Security & Privacy' },
            { id: 'id_card', label: 'Digital ID Card' },
          ] as const).map((cat) => {
            const isActive = activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setActiveCategory(cat.id);
                  triggerHaptic('selection');
                }}
                className={`min-h-0 h-7 px-3 rounded-full text-[11px] font-bold border transition-all cursor-pointer ${
                  isActive
                    ? 'bg-brand-600 text-white border-brand-600 shadow-2xs'
                    : 'bg-slate-50 dark:bg-navy-950/60 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-navy-800 hover:border-brand-400'
                }`}
              >
                {cat.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Quick Self-Serve Shortcuts */}
      {filteredShortcuts.length > 0 && (
        <div className="space-y-2">
          <div className="px-1 text-xs font-bold text-slate-700 dark:text-slate-300">
            Quick Shortcuts
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {filteredShortcuts.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    item.onClick();
                  }}
                  className="p-3.5 rounded-2xl border border-slate-200/90 dark:border-navy-800 bg-white dark:bg-navy-900 hover:border-brand-400 dark:hover:border-brand-500/60 transition-all text-left flex items-center justify-between gap-3 group cursor-pointer shadow-2xs active:scale-[0.98]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${item.tone}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-white group-hover:text-brand-600 dark:group-hover:text-brand-400 transition-colors">
                        {item.title}
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-300 font-medium">
                        {item.desc}
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-brand-600 group-hover:translate-x-0.5 transition-all shrink-0" />
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. Clear & Readable FAQ Guides */}
      <div className="bg-white dark:bg-navy-900 rounded-2xl p-4 sm:p-5 border border-slate-200/90 dark:border-navy-800 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
            Common Questions
          </h4>
          <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
            {filteredFaqs.length} {filteredFaqs.length === 1 ? 'guide' : 'guides'}
          </span>
        </div>

        {filteredFaqs.length > 0 ? (
          <div className="space-y-2">
            {filteredFaqs.map((faq) => {
              const isOpen = expandedId === faq.id;
              const ActionIcon = faq.actionIcon;
              return (
                <div
                  key={faq.id}
                  className={`rounded-2xl border transition-all overflow-hidden ${
                    isOpen
                      ? 'border-brand-200 dark:border-brand-800/70 bg-brand-50/25 dark:bg-brand-950/15'
                      : 'border-slate-200/80 dark:border-navy-800 bg-slate-50/50 dark:bg-navy-950/40'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setExpandedId(isOpen ? null : faq.id)}
                    className="w-full p-3.5 flex items-center justify-between text-left gap-3 cursor-pointer group select-none"
                  >
                    <span className="text-xs sm:text-[13px] font-bold text-slate-900 dark:text-white group-hover:text-brand-600 dark:group-hover:text-brand-400 transition-colors leading-snug">
                      {faq.q}
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0 transition-transform duration-200 ${
                        isOpen ? 'rotate-180 text-brand-600 dark:text-brand-400' : ''
                      }`}
                    />
                  </button>

                  {isOpen && (
                    <div className="px-3.5 pb-3.5 pt-1 space-y-3 border-t border-slate-200/60 dark:border-navy-800/70 animate-fade-in">
                      <p className="text-xs sm:text-[13px] text-slate-700 dark:text-slate-300 leading-relaxed pt-1.5">
                        {faq.a}
                      </p>
                      <button
                        type="button"
                        onClick={faq.onAction}
                        className="min-h-0 h-8 inline-flex items-center gap-1.5 px-3 rounded-xl text-xs font-bold bg-brand-50 dark:bg-brand-950/60 text-brand-700 dark:text-brand-300 border border-brand-200/80 dark:border-brand-800/60 hover:bg-brand-100 dark:hover:bg-brand-900/60 transition-all cursor-pointer active:scale-95"
                      >
                        <ActionIcon className="w-3.5 h-3.5" />
                        <span>{faq.actionLabel}</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="py-6 px-4 text-center rounded-2xl border border-dashed border-slate-200 dark:border-navy-800 space-y-2">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              No help topics match "{searchQuery}".
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setActiveCategory('all');
              }}
              className="min-h-0 h-8 px-3 rounded-xl bg-slate-100 dark:bg-navy-800 text-xs font-bold text-brand-600 dark:text-brand-400 cursor-pointer"
            >
              Show All Topics
            </button>
          </div>
        )}
      </div>

      {/* 4. Clean Campus IT Support Contact Card */}
      <div className="bg-white dark:bg-navy-900 rounded-2xl p-4 sm:p-5 border border-slate-200/90 dark:border-navy-800 shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <GraduationCap className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0" />
              <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                Need direct IT help?
              </span>
            </div>
            <div className="text-xs font-mono font-bold text-slate-800 dark:text-slate-200 break-all">
              {SUPPORT_EMAIL}
            </div>
            <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1">
              <MapPin className="w-3 h-3 shrink-0 text-slate-500" />
              <span>{SUPPORT_OFFICE}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopySupportEmail}
              className="flex-1 sm:flex-none h-10 px-3.5 rounded-xl border border-slate-200 dark:border-navy-700 bg-slate-50 dark:bg-navy-950 hover:bg-slate-100 dark:hover:bg-navy-800 text-slate-800 dark:text-slate-200 text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
            >
              {copiedEmail ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" />
                  <span>Copy Email</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleOpenMail}
              className="flex-1 sm:flex-none h-10 px-4 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 shadow-xs"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Email Desk</span>
              <ExternalLink className="w-3 h-3 opacity-80" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
