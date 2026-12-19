import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Mail,
  Search,
  Eye,
  Send,
  RotateCcw,
  Save,
  CheckCircle2,
  Sparkles,
  Settings2,
  Lock,
  Loader2,
  Tag,
  FileText,
  X,
  ChevronRight,
  SlidersHorizontal,
  Edit3,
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
  intro: string;
  notice: string;
  cta_label: string;
}

interface EmailTemplateItem {
  id: string;
  name: string;
  category: string;
  description: string;
  trigger: string;
  can_disable: boolean;
  has_cta: boolean;
  variables: string[];
  sample_context: Record<string, string>;
  defaults: EmailTemplateDraft;
  current: EmailTemplateDraft;
  is_customized: boolean;
}

interface EmailBrandingConfig {
  institution_title: string;
  system_subtitle: string;
  footer_tagline: string;
  footer_disclaimer: string;
  signature_name: string;
  signature_org: string;
}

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
    institution_title: '',
    system_subtitle: '',
    footer_tagline: '',
    footer_disclaimer: '',
    signature_name: '',
    signature_org: '',
  });
  const [savedBranding, setSavedBranding] = useState<EmailBrandingConfig | null>(null);

  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string>('staff_created');
  const [draft, setDraft] = useState<EmailTemplateDraft | null>(null);
  const [activeField, setActiveField] = useState<'subject' | 'title' | 'intro' | 'notice' | 'cta_label'>('intro');

  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);
  const [editorTab, setEditorTab] = useState<'edit' | 'preview'>('edit');

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [showBrandingDrawer, setShowBrandingDrawer] = useState(false);

  const [savingTemplate, setSavingTemplate] = useState(false);
  const [resettingTemplate, setResettingTemplate] = useState(false);
  const [savingBranding, setSavingBranding] = useState(false);

  const [previewData, setPreviewData] = useState<{ subject: string; title: string; html: string } | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const [testRecipient, setTestRecipient] = useState<string>(user?.email || '');
  const [sendingTest, setSendingTest] = useState(false);

  useEscapeKey(() => {
    if (showBrandingDrawer) {
      setShowBrandingDrawer(false);
    } else if (isMobileDrawerOpen) {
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
    async (tplId: string, currentDraft: EmailTemplateDraft) => {
      setLoadingPreview(true);
      try {
        const res = await api.post(`/settings/email-templates/${tplId}/preview`, currentDraft);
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
    return (
      cur.enabled !== draft.enabled ||
      cur.subject !== draft.subject ||
      cur.title !== draft.title ||
      cur.intro !== draft.intro ||
      cur.notice !== draft.notice ||
      cur.cta_label !== draft.cta_label
    );
  }, [selectedTemplate, draft]);

  const hasUnsavedBrandingChanges = useMemo(() => {
    if (!savedBranding) return false;
    return (
      savedBranding.institution_title !== branding.institution_title ||
      savedBranding.system_subtitle !== branding.system_subtitle ||
      savedBranding.footer_tagline !== branding.footer_tagline ||
      savedBranding.footer_disclaimer !== branding.footer_disclaimer ||
      savedBranding.signature_name !== branding.signature_name ||
      savedBranding.signature_org !== branding.signature_org
    );
  }, [branding, savedBranding]);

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
      fetchPreview(selectedTemplate.id, draft);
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
      const res = await api.put(`/settings/email-templates/${selectedTemplate.id}`, draft);
      const updated: EmailTemplateItem = res.data?.template;
      if (updated) {
        setTemplates((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        setDraft({ ...updated.current });
      }
      notify.success(`Saved '${selectedTemplate.name}' mail template.`, '', { category: 'ADMIN' });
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
        if (editorTab === 'preview') {
          fetchPreview(resetItem.id, resetItem.current);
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

  const handleSaveBranding = async () => {
    setSavingBranding(true);
    try {
      const res = await api.put('/settings/email-branding', branding);
      const saved = res.data?.branding || branding;
      setBranding(saved);
      setSavedBranding(saved);
      notify.success('Global mail branding & footer updated.', '', { category: 'ADMIN' });
      setShowBrandingDrawer(false);
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      notify.error(detail || 'Failed to update mail branding.', '', { category: 'ADMIN' });
    } finally {
      setSavingBranding(false);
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
        draft,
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

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                    Notice / Action Note <span className="font-normal text-slate-400">(optional)</span>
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
              </div>

              {/* Test Send Strip */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-brand-500" />
                  <span>Send Test Mail</span>
                </div>
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="email"
                    value={testRecipient}
                    onChange={(e) => setTestRecipient(e.target.value)}
                    placeholder="admin@nandhaengg.org"
                    className="flex-1 h-12 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm sm:text-[15px] font-medium text-slate-900 dark:text-white focus:outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-500/15"
                  />
                  <button
                    type="button"
                    onClick={handleTestSend}
                    disabled={sendingTest}
                    className="h-12 px-5 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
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

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() => setShowBrandingDrawer(true)}
              className="h-9 px-3 rounded-xl text-xs font-bold border bg-slate-50 dark:bg-navy-950 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-navy-700 hover:bg-slate-100 dark:hover:bg-navy-800 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-brand-500" />
              <span>Header &amp; Footer Branding</span>
            </button>
            {onOpenSmtpConfig && (
              <button
                type="button"
                onClick={onOpenSmtpConfig}
                className="h-9 px-3 rounded-xl text-xs font-bold border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-navy-800 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Settings2 className="w-3.5 h-3.5 text-brand-500" />
                <span>SMTP &amp; Gateway</span>
              </button>
            )}
          </div>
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

      {/* Global Header & Footer Branding Drawer */}
      {showBrandingDrawer && (
        <GlobalModalBackdrop
          isOpen={showBrandingDrawer}
          onClose={() => setShowBrandingDrawer(false)}
          className="flex items-end sm:items-center justify-center p-0 sm:p-4"
          ariaLabelledBy="mail-branding-drawer-title"
        >
          <div
            data-bottom-sheet="true"
            className="w-full sm:max-w-xl max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden animate-slide-up"
          >
            <SwipeHandle
              onClose={() => setShowBrandingDrawer(false)}
              className="pt-2.5 pb-1 sm:hidden shrink-0"
              pillClassName="bg-slate-300 dark:bg-slate-700"
            />
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50 dark:bg-slate-900 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-4 h-4 text-brand-500 shrink-0" />
                <h3 id="mail-branding-drawer-title" className="text-sm font-black text-slate-900 dark:text-white truncate">
                  Global Mail Header &amp; Footer Branding
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowBrandingDrawer(false)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                aria-label="Close branding settings"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3.5 min-h-0">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Applies across every institutional email header, signature block, and footer.
              </p>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                  Institution Header Title
                </label>
                <input
                  type="text"
                  value={branding.institution_title}
                  onChange={(e) => setBranding((prev) => ({ ...prev, institution_title: e.target.value }))}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                  System Subtitle
                </label>
                <input
                  type="text"
                  value={branding.system_subtitle}
                  onChange={(e) => setBranding((prev) => ({ ...prev, system_subtitle: e.target.value }))}
                  className={inputCls}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    Signature Name
                  </label>
                  <input
                    type="text"
                    value={branding.signature_name}
                    onChange={(e) => setBranding((prev) => ({ ...prev, signature_name: e.target.value }))}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                    Signature Organization
                  </label>
                  <input
                    type="text"
                    value={branding.signature_org}
                    onChange={(e) => setBranding((prev) => ({ ...prev, signature_org: e.target.value }))}
                    className={inputCls}
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                  Footer Tagline
                </label>
                <input
                  type="text"
                  value={branding.footer_tagline}
                  onChange={(e) => setBranding((prev) => ({ ...prev, footer_tagline: e.target.value }))}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                  Footer Disclaimer
                </label>
                <AutoGrowTextarea
                  minRows={2}
                  value={branding.footer_disclaimer}
                  onChange={(e) => setBranding((prev) => ({ ...prev, footer_disclaimer: e.target.value }))}
                  className={textareaCls}
                />
              </div>
            </div>

            <div className="px-4 sm:px-5 py-3 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 shrink-0 pb-[max(0.875rem,env(safe-area-inset-bottom,0.875rem))] sm:pb-3">
              <button
                type="button"
                onClick={() => setShowBrandingDrawer(false)}
                className="h-10 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveBranding}
                disabled={savingBranding || !hasUnsavedBrandingChanges}
                className="h-10 px-4 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                {savingBranding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>Save Branding</span>
              </button>
            </div>
          </div>
        </GlobalModalBackdrop>
      )}
    </div>
  );
};
