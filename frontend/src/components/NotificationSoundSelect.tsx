import React, { useState, useRef, useEffect } from 'react';
import { Volume2, VolumeX, Play, Sparkles, Music2 } from 'lucide-react';
import { CustomDropdown, DropdownOption } from './CustomDropdown';
import { playTone, type NotificationSoundTone } from '../utils/audioChime';

export type SelectableNotificationTone = NotificationSoundTone;

export interface NotificationToneOptionMeta extends DropdownOption {
  value: SelectableNotificationTone;
  shortLabel: string;
}

export const NOTIFICATION_SOUND_OPTIONS: NotificationToneOptionMeta[] = [
  {
    value: 'galaxy',
    label: 'Galaxy Celestial',
    shortLabel: 'Galaxy',
    sublabel: 'Samsung One UI 4-Note Ascending Harp',
    badge: 'Samsung',
    badgeColor: 'bg-purple-100 dark:bg-purple-950/70 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800',
    icon: Volume2,
  },
  {
    value: 'apple',
    label: 'Apple Aurora',
    shortLabel: 'Apple',
    sublabel: 'iOS Crystal Glass Tri-Tone Bell',
    badge: 'iOS',
    badgeColor: 'bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800',
    icon: Volume2,
  },
  {
    value: 'pixel',
    label: 'Pixel Velvet',
    shortLabel: 'Pixel',
    sublabel: 'Google Pixel Warm Organic Kalimba Pop',
    badge: 'Pixel',
    badgeColor: 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    icon: Volume2,
  },
  {
    value: 'oneplus',
    label: 'OnePlus Oxygen',
    shortLabel: 'OnePlus',
    sublabel: 'OxygenOS Serene Airy Harmonic Pluck',
    badge: 'OnePlus',
    badgeColor: 'bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800',
    icon: Volume2,
  },
  {
    value: 'nothing',
    label: 'Nothing Glyph',
    shortLabel: 'Nothing',
    sublabel: 'Nothing OS Crisp Minimal Double Blip',
    badge: 'Glyph',
    badgeColor: 'bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700',
    icon: Volume2,
  },
  {
    value: 'xiaomi',
    label: 'Xiaomi HyperOS',
    shortLabel: 'HyperOS',
    sublabel: 'Nature Water-Drop & Bamboo Resonance',
    badge: 'Xiaomi',
    badgeColor: 'bg-orange-100 dark:bg-orange-950/70 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-800',
    icon: Volume2,
  },
  {
    value: 'sony',
    label: 'Sony Xperia Rhodes',
    shortLabel: 'Xperia',
    sublabel: 'Hi-Res Studio Warm Electric Piano Chord',
    badge: 'Hi-Res',
    badgeColor: 'bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800',
    icon: Volume2,
  },
  {
    value: 'tech',
    label: 'Tech Knock',
    shortLabel: 'Tech',
    sublabel: 'Slack & Discord Wood Punch + Crystal Ping',
    badge: 'Sharp',
    badgeColor: 'bg-cyan-100 dark:bg-cyan-950/70 text-cyan-700 dark:text-cyan-300 border-cyan-200 dark:border-cyan-800',
    icon: Volume2,
  },
  {
    value: 'neon',
    label: 'Cyber Neon',
    shortLabel: 'Neon',
    sublabel: 'Futuristic Kinetic Metallic Shimmer',
    badge: 'Bright',
    badgeColor: 'bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    icon: Volume2,
  },
  {
    value: 'whatsapp',
    label: 'WhatsApp Pop',
    shortLabel: 'WhatsApp',
    sublabel: 'Classic Bubbly Ascending Water Pop',
    badge: 'Pop',
    badgeColor: 'bg-green-100 dark:bg-green-950/70 text-green-700 dark:text-green-300 border-green-200 dark:border-green-800',
    icon: Volume2,
  },
  {
    value: 'telegram',
    label: 'Telegram Breeze',
    shortLabel: 'Telegram',
    sublabel: 'Smooth Dual-Note Messenger Chime',
    badge: 'Airy',
    badgeColor: 'bg-blue-100 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800',
    icon: Volume2,
  },
  {
    value: 'stripe',
    label: 'Stripe Fintech Ding',
    shortLabel: 'Stripe',
    sublabel: 'Crisp Executive Confirmation Harmonic',
    badge: 'Exec',
    badgeColor: 'bg-violet-100 dark:bg-violet-950/70 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800',
    icon: Volume2,
  },
  {
    value: 'kalimba',
    label: 'Zen Kalimba',
    shortLabel: 'Kalimba',
    sublabel: 'Gentle Acoustic Thumb-Piano Triad',
    badge: 'Calm',
    badgeColor: 'bg-teal-100 dark:bg-teal-950/70 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-800',
    icon: Volume2,
  },
  {
    value: 'crystal',
    label: 'Arctic Crystal',
    shortLabel: 'Crystal',
    sublabel: 'Pure High-Clarity Nordic Ice Bell',
    badge: 'Pure',
    badgeColor: 'bg-cyan-100 dark:bg-cyan-950/70 text-cyan-700 dark:text-cyan-300 border-cyan-200 dark:border-cyan-800',
    icon: Volume2,
  },
  {
    value: 'aurora',
    label: 'Aurora Pulse',
    shortLabel: 'Aurora',
    sublabel: 'Lush Rising Ambient Synth Bloom',
    badge: 'Ambient',
    badgeColor: 'bg-fuchsia-100 dark:bg-fuchsia-950/70 text-fuchsia-700 dark:text-fuchsia-300 border-fuchsia-200 dark:border-fuchsia-800',
    icon: Volume2,
  },
  {
    value: 'radar',
    label: 'Sonar Ping',
    shortLabel: 'Sonar',
    sublabel: 'Clean Precision Echo Alert Ping',
    badge: 'Alert',
    badgeColor: 'bg-yellow-100 dark:bg-yellow-950/70 text-yellow-800 dark:text-yellow-300 border-yellow-200 dark:border-yellow-800',
    icon: Volume2,
  },
  {
    value: 'victory',
    label: 'Triumph Fanfare',
    shortLabel: 'Victory',
    sublabel: 'Uplifting 4-Note Achievement Chord',
    badge: 'Fanfare',
    badgeColor: 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    icon: Volume2,
  },
  {
    value: 'none',
    label: 'Silent / Mute',
    shortLabel: 'Mute',
    sublabel: 'No audio playback for alerts & downloads',
    badge: 'Muted',
    badgeColor: 'bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800',
    icon: VolumeX,
  },
];

