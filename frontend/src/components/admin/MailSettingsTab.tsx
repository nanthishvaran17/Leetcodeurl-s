import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Mail,
  Search,
  Eye,
  Send,
  RotateCcw,
  Save,
  CheckCircle2,
  Settings2,
  Lock,
  Loader2,
  Tag,
  FileText,
  X,
  ChevronRight,
  SlidersHorizontal,
  Edit3,
  Image as ImageIcon,
  Plus,
} from 'lucide-react';
import api from '../../services/api';
import { useNotification } from '../../context/NotificationContext';
import { useAuth } from '../../context/AuthContext';
import { GlobalModalBackdrop } from '../GlobalModalBackdrop';
import { SwipeHandle } from '../SwipeHandle';
import { useEscapeKey } from '../../hooks/useEscapeKey';

interface EmailTemplateDraft {
  enabled: boolean;
  subject: string;
  title: string;
  greeting: string;
  intro: string;
  notice_heading: string;
  notice: string;
  closing: string;
  signature_name: string;
  signature_org: string;
  cta_label: string;
}

type DraftTextField = Exclude<keyof EmailTemplateDraft, 'enabled'>;

const TEMPLATE_DRAFT_COMPARE_KEYS: (keyof EmailTemplateDraft)[] = [
  'enabled',
  'subject',
  'title',
  'greeting',
  'intro',
  'notice_heading',
  'notice',
  'closing',
  'signature_name',
  'signature_org',
  'cta_label',
];

interface EmailTemplateItem {
  id: string;
  name: string;
  category: string;
  description: string;
  trigger: string;
  can_disable: boolean;
  has_cta: boolean;
  variables: string[];
  editable_fields?: DraftTextField[];
  sample_context: Record<string, string>;
  defaults: EmailTemplateDraft;
  current: EmailTemplateDraft;
  is_customized: boolean;
}

interface EmailBrandingConfig {
  show_logo: string;
  logo_url: string;
  institution_title: string;
  system_subtitle: string;
  footer_tagline: string;
  footer_disclaimer: string;
  footer_copyright: string;
}

const DEFAULT_NEC_LOGO_URL =
  'https://raw.githubusercontent.com/nanthishvaran17/Leetcodeurl-s/main/docs/assets/nec_25_years_logo.png';

const BRANDING_COMPARE_KEYS: (keyof EmailBrandingConfig)[] = [
  'show_logo',
  'logo_url',
  'institution_title',
  'system_subtitle',
  'footer_tagline',
  'footer_disclaimer',
  'footer_copyright',
];

interface MailSettingsTabProps {
  onOpenSmtpConfig?: () => void;
}

const AutoGrowTextarea: React.FC<
  React.TextareaHTMLAttributes<HTMLTextAreaElement> & { minRows?: number; minHeightPx?: number }
> = ({ minRows = 3, minHeightPx = 96, value, className = '', style, onChange, ...rest }) => {
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.style.height = 'auto';
      el.style.height = `${Math.max(el.scrollHeight + 4, minHeightPx)}px`;
    });
    return () => window.cancelAnimationFrame(raf);
  }, [value, minRows, minHeightPx]);

  return (
    <textarea
      ref={ref}
      rows={minRows}
      value={value}
      onChange={onChange}
      className={className}
      style={{ minHeight: `${minHeightPx}px`, ...style }}
      {...rest}
    />
  );
};

