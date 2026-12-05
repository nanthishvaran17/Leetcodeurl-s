import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';

interface AnimatedWelcomeHeadingProps {
  className?: string;
  nameClassName?: string;
  prefix?: string;
  variant?: 'default' | 'executive';
  tone?: 'dark' | 'light' | 'auto';
  eyebrowStyle?: React.CSSProperties;
  titleStyle?: React.CSSProperties;
  badge?: React.ReactNode;
}

const formatExecutiveName = (name: string): string => {
  if (!name) return '';
  const isAllUpper = name === name.toUpperCase();
  const isAllLower = name === name.toLowerCase();
  if (!isAllUpper && !isAllLower) return name;
  return name.toLowerCase().replace(/\b\w/g, (ch) => ch.toUpperCase());
};

export const AnimatedWelcomeHeading: React.FC<AnimatedWelcomeHeadingProps> = ({
  className = "",
  nameClassName = "text-indigo-300 font-extrabold",
  prefix = "WELCOME BACK",
  variant = 'default',
  tone = 'auto',
  eyebrowStyle,
  titleStyle,
  badge
}) => {
  const { user } = useAuth();

  // Resolve authentic canonical display name strictly from current logged-in user
  const rawName = (
    user?.full_name ||
    user?.name ||
    user?.displayName ||
    user?.username ||
    (user?.email ? user.email.split('@')[0] : '')
  ).trim();

  const isExecutive = variant === 'executive';
  const canonicalName = rawName
    ? (isExecutive ? formatExecutiveName(rawName) : rawName.toUpperCase())
    : '';

  // Unique session key for current user (resets on user switch or logout)
  const userIdKey = user?.uid || (user?.id ? `id_${user.id}` : null) || (user?.email ? `email_${user.email}` : null) || (canonicalName ? `name_${canonicalName}` : null);

  const fullText = canonicalName ? `${prefix}, ${canonicalName}` : prefix;
  const prefixLength = prefix.length;
  const prefixAndCommaLength = prefixLength + 2; // length of `${prefix}, `

  const [displayedCount, setDisplayedCount] = useState<number>(0);
  const [isTyping, setIsTyping] = useState<boolean>(true);
  const lastAnimatedUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    // If no authenticated user or empty session yet, wait
    if (!userIdKey && !canonicalName) {
      setDisplayedCount(0);
      setIsTyping(true);
      lastAnimatedUserIdRef.current = null;
      return;
    }

    // If already animated for this specific user session, preserve full text
    if (lastAnimatedUserIdRef.current === userIdKey) {
      setDisplayedCount(fullText.length);
      setIsTyping(false);
      return;
    }

    // New user session detected: trigger letter-by-letter typewriter animation
    lastAnimatedUserIdRef.current = userIdKey;
    setDisplayedCount(0);
    setIsTyping(true);

    let count = 0;
    const typingInterval = setInterval(() => {
      count++;
      if (count <= fullText.length) {
        setDisplayedCount(count);
      } else {
        clearInterval(typingInterval);
        setTimeout(() => setIsTyping(false), 700); // Hide caret after typing finishes
      }
    }, 35); // 35ms per character typing animation

    return () => {
      clearInterval(typingInterval);
    };
  }, [userIdKey, fullText, canonicalName]);

  // Revealed slices
  const revealedPrefix = fullText.slice(0, Math.min(displayedCount, prefixLength));
  const hasCommaOnly = displayedCount === prefixLength + 1;
  const hasCommaAndSpace = displayedCount >= prefixAndCommaLength;

  const revealedName = displayedCount > prefixAndCommaLength
    ? canonicalName.slice(0, displayedCount - prefixAndCommaLength)
    : '';

  // Responsive font sizing based on canonicalName character length for line 2
  const nameLen = canonicalName.length;
  let nameFontClasses = "text-2xl sm:text-3xl md:text-4xl";
  if (nameLen > 28) {
    nameFontClasses = "text-base sm:text-lg md:text-xl";
  } else if (nameLen > 18) {
    nameFontClasses = "text-lg sm:text-xl md:text-2xl";
  } else if (nameLen > 12) {
    nameFontClasses = "text-xl sm:text-2xl md:text-3xl";
  }

  const safeNameClassName = (nameClassName || '')
    .replace(/\bbreak-words\b/g, '')
    .replace(/\bbreak-all\b/g, '')
    .replace(/\bwhitespace-\S+\b/g, '')
    .trim();

  if (isExecutive) {
    let execFontClasses = "text-2xl sm:text-[30px]";
    if (nameLen > 28) {
      execFontClasses = "text-lg sm:text-xl";
    } else if (nameLen > 18) {
      execFontClasses = "text-xl sm:text-2xl";
    }

    const eyebrowColor =
      tone === 'dark'
        ? 'text-slate-300/80'
        : tone === 'light'
          ? 'text-slate-500'
          : 'text-slate-500 dark:text-slate-400';

    const titleColor =
      tone === 'dark'
        ? 'text-white'
        : tone === 'light'
          ? 'text-slate-900'
          : 'text-slate-900 dark:text-white';

    return (
      <div className={`space-y-0.5 max-w-full block ${className}`}>
        <div
          style={eyebrowStyle}
          className={`text-xs sm:text-[13px] font-medium flex items-center ${eyebrowColor}`}
        >
          <span>
            {revealedPrefix}
            {(hasCommaOnly || hasCommaAndSpace) ? ',' : ''}
          </span>
          {isTyping && displayedCount <= prefixAndCommaLength && (
            <span className="inline-block w-[2px] h-[0.95em] ml-1 bg-brand-400 animate-pulse rounded-xs align-middle" />
          )}
        </div>

        {canonicalName && (
          <div className="flex flex-wrap items-center gap-2.5 max-w-full">
            <h1
              style={titleStyle}
              className={`font-display font-bold tracking-[-0.025em] whitespace-nowrap overflow-hidden text-ellipsis max-w-full leading-[1.15] ${titleColor} ${execFontClasses} ${safeNameClassName}`}
              title={canonicalName}
            >
              <span>{revealedName}</span>
              {isTyping && displayedCount > prefixAndCommaLength && (
                <span className="inline-block w-[2px] h-[0.82em] ml-1 bg-brand-400 animate-pulse rounded-xs align-middle" />
              )}
            </h1>
            {badge}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={`space-y-1 sm:space-y-1.5 max-w-full block ${className}`}>
      {/* Line 1: WELCOME BACK, */}
      <div className="text-xs sm:text-sm font-extrabold tracking-wider uppercase text-slate-300 flex items-center">
        <span>
          {revealedPrefix}
          {(hasCommaOnly || hasCommaAndSpace) ? ',' : ''}
        </span>
        {isTyping && displayedCount <= prefixAndCommaLength && (
          <span className="inline-block w-[2px] h-[1em] ml-1 bg-brand-400 animate-pulse rounded-xs align-middle" />
        )}
      </div>

      {/* Line 2: USER / ADMIN / STAFF NAME (Below line 1 with slight start indent & balanced size) */}
      {canonicalName && (
        <h1
          className={`font-black uppercase tracking-tight whitespace-nowrap overflow-hidden text-ellipsis max-w-full block leading-tight pl-1 sm:pl-1.5 ${nameFontClasses} ${safeNameClassName}`}
          title={canonicalName}
        >
          <span>{revealedName}</span>
          {isTyping && displayedCount > prefixAndCommaLength && (
            <span className="inline-block w-[2.5px] sm:w-[3px] h-[0.85em] ml-1 bg-brand-400 animate-pulse rounded-xs align-middle shadow-[0_0_8px_rgba(129,140,248,0.8)]" />
          )}
        </h1>
      )}
    </div>
  );
};
