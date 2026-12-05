import React from 'react';
import { Volume2, VolumeX, Play } from 'lucide-react';
import { CustomDropdown, DropdownOption } from './CustomDropdown';
import { playTone } from '../utils/audioChime';

export type SelectableNotificationTone = 'galaxy' | 'apple' | 'pixel' | 'tech' | 'neon' | 'none';

export const NOTIFICATION_SOUND_OPTIONS: DropdownOption[] = [
  {
    value: 'galaxy',
    label: 'Galaxy Celestial',
    sublabel: '4-Note Ascending Harp Breeze',
    badge: 'Default',
    badgeColor: 'bg-purple-100 dark:bg-purple-950/70 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800',
    icon: Volume2,
  },
  {
    value: 'apple',
    label: 'Apple Aurora',
    sublabel: 'Crystal Glass Tri-Tone Bell',
    badge: 'Crisp',
    badgeColor: 'bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800',
    icon: Volume2,
  },
  {
    value: 'pixel',
    label: 'Pixel Velvet',
    sublabel: 'Warm Organic Kalimba Pop',
    badge: 'Warm',
    badgeColor: 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
    icon: Volume2,
  },
  {
    value: 'tech',
    label: 'Tech Knock',
    sublabel: 'Studio Wood Punch & Crystal Ping',
    badge: 'Sharp',
    badgeColor: 'bg-cyan-100 dark:bg-cyan-950/70 text-cyan-700 dark:text-cyan-300 border-cyan-200 dark:border-cyan-800',
    icon: Volume2,
  },
  {
    value: 'neon',
    label: 'Cyber Neon',
    sublabel: 'Futuristic Kinetic Shimmer',
    badge: 'Bright',
    badgeColor: 'bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    icon: Volume2,
  },
  {
    value: 'none',
    label: 'Silent / Mute',
    sublabel: 'No audio playback for alerts & downloads',
    badge: 'Muted',
    badgeColor: 'bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800',
    icon: VolumeX,
  },
];

export function normalizeNotificationTone(tone?: string): SelectableNotificationTone {
  if (tone === 'whatsapp') return 'pixel';
  if (tone === 'silent' || tone === 'mute' || tone === 'none') return 'none';
  if (tone === 'apple' || tone === 'pixel' || tone === 'tech' || tone === 'neon' || tone === 'galaxy') {
    return tone;
  }
  return 'galaxy';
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

  return (
    <div className={`space-y-2.5 ${className}`}>
      <div className="flex items-start sm:items-center justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <div className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
            {isMuted ? (
              <VolumeX size={15} className="text-rose-500 shrink-0" />
            ) : (
              <Volume2 size={15} className="text-brand-600 dark:text-brand-400 shrink-0" />
            )}
            <span>{title}</span>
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
          onClick={() => playTone(normalizedTone)}
          disabled={isMuted}
          className={`h-11 min-h-[44px] px-3.5 rounded-2xl text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 transition-all border ${
            isMuted
              ? 'bg-slate-100 dark:bg-navy-900 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-navy-800 cursor-not-allowed'
              : 'bg-brand-600 hover:bg-brand-700 text-white border-brand-600 shadow-xs cursor-pointer active:scale-95'
          }`}
          title={isMuted ? 'Sound is muted' : 'Play selected notification tone'}
        >
          {isMuted ? <VolumeX size={14} /> : <Play size={13} className="fill-current" />}
          <span>{isMuted ? 'Muted' : 'Test'}</span>
        </button>
      </div>
    </div>
  );
};