export const MailSettingsTab: React.FC<MailSettingsTabProps> = ({ onOpenSmtpConfig }) => {
  const { notify } = useNotification();
  const { user } = useAuth();

  const [templates, setTemplates] = useState<EmailTemplateItem[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [branding, setBranding] = useState<EmailBrandingConfig>({
    show_logo: 'true',
    logo_url: DEFAULT_NEC_LOGO_URL,
    institution_title: '',
    system_subtitle: '',
    footer_tagline: '',
    footer_disclaimer: '',
    footer_copyright: '',
  });
  const [savedBranding, setSavedBranding] = useState<EmailBrandingConfig | null>(null);
  const [showOptionalSignature, setShowOptionalSignature] = useState(false);

  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string>('staff_created');
  const [draft, setDraft] = useState<EmailTemplateDraft | null>(null);
  const [activeField, setActiveField] = useState<DraftTextField>('intro');

  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
  const [editorTab, setEditorTab] = useState<'edit' | 'preview'>('edit');

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');

  const [savingTemplate, setSavingTemplate] = useState(false);
  const [resettingTemplate, setResettingTemplate] = useState(false);

  const [previewData, setPreviewData] = useState<{ subject: string; title: string; html: string } | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const [testRecipient, setTestRecipient] = useState<string>(user?.email || '');
  const [sendingTest, setSendingTest] = useState(false);

  useEscapeKey(() => {
    if (isMobileDrawerOpen) {
      setIsMobileDrawerOpen(false);
    }
  });

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/settings/email-templates');
      const list: EmailTemplateItem[] = res.data?.templates || [];
      setTemplates(list);
      setCategories(res.data?.categories || []);
      if (res.data?.branding) {
        setBranding(res.data.branding);
        setSavedBranding(res.data.branding);
      }
      if (list.length > 0) {
        const current = list.find((t) => t.id === selectedId) || list[0];
        setSelectedId(current.id);
        setDraft({ ...current.current });
        setShowOptionalSignature(false);
      }
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      notify.error(detail || 'Unable to load Mail Settings templates.', '', { category: 'ADMIN' });
    } finally {
      setLoading(false);
    }
  }, [notify, selectedId]);

  useEffect(() => {
    loadCatalog();
    // Load catalog once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.id === selectedId) || null,
    [templates, selectedId]
  );

  const fetchPreview = useCallback(
    async (tplId: string, currentDraft: EmailTemplateDraft, currentBranding?: EmailBrandingConfig) => {
      setLoadingPreview(true);
      try {
        const payload = currentBranding ? { ...currentDraft, branding: currentBranding } : currentDraft;
        const res = await api.post(`/settings/email-templates/${tplId}/preview`, payload);
        setPreviewData(res.data);
      } catch (err: unknown) {
        const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
        notify.error(detail || 'Failed to render email preview.', '', { category: 'ADMIN' });
      } finally {
        setLoadingPreview(false);
      }
    },
    [notify]
  );

  const openTemplateEditor = (tpl: EmailTemplateItem, openMobileDrawer: boolean) => {
    setSelectedId(tpl.id);
    setDraft({ ...tpl.current });
    setActiveField('intro');
    setShowOptionalSignature(false);
    setEditorTab('edit');
    setPreviewData(null);
    if (openMobileDrawer) {
      setIsMobileDrawerOpen(true);
    }
  };

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return templates.filter((t) => {
      if (categoryFilter !== 'ALL' && t.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.trigger.toLowerCase().includes(q) ||
        t.current.subject.toLowerCase().includes(q)
      );
    });
  }, [templates, categoryFilter, searchQuery]);

  const hasUnsavedTemplateChanges = useMemo(() => {
    if (!selectedTemplate || !draft) return false;
    const cur = selectedTemplate.current;
    const tplDirty = TEMPLATE_DRAFT_COMPARE_KEYS.some(
      (key) => (cur[key] ?? '') !== (draft[key] ?? '')
    );
    const brandDirty = savedBranding
      ? BRANDING_COMPARE_KEYS.some((k) => (savedBranding[k] ?? '') !== (branding[k] ?? ''))
      : false;
    return tplDirty || brandDirty;
  }, [selectedTemplate, draft, branding, savedBranding]);

  const customizedCount = useMemo(
    () => templates.filter((t) => t.is_customized).length,
    [templates]
  );

  const handleInsertVariable = (varName: string) => {
    if (!draft) return;
    const token = `{${varName}}`;
    setDraft((prev) => {
      if (!prev) return prev;
      const existing = String(prev[activeField] || '');
      const needsSpace = existing.length > 0 && !existing.endsWith(' ') && !existing.endsWith('\n');
      return {
        ...prev,
        [activeField]: `${existing}${needsSpace ? ' ' : ''}${token}`,
      };
    });
  };

  const handleSwitchEditorTab = (tab: 'edit' | 'preview') => {
    setEditorTab(tab);
    if (tab === 'preview' && selectedTemplate && draft) {
      fetchPreview(selectedTemplate.id, draft, branding);
    }
  };

  const handleSaveTemplate = async () => {
    if (!selectedTemplate || !draft) return;
    if (!draft.subject.trim() || !draft.title.trim()) {
      notify.error('Subject and heading cannot be empty.', '', { category: 'ADMIN' });
      return;
    }
    setSavingTemplate(true);
    try {
      const res = await api.put(`/settings/email-templates/${selectedTemplate.id}`, {
        ...draft,
        branding,
      });
      const updated: EmailTemplateItem = res.data?.template;
      if (updated) {
        setTemplates((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        setDraft({ ...updated.current });
      }
      if (res.data?.branding) {
        setBranding(res.data.branding);
        setSavedBranding(res.data.branding);
      } else {
        setSavedBranding({ ...branding });
      }
      notify.success(`Saved '${selectedTemplate.name}' & updated server mail config.`, '', { category: 'ADMIN' });
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      notify.error(detail || 'Failed to save email template.', '', { category: 'ADMIN' });
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleResetTemplate = async () => {
    if (!selectedTemplate) return;
    setResettingTemplate(true);
    try {
      const res = await api.post(`/settings/email-templates/${selectedTemplate.id}/reset`);
      const resetItem: EmailTemplateItem = res.data?.template;
      if (resetItem) {
        setTemplates((prev) => prev.map((t) => (t.id === resetItem.id ? resetItem : t)));
        setDraft({ ...resetItem.current });
        setShowOptionalSignature(false);
        if (editorTab === 'preview') {
          fetchPreview(resetItem.id, resetItem.current, branding);
        }
      }
      notify.success(`Reset '${selectedTemplate.name}' back to default.`, '', { category: 'ADMIN' });
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      notify.error(detail || 'Failed to reset email template.', '', { category: 'ADMIN' });
    } finally {
      setResettingTemplate(false);
    }
  };

  const handleTestSend = async () => {
    if (!selectedTemplate || !draft) return;
    const recipient = (testRecipient || user?.email || '').trim();
    if (!recipient || !recipient.includes('@')) {
      notify.error('Enter a valid email address for the test mail.', '', { category: 'ADMIN' });
      return;
    }
    setSendingTest(true);
    try {
      const res = await api.post(`/settings/email-templates/${selectedTemplate.id}/test-send`, {
        recipient,
        draft: { ...draft, branding },
      });
      notify.success(res.data?.message || `Test email sent to ${recipient}`, '', { category: 'ADMIN' });
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      notify.error(detail || 'Failed to send test email.', '', { category: 'ADMIN' });
    } finally {
      setSendingTest(false);
    }
  };

  const inputCls =
    'w-full h-12 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm sm:text-[15px] font-medium text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-500/15 dark:focus:border-brand-400 transition-colors';

  const textareaCls =
    'w-full px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm sm:text-[15px] leading-relaxed font-medium text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-500/15 dark:focus:border-brand-400 transition-colors resize-y';

  const renderEditorBody = (isDrawer: boolean) => {
    if (!selectedTemplate || !draft) {
      return (
        <div className="p-8 text-center text-xs text-slate-500">
          Select a mail template from the left list to edit.
        </div>
      );
    }

    const visibleFields = new Set<DraftTextField>(
      selectedTemplate.editable_fields && selectedTemplate.editable_fields.length > 0
        ? selectedTemplate.editable_fields
        : [
            'subject',
            'title',
            'intro',
            ...(selectedTemplate.has_cta ? (['cta_label'] as DraftTextField[]) : []),
          ]
    );
    const hasNoticeHeading = visibleFields.has('notice_heading');
    const hasNoticeBody = visibleFields.has('notice');
    const hasDefaultSignature =
      visibleFields.has('closing') ||
      visibleFields.has('signature_name') ||
      visibleFields.has('signature_org') ||
      Boolean(draft.closing?.trim() || draft.signature_name?.trim() || draft.signature_org?.trim());
    const hasSignatureSection = hasDefaultSignature || showOptionalSignature;
    const isLogoVisible = String(branding.show_logo || 'true').toLowerCase() !== 'false';

    return (
      <div className="flex flex-col h-full min-h-0">
        {/* Editor Top Header & Tabs */}
        <div className={`space-y-3 ${isDrawer ? 'px-4 pt-2 pb-3 border-b border-slate-200 dark:border-slate-800 shrink-0' : 'pb-3.5 border-b border-slate-200 dark:border-navy-800'}`}>
          <div className="flex items-start justify-between gap-2.5">
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2 flex-wrap">
                <FileText className="w-4 h-4 text-brand-500 shrink-0" />
                <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white leading-snug">
                  {selectedTemplate.name}
                </h3>
                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 dark:bg-navy-800 text-slate-600 dark:text-slate-300">
                  {selectedTemplate.category}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {selectedTemplate.description}
              </p>
            </div>

            {isDrawer && (
              <button
                type="button"
                onClick={() => setIsMobileDrawerOpen(false)}
                className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
                aria-label="Close mail editor drawer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 flex-wrap">
            {/* Edit / Live Preview Switcher */}
            <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => handleSwitchEditorTab('edit')}
                className={`!min-h-0 h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  editorTab === 'edit'
                    ? 'bg-white dark:bg-slate-800 text-brand-700 dark:text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit Content</span>
              </button>
              <button
                type="button"
                onClick={() => handleSwitchEditorTab('preview')}
                className={`!min-h-0 h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  editorTab === 'preview'
                    ? 'bg-white dark:bg-slate-800 text-brand-700 dark:text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Live Preview</span>
              </button>
            </div>

            {/* Enable / Disable Control */}
            {selectedTemplate.can_disable ? (
              <label className="inline-flex items-center gap-2 px-3 h-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 cursor-pointer shrink-0 select-none">
                <input
                  type="checkbox"
                  checked={draft.enabled}
                  onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                  className="w-4 h-4 accent-brand-600 rounded cursor-pointer"
                />
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  {draft.enabled ? 'Enabled' : 'Paused'}
                </span>
              </label>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-amber-700 dark:text-amber-300 text-[11px] font-bold shrink-0">
                <Lock className="w-3 h-3" />
                Always Active
              </span>
            )}
          </div>
        </div>

        {/* Scrollable Editor / Preview Content */}
        <div className={isDrawer ? 'flex-1 overflow-y-auto px-4 py-4 space-y-4 min-h-0' : 'pt-4 space-y-4'}>
          {editorTab === 'preview' ? (
            <div className="space-y-3">
              {loadingPreview ? (
                <div className="h-72 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-center text-xs font-semibold text-slate-500 gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-brand-500" />
                  <span>Rendering live email preview...</span>
                </div>
              ) : previewData ? (
                <>
                  <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
                    <span className="text-slate-500 dark:text-slate-400 font-semibold">Subject: </span>
                    <span className="font-bold text-slate-900 dark:text-white break-words">{previewData.subject}</span>
                  </div>
                  <iframe
                    title="Email Template Live Preview"
                    srcDoc={previewData.html}
                    className="w-full h-[520px] sm:h-[560px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white"
                    sandbox="allow-same-origin"
                  />
                </>
              ) : null}
            </div>
          ) : (
            <>
              {/* Click-to-Insert Dynamic Placeholders */}
              {selectedTemplate.variables.length > 0 && (
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    <Tag className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                    <span>Tap a variable to insert into <span className="text-brand-600 dark:text-brand-400">{activeField}</span>:</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedTemplate.variables.map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => handleInsertVariable(v)}
                        className="!min-h-0 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:border-brand-400 text-[11px] font-mono font-semibold text-brand-700 dark:text-brand-300 cursor-pointer transition-colors"
                        title={`Sample: ${selectedTemplate.sample_context[v] || v}`}
                      >
                        {`{${v}}`}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-4">
                {/* 1. Top Email Header & Logo */}
                <div className="p-3.5 rounded-xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-extrabold text-slate-800 dark:text-slate-100">
                      <ImageIcon className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                      <span>Email Header &amp; Logo</span>
                    </div>
                    <label className="inline-flex items-center gap-2 text-[11px] font-bold text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={isLogoVisible}
                        onChange={(e) =>
                          setBranding((prev) => ({
                            ...prev,
                            show_logo: e.target.checked ? 'true' : 'false',
                          }))
                        }
                        className="rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                      />
                      <span>Show Logo</span>
                    </label>
                  </div>

                  {isLogoVisible && (
                    <div className="flex items-center gap-3">
                      <img
                        src={branding.logo_url || DEFAULT_NEC_LOGO_URL}
                        alt="Email Logo Preview"
                        className="w-11 h-11 rounded-full object-cover border border-slate-200 dark:border-slate-700 bg-slate-900 shrink-0"
                      />
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                            Logo Image URL
                          </label>
                          {branding.logo_url && branding.logo_url !== DEFAULT_NEC_LOGO_URL && (
                            <button
                              type="button"
                              onClick={() =>
                                setBranding((prev) => ({ ...prev, logo_url: DEFAULT_NEC_LOGO_URL }))
                              }
                              className="!min-h-0 text-[11px] font-bold text-brand-600 dark:text-brand-400 hover:underline cursor-pointer"
                            >
                              Reset Default Logo
                            </button>
                          )}
                        </div>
                        <input
                          type="url"
                          value={branding.logo_url}
                          onChange={(e) =>
                            setBranding((prev) => ({ ...prev, logo_url: e.target.value }))
                          }
                          className={inputCls}
                          placeholder="https://.../logo.png"
                        />
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                        Header Institution Title
                      </label>
                      <input
                        type="text"
                        value={branding.institution_title}
                        onChange={(e) =>
                          setBranding((prev) => ({ ...prev, institution_title: e.target.value }))
                        }
                        className={inputCls}
                        placeholder="NANDHA ENGINEERING COLLEGE (AUTONOMOUS)"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                        Header System Subtitle
                      </label>
                      <input
                        type="text"
                        value={branding.system_subtitle}
                        onChange={(e) =>
                          setBranding((prev) => ({ ...prev, system_subtitle: e.target.value }))
                        }
                        className={inputCls}
                        placeholder="LeetCode Intelligence System"
                      />
                    </div>
                  </div>
                </div>

                {/* 2. Subject & Email Body */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                    Email Subject Line
                  </label>
                  <AutoGrowTextarea
                    minRows={2}
                    minHeightPx={84}
                    value={draft.subject}
                    onFocus={() => setActiveField('subject')}
                    onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
                    className={textareaCls}
                    placeholder="Enter email subject..."
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                    Email Banner Heading
                  </label>
                  <input
                    type="text"
                    value={draft.title}
                    onFocus={() => setActiveField('title')}
                    onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                    className={inputCls}
                    placeholder="Heading shown inside email body..."
                  />
                </div>

                {visibleFields.has('greeting') && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                      Greeting Line
                    </label>
                    <input
                      type="text"
                      value={draft.greeting ?? ''}
                      onFocus={() => setActiveField('greeting')}
                      onChange={(e) => setDraft({ ...draft, greeting: e.target.value })}
                      className={inputCls}
                      placeholder="e.g. Dear {student_name},"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                    Main Message Content
                  </label>
                  <AutoGrowTextarea
                    minRows={4}
                    minHeightPx={120}
                    value={draft.intro}
                    onFocus={() => setActiveField('intro')}
                    onChange={(e) => setDraft({ ...draft, intro: e.target.value })}
                    className={textareaCls}
                    placeholder="Opening message shown after greeting..."
                  />
                </div>

                {hasNoticeHeading && hasNoticeBody && (
                  <div className="space-y-3 p-3.5 rounded-xl bg-slate-50/70 dark:bg-slate-900/50 border border-slate-200/80 dark:border-slate-800">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                        Notice / Action Box Title
                      </label>
                      <input
                        type="text"
                        value={draft.notice_heading ?? ''}
                        onFocus={() => setActiveField('notice_heading')}
                        onChange={(e) => setDraft({ ...draft, notice_heading: e.target.value })}
                        className={inputCls}
                        placeholder="e.g. Action Item & Next Steps"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                        Notice / Action Note
                      </label>
                      <AutoGrowTextarea
                        minRows={4}
                        minHeightPx={132}
                        value={draft.notice}
                        onFocus={() => setActiveField('notice')}
                        onChange={(e) => setDraft({ ...draft, notice: e.target.value })}
                        className={textareaCls}
                        placeholder="Security notice or follow-up instructions..."
                      />
                    </div>
                  </div>
                )}

                {!hasNoticeHeading && hasNoticeBody && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                      Notice / Security Note
                    </label>
                    <AutoGrowTextarea
                      minRows={4}
                      minHeightPx={132}
                      value={draft.notice}
                      onFocus={() => setActiveField('notice')}
                      onChange={(e) => setDraft({ ...draft, notice: e.target.value })}
                      className={textareaCls}
                      placeholder="Security notice or follow-up instructions..."
                    />
                  </div>
                )}

                {hasSignatureSection ? (
                  <div className="space-y-3 p-3.5 rounded-xl bg-slate-50/70 dark:bg-slate-900/50 border border-slate-200/80 dark:border-slate-800">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                        Closing / Regards Line
                      </label>
                      <input
                        type="text"
                        value={draft.closing ?? ''}
                        onFocus={() => setActiveField('closing')}
                        onChange={(e) => setDraft({ ...draft, closing: e.target.value })}
                        className={inputCls}
                        placeholder="e.g. Best regards,"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                          Signer / Team Name
                        </label>
                        <input
                          type="text"
                          value={draft.signature_name ?? ''}
                          onFocus={() => setActiveField('signature_name')}
                          onChange={(e) => setDraft({ ...draft, signature_name: e.target.value })}
                          className={inputCls}
                          placeholder="e.g. Nandha LeetCode Intelligence"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                          Signer Organization
                        </label>
                        <input
                          type="text"
                          value={draft.signature_org ?? ''}
                          onFocus={() => setActiveField('signature_org')}
                          onChange={(e) => setDraft({ ...draft, signature_org: e.target.value })}
                          className={inputCls}
                          placeholder="e.g. Nandha Engineering College (Autonomous)"
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setShowOptionalSignature(true);
                      setDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              closing: prev.closing || 'Best regards,',
                              signature_name: prev.signature_name || 'Nandha LeetCode Intelligence',
                              signature_org:
                                prev.signature_org || 'Nandha Engineering College (Autonomous)',
                            }
                          : prev
                      );
                    }}
                    className="!min-h-0 inline-flex items-center gap-1.5 text-xs font-bold text-brand-600 dark:text-brand-400 hover:underline cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Closing / Regards &amp; Signature to this mail</span>
                  </button>
                )}

                {selectedTemplate.has_cta && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                      Action Button Label
                    </label>
                    <input
                      type="text"
                      value={draft.cta_label}
                      onFocus={() => setActiveField('cta_label')}
                      onChange={(e) => setDraft({ ...draft, cta_label: e.target.value })}
                      className={inputCls}
                      placeholder="e.g. Set Up My Account"
                    />
                  </div>
                )}

                {/* 3. Email Footer & Copyright */}
                <div className="p-3.5 rounded-xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="text-xs font-extrabold text-slate-800 dark:text-slate-100">
                    Email Footer &amp; Copyright
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                      Footer Tagline
                    </label>
                    <input
                      type="text"
                      value={branding.footer_tagline}
                      onChange={(e) =>
                        setBranding((prev) => ({ ...prev, footer_tagline: e.target.value }))
                      }
                      className={inputCls}
                      placeholder="Student Performance • Contest Intelligence • Analytics • Reports"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                      Footer Disclaimer
                    </label>
                    <AutoGrowTextarea
                      minRows={2}
                      minHeightPx={76}
                      value={branding.footer_disclaimer}
                      onChange={(e) =>
                        setBranding((prev) => ({ ...prev, footer_disclaimer: e.target.value }))
                      }
                      className={textareaCls}
                      placeholder="This is an automated system-generated email. Please do not reply to this message."
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                      Copyright Line
                    </label>
                    <input
                      type="text"
                      value={branding.footer_copyright}
                      onChange={(e) =>
                        setBranding((prev) => ({ ...prev, footer_copyright: e.target.value }))
                      }
                      className={inputCls}
                      placeholder="© 2026 NANDHA ENGINEERING COLLEGE (AUTONOMOUS). All rights reserved."
                    />
                  </div>
                </div>
              </div>

              {/* Test Send Strip */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-brand-500" />
                  <span>Send Test Mail</span>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <input
                    type="email"
                    value={testRecipient}
                    onChange={(e) => setTestRecipient(e.target.value)}
                    placeholder="admin@nandhaengg.org"
                    className="w-full sm:flex-1 shrink-0 h-11 sm:h-12 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm sm:text-[15px] font-medium text-slate-900 dark:text-white focus:outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-500/15"
                  />
                  <button
                    type="button"
                    onClick={handleTestSend}
                    disabled={sendingTest}
                    className="w-full sm:w-auto h-11 sm:h-12 px-5 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {sendingTest ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    <span>{sendingTest ? 'Sending...' : 'Send Test'}</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Sticky Action Footer */}
        <div
          className={
            isDrawer
              ? 'px-4 py-3 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2.5 shrink-0 pb-[max(0.875rem,env(safe-area-inset-bottom,0.875rem))]'
              : 'flex flex-wrap items-center justify-between gap-2.5 pt-4 mt-4 border-t border-slate-200 dark:border-navy-800'
          }
        >
          <div className="flex items-center gap-2">
            {selectedTemplate.is_customized && (
              <button
                type="button"
                onClick={handleResetTemplate}
                disabled={resettingTemplate}
                className="h-10 px-3.5 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 text-xs font-bold text-rose-700 dark:text-rose-300 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                {resettingTemplate ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                <span>Reset Default</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={handleSaveTemplate}
            disabled={savingTemplate || !hasUnsavedTemplateChanges}
            className="h-10 px-5 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs ml-auto"
          >
            {savingTemplate ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : hasUnsavedTemplateChanges ? (
              <Save className="w-4 h-4" />
            ) : (
              <CheckCircle2 className="w-4 h-4" />
            )}
            <span>{savingTemplate ? 'Saving...' : hasUnsavedTemplateChanges ? 'Save Changes' : 'Saved'}</span>
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4 pb-10 sm:pb-4 animate-fade-in">
      {/* Header Strip */}
      <div className="rounded-2xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-900/90 p-4 sm:p-5 shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-brand-600/10 border border-brand-500/20 flex items-center justify-center shrink-0">
              <Mail className="w-5 h-5 text-brand-600 dark:text-brand-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                  Admin Mail Settings &amp; Templates
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 dark:bg-navy-800 text-slate-600 dark:text-slate-300">
                  {templates.length} Mails
                </span>
                {customizedCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-brand-50 dark:bg-brand-950/60 text-brand-700 dark:text-brand-300 border border-brand-200 dark:border-brand-800/60">
                    {customizedCount} Edited
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Tap any mail to edit subject, message content, button text, preview, or test-send in one drawer.
              </p>
            </div>
          </div>

          {onOpenSmtpConfig && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onOpenSmtpConfig}
                className="h-9 px-3.5 rounded-xl text-xs font-bold border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-navy-800 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Settings2 className="w-3.5 h-3.5 text-brand-500" />
                <span>SMTP &amp; Gateway</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-900/90 p-10 text-center text-xs font-semibold text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-brand-500" />
          <span>Loading all institutional email templates...</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Mail Templates List (Primary screen on mobile, Left column on desktop) */}
          <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-900/90 p-3.5 space-y-3 shadow-xs">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search any mail (staff, contest, OTP, student...)"
                className="w-full h-10 pl-9 pr-8 rounded-xl border border-slate-200 dark:border-navy-700 bg-slate-50 dark:bg-navy-950 text-xs sm:text-sm font-medium text-slate-900 dark:text-white focus:outline-none focus:border-brand-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  aria-label="Clear mail search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {['ALL', ...categories].map((cat) => {
                const active = categoryFilter === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`!min-h-0 h-8 px-2.5 rounded-lg text-[11px] font-bold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                      active
                        ? 'bg-brand-600 text-white'
                        : 'bg-slate-100 dark:bg-navy-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-navy-700'
                    }`}
                  >
                    {cat === 'ALL' ? 'All Mails' : cat}
                  </button>
                );
              })}
            </div>

            <div className="space-y-2 lg:max-h-[600px] lg:overflow-y-auto lg:pr-1">
              {filteredTemplates.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  No email template matches &ldquo;{searchQuery}&rdquo;.
                </div>
              ) : (
                filteredTemplates.map((tpl) => {
                  const isSelected = tpl.id === selectedId;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => {
                        const isMobile = typeof window !== 'undefined' && window.innerWidth < 1024;
                        openTemplateEditor(tpl, isMobile);
                      }}
                      className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer flex items-center justify-between gap-2.5 ${
                        isSelected
                          ? 'lg:bg-brand-50/70 lg:dark:bg-brand-950/30 lg:border-brand-400 lg:dark:border-brand-600 bg-white dark:bg-navy-950/60 border-slate-200/90 dark:border-navy-800'
                          : 'bg-white dark:bg-navy-950/60 border-slate-200/90 dark:border-navy-800 hover:border-slate-300 dark:hover:border-navy-600'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs sm:text-[13px] font-extrabold text-slate-900 dark:text-white truncate">
                            {tpl.name}
                          </span>
                          {tpl.is_customized && (
                            <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                              Edited
                            </span>
                          )}
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold ${
                              tpl.current.enabled
                                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                                : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {tpl.current.enabled ? 'ON' : 'OFF'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                          {tpl.current.subject}
                        </p>
                        <div className="text-[10px] font-mono text-slate-400 dark:text-slate-500 truncate">
                          {tpl.trigger}
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 lg:hidden" />
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Desktop Side-by-Side Editor (Hidden on < lg where mobile opens clean drawer) */}
          <div className="hidden lg:block lg:col-span-7 rounded-2xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-900/90 p-5 shadow-xs">
            {renderEditorBody(false)}
          </div>
        </div>
      )}

      {/* Mobile Native-Style Bottom Drawer for Editing Any Mail */}
      {isMobileDrawerOpen && (
        <GlobalModalBackdrop
          isOpen={isMobileDrawerOpen}
          onClose={() => setIsMobileDrawerOpen(false)}
          className="flex lg:hidden items-end justify-center p-0"
          ariaLabelledBy="mobile-mail-editor-title"
        >
          <div
            data-bottom-sheet="true"
            className="w-full h-[92dvh] flex flex-col rounded-t-3xl bg-white dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden animate-slide-up"
          >
            <SwipeHandle
              onClose={() => setIsMobileDrawerOpen(false)}
              className="pt-2.5 pb-1 shrink-0"
              pillClassName="bg-slate-300 dark:bg-slate-700"
            />
            <h2 id="mobile-mail-editor-title" className="sr-only">
              Edit Email Template
            </h2>
            {renderEditorBody(true)}
          </div>
        </GlobalModalBackdrop>
      )}
    </div>
  );
};
