import React from 'react';
import { AccountProfileSettings } from '../components/AccountProfileSettings';
import { ShieldCheck, UserCheck, Lock, ChevronRight, ArrowLeft } from 'lucide-react';

export const AccountSettingsPage: React.FC<{ onBack?: () => void }> = ({ onBack }) => {
  return (
    <div className="relative min-h-screen w-full pb-32 sm:pb-16 text-slate-900 dark:text-slate-100 animate-fade-in">
      {/* Lightweight Static Ambient Gradient (Zero Blur Filter Overhead) */}
      <div
        aria-hidden="true"
        className="absolute inset-0 pointer-events-none -z-10 bg-[radial-gradient(ellipse_at_25%_0%,rgba(99,102,241,0.08),transparent_45%),radial-gradient(ellipse_at_90%_20%,rgba(79,70,229,0.07),transparent_40%)] dark:bg-[radial-gradient(ellipse_at_25%_0%,rgba(99,102,241,0.14),transparent_45%),radial-gradient(ellipse_at_90%_20%,rgba(79,70,229,0.12),transparent_40%)]"
      />

      <div className="w-full px-0 sm:px-4 lg:px-6 pt-0 sm:pt-2">
        {/* Main Profile & Settings Engine with Native UI matching mockup */}
        <AccountProfileSettings onBack={onBack} />
      </div>
    </div>
  );
};

export default AccountSettingsPage;
