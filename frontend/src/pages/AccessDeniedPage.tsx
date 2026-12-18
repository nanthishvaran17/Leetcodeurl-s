import React from 'react';
import { ShieldOff, ArrowLeft, Home, Lock } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface AccessDeniedPageProps {
  restrictedResource?: string;
  onGoBack?: () => void;
}

const ROLE_HOME: Record<string, string> = {
  faculty: 'faculty-action-center',
  staff: 'faculty-action-center',
  hod: 'hod-command-center',
  student: 'dashboard',
  admin: 'dashboard',
  'super admin': 'dashboard',
  super_admin: 'dashboard',
};

const formatRoleLabel = (raw: string): string => {
  const cleaned = raw.trim().replace(/_/g, ' ');
  if (!cleaned) return 'Guest';
  return cleaned
    .split(/\s+/)
    .map((word) => (word.toLowerCase() === 'hod' ? 'HOD' : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()))
    .join(' ');
};

export const AccessDeniedPage: React.FC<AccessDeniedPageProps> = ({
  restrictedResource = 'this resource',
  onGoBack,
}) => {
  const { user } = useAuth();
  const roleClean = (user?.role || '').trim().toLowerCase();
  const homePage = ROLE_HOME[roleClean] || 'dashboard';
  const roleLabel = formatRoleLabel(user?.role || '');

  const handleGoHome = () => {
    if (typeof window !== 'undefined') {
      window.location.hash = `#/${homePage}`;
    }
    onGoBack?.();
  };

  return (
    <div className="min-h-[70vh] flex flex-col items-center justify-center px-4 py-12 text-center">
      {/* Lock Icon */}
      <div className="relative mb-6">
        <div className="w-16 h-16 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 flex items-center justify-center">
          <ShieldOff className="w-8 h-8 text-rose-600 dark:text-rose-400" />
        </div>
        <div className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-md bg-rose-600 flex items-center justify-center">
          <Lock className="w-3.5 h-3.5 text-white" />
        </div>
      </div>

      {/* Status Code */}
      <div className="mb-2">
        <span className="text-xs font-semibold text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 px-2.5 py-1 rounded-md">
          403 | Access Denied
        </span>
      </div>

      {/* Title */}
      <h1 className="text-2xl font-semibold text-slate-900 dark:text-white mt-3 mb-2">
        Restricted Area
      </h1>

      {/* Description */}
      <p className="text-sm text-slate-600 dark:text-slate-300 max-w-md leading-relaxed mb-2">
        You do not have permission to access <strong className="text-slate-900 dark:text-white">{restrictedResource}</strong>.
      </p>
      <p className="text-sm text-slate-600 dark:text-slate-300 max-w-sm mb-6">
        Your current role (<span className="font-semibold text-brand-600 dark:text-brand-400">{roleLabel}</span>) is
        not authorized for this page. Contact your administrator if you believe this is an error.
      </p>

      {/* Actions */}
      <div className="flex flex-col sm:flex-row items-center gap-3">
        {onGoBack && (
          <button
            type="button"
            onClick={onGoBack}
            className="flex items-center justify-center gap-2 h-10 px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Go Back</span>
          </button>
        )}
        <button
          type="button"
          onClick={handleGoHome}
          className="flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-medium transition-colors cursor-pointer"
        >
          <Home className="w-4 h-4" />
          <span>Go to My Dashboard</span>
        </button>
      </div>

      {/* Note */}
      <p className="mt-8 text-xs text-slate-500 dark:text-slate-400 font-mono">
        Access attempts are logged for security.
      </p>
    </div>
  );
};
