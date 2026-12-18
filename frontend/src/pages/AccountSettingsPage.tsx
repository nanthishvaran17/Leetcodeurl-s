import React from 'react';
import { AccountProfileSettings } from '../components/AccountProfileSettings';

export const AccountSettingsPage: React.FC<{ onBack?: () => void }> = ({ onBack }) => {
  return (
    <div className="relative min-h-screen w-full pb-32 sm:pb-16 text-slate-900 dark:text-slate-100 animate-fade-in">
      <div className="w-full px-0 sm:px-4 lg:px-6 pt-0 sm:pt-2">
        {/* Profile & Account Settings */}
        <AccountProfileSettings onBack={onBack} />
      </div>
    </div>
  );
};

export default AccountSettingsPage;
