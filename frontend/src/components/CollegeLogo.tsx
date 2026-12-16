import React from 'react';

interface CollegeLogoProps {
  className?: string;
  size?: number;
  decorative?: boolean;
}

export const CollegeLogo: React.FC<CollegeLogoProps> = ({
  className = 'w-10 h-10',
  size = 44,
  decorative = true,
}) => {
  return (
    <div className={`relative inline-flex items-center justify-center shrink-0 ${className}`}>
      <img
        src="/nec_25_logo.webp"
        width={size}
        height={size}
        alt={decorative ? '' : 'Nandha Engineering College 25th Silver Jubilee Emblem'}
        aria-hidden={decorative ? 'true' : undefined}
        className="w-full h-full rounded-full object-contain border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
      />
    </div>
  );
};