const VALID_TONE_SET = new Set<string>(NOTIFICATION_SOUND_OPTIONS.map((o) => o.value));

export function normalizeNotificationTone(tone?: string): SelectableNotificationTone {
  if (!tone) return 'galaxy';
  const clean = tone.trim().toLowerCase();
  if (clean === 'silent' || clean === 'mute' || clean === 'none') return 'none';
  if (clean === 'celebration') return 'victory';
  if (VALID_TONE_SET.has(clean)) {
    return clean as SelectableNotificationTone;
  }
  return 'galaxy';
}

export function getNotificationToneMeta(tone?: string): NotificationToneOptionMeta {
  const normalized = normalizeNotificationTone(tone);
  return NOTIFICATION_SOUND_OPTIONS.find((o) => o.value === normalized) || NOTIFICATION_SOUND_OPTIONS[0];
}

interface NotificationSoundSelectProps {
  id?: string;
  value: string;
  onChange: (tone: SelectableNotificationTone) => void;
  title?: string;
  subtitle?: string;
  className?: string;
}

export const NotificationSoundSelect: React.FC<NotificationSoundSelectProps> = ({
  id = 'notification-sound-tone-select',
  value,
  onChange,
  title = 'Notification Sound Tone',
  subtitle = 'Select an option to preview & apply for alerts and downloads',
  className = '',
}) => {
  const normalizedTone = normalizeNotificationTone(value);
  const isMuted = normalizedTone === 'none';
  const [isTesting, setIsTesting] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const triggerPreview = (tone: SelectableNotificationTone) => {
    if (tone === 'none') return;
    playTone(tone);
    setIsTesting(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setIsTesting(false), 650);
  };

  const playableCount = NOTIFICATION_SOUND_OPTIONS.length - 1;

  return (
    <div className={`space-y-3 ${className}`}>
      <div className="flex items-start sm:items-center justify-between gap-2 flex-wrap">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
            {isMuted ? (
              <VolumeX size={15} className="text-rose-500 shrink-0" />
            ) : (
              <Volume2 size={15} className="text-brand-600 dark:text-brand-400 shrink-0" />
            )}
            <span>{title}</span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-black uppercase tracking-wider bg-brand-50 dark:bg-brand-950/60 text-brand-700 dark:text-brand-300 border border-brand-200 dark:border-brand-800/70">
              <Sparkles className="w-2.5 h-2.5 text-brand-500" />
              <span>{playableCount} Mobile Tones</span>
            </span>
          </div>
          <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300 mt-0.5">
            {subtitle}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <div className="flex-1 min-w-0">
          <CustomDropdown
            id={id}
            label=""
            options={NOTIFICATION_SOUND_OPTIONS}
            value={normalizedTone}
            onChange={(val) => onChange(normalizeNotificationTone(val))}
            icon={isMuted ? VolumeX : Volume2}
            placeholder="Select Notification Sound..."
          />
        </div>

        <button
          type="button"
          onClick={() => triggerPreview(normalizedTone)}
          disabled={isMuted}
          className={`h-11 min-h-[44px] px-3.5 rounded-2xl text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 transition-all border ${
            isMuted
              ? 'bg-slate-100 dark:bg-navy-900 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-navy-800 cursor-not-allowed'
              : isTesting
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-500 shadow-md shadow-emerald-500/25 cursor-pointer scale-95'
                : 'bg-brand-600 hover:bg-brand-700 text-white border-brand-600 shadow-xs cursor-pointer active:scale-95'
          }`}
          aria-label={isMuted ? 'Sound is muted' : 'Play selected notification tone'}
        >
          {isMuted ? (
            <VolumeX size={14} />
          ) : isTesting ? (
            <Music2 size={14} className="animate-bounce" />
          ) : (
            <Play size={13} className="fill-current" />
          )}
          <span>{isMuted ? 'Muted' : isTesting ? 'Playing' : 'Test'}</span>
        </button>
      </div>
    </div>
  );
};
