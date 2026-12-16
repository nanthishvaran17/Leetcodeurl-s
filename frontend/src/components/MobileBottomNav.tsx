import React, { useState, useEffect, useRef } from 'react';
import {
  LayoutDashboard,
  Trophy,
  GraduationCap,
  UserCheck,
  Users,
  UserCircle,
  FileSpreadsheet,
  MessageSquare,
} from 'lucide-react';
import { prefetchRoute } from '../utils/pagePrefetch';
import { triggerHaptic } from '../utils/haptics';

interface MobileBottomNavProps {
  activeTab?: string;
  setActiveTab?: (tab: string) => void;
  onOpenShareCard?: () => void;
  onOpenAiWidget?: () => void;
  isAuthenticated?: boolean;
  userRole?: string;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeTab = 'dashboard',
  setActiveTab,
  isAuthenticated = true,
  userRole = ''
}) => {
  const [isVisible, setIsVisible] = useState(true);
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [forceHidden, setForceHidden] = useState(false);
  const lastScrollY = useRef(0);
  const scrollIdleTimer = useRef<NodeJS.Timeout | null>(null);

  // 1. Auto-hide on mobile software keyboard open using visualViewport
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const checkViewport = () => {
      if (window.visualViewport) {
        const heightDiff = window.innerHeight - window.visualViewport.height;
        setIsKeyboardOpen(heightDiff > 140);
      }
    };

    window.visualViewport?.addEventListener('resize', checkViewport);
    window.visualViewport?.addEventListener('scroll', checkViewport);

    const onFocusIn = (e: FocusEvent) => {
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea') {
        // Double check after keyboard transition
        setTimeout(() => {
          if (window.visualViewport) {
            const heightDiff = window.innerHeight - window.visualViewport.height;
            if (heightDiff > 140) setIsKeyboardOpen(true);
          } else {
            setIsKeyboardOpen(true);
          }
        }, 300);
      }
    };

    const onFocusOut = () => {
      setTimeout(() => {
        const activeTag = document.activeElement?.tagName?.toLowerCase();
        if (activeTag !== 'input' && activeTag !== 'textarea') {
          setIsKeyboardOpen(false);
        }
      }, 200);
    };

    window.addEventListener('focusin', onFocusIn);
    window.addEventListener('focusout', onFocusOut);

    return () => {
      window.visualViewport?.removeEventListener('resize', checkViewport);
      window.visualViewport?.removeEventListener('scroll', checkViewport);
      window.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('focusout', onFocusOut);
    };
  }, []);

  // 2. Custom event listeners and DOM observer to hide bottom nav during modals / dialogs
  useEffect(() => {
    const checkModals = () => {
      if (typeof document === 'undefined') return;
      const hasModal = 
        document.body.classList.contains('hide-mobile-bottom-nav') ||
        !!document.querySelector('[role="dialog"]') ||
        !!document.querySelector('[data-modal-active="true"]') ||
        !!document.querySelector('.modal-backdrop');
      setForceHidden(hasModal);
    };

    checkModals();

    const handleHide = () => setForceHidden(true);
    const handleShow = () => {
      setTimeout(checkModals, 50);
    };

    window.addEventListener('hide_mobile_bottom_nav', handleHide);
    window.addEventListener('show_mobile_bottom_nav', handleShow);

    // Watch for modal mounts/unmounts & explicit body class changes without scanning on every UI class toggle
    let mutationRaf: number | null = null;
    const scheduleCheck = () => {
      if (mutationRaf !== null) return;
      mutationRaf = window.requestAnimationFrame(() => {
        checkModals();
        mutationRaf = null;
      });
    };

    const observer = new MutationObserver(scheduleCheck);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-modal-active', 'role', 'aria-modal']
    });

    const bodyClassObserver = new MutationObserver(scheduleCheck);
    bodyClassObserver.observe(document.body, {
      attributes: true,
      attributeFilter: ['class']
    });

    return () => {
      window.removeEventListener('hide_mobile_bottom_nav', handleHide);
      window.removeEventListener('show_mobile_bottom_nav', handleShow);
      if (mutationRaf !== null) window.cancelAnimationFrame(mutationRaf);
      observer.disconnect();
      bodyClassObserver.disconnect();
    };
  }, []);

  // 3. Hide on fast scroll down, restore on scroll up, idle, or bottom of page
  useEffect(() => {
    let ticking = false;

    const handleScroll = () => {
      if (!ticking) {
        window.requestAnimationFrame(() => {
          const currentScrollY = window.scrollY;
          const windowHeight = window.innerHeight;
          const docHeight = document.documentElement.scrollHeight;
          const isNearBottom = currentScrollY + windowHeight >= docHeight - 70;
          const isNearTop = currentScrollY <= 80;

          if (isNearTop || isNearBottom) {
            setIsVisible(true);
          } else if (currentScrollY > lastScrollY.current + 25 && currentScrollY > 150) {
            setIsVisible(false); // Scrolling down
          } else if (currentScrollY < lastScrollY.current - 10) {
            setIsVisible(true); // Scrolling up
          }
          lastScrollY.current = currentScrollY;
          ticking = false;

          // Always restore visibility when scrolling pauses for 1.2s so user is never stranded
          if (scrollIdleTimer.current) clearTimeout(scrollIdleTimer.current);
          scrollIdleTimer.current = setTimeout(() => {
            setIsVisible(true);
          }, 1200);
        });
        ticking = true;
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
      if (scrollIdleTimer.current) clearTimeout(scrollIdleTimer.current);
    };
  }, []);

  // Role-aware middle tab
  const role = (userRole || '').trim().toLowerCase();
  const isPlacement = ['placement coordinator', 'placement_coordinator', 'placement officer', 'placement_officer'].includes(role);
  const isHODorAdmin = isPlacement || ['hod', 'principal', 'director', 'admin', 'administrator', 'super admin', 'super_admin'].includes(role);
  const isFaculty = ['faculty', 'staff', 'professor', 'faculty mentor', 'staff mentor', 'faculty_mentor', 'staff_mentor'].includes(role);

  // Mentees cohort for Placement Coordinator, Prestige Graduation Cap for HOD, Faculty Badge for Faculty, Users Roster for Students
  const middleTab = isPlacement
    ? { id: 'staff-dashboard', label: 'Mentees', icon: Users }
    : isHODorAdmin
    ? { id: 'hod-command-center', label: 'HOD Hub', icon: GraduationCap }
    : isFaculty
    ? { id: 'faculty-action-center', label: 'Faculty', icon: UserCheck }
    : { id: 'students', label: 'Roster', icon: Users };

  const isStudent = role === 'student';
  const tabs = isStudent
    ? [
        { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
        { id: 'messages', label: 'Messages', icon: MessageSquare },
        { id: 'public', label: 'Rankings', icon: Trophy },
        { id: 'account-settings', label: 'Profile', icon: UserCircle },
      ]
    : [
        { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
        { id: 'weekly-contest', label: 'Contest', icon: Trophy },
        middleTab,
        { id: 'reports', label: 'Reports', icon: FileSpreadsheet },
        { id: 'account-settings', label: 'Profile', icon: UserCircle },
      ];

  const handleTabClick = (tabId: string) => {
    triggerHaptic('selection');
    if (setActiveTab) {
      setActiveTab(tabId);
    }
  };

  if (!isAuthenticated) {
    return null;
  }

  const shouldShow = isVisible && !isKeyboardOpen && !forceHidden;

  return (
    <nav
      aria-label="Mobile Bottom Island Navigation"
      className={`md:hidden fixed bottom-[max(1rem,env(safe-area-inset-bottom,1rem))] inset-x-3.5 z-40 max-w-[390px] mx-auto transition-all duration-300 transform ${
        shouldShow ? 'translate-y-0 opacity-100' : 'translate-y-24 opacity-0 pointer-events-none'
      }`}
    >
      <div className="mobile-bottom-nav-island relative h-[64px] rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 shadow-sm px-2.5 py-1.5 flex items-center justify-around">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = 
            activeTab === tab.id ||
            (tab.id === 'dashboard' && (activeTab === 'landing' || activeTab === '')) ||
            (tab.id === 'students' && (activeTab === 'roster' || activeTab === 'leaderboard' || activeTab === 'public')) ||
            (tab.id === 'account-settings' && (activeTab === 'account' || activeTab === 'profile-settings')) ||
            (tab.id === 'hod-command-center' && (activeTab === 'hod' || activeTab === 'command-center')) ||
            (tab.id === 'faculty-action-center' && activeTab === 'faculty') ||
            (tab.id === 'reports' && (activeTab === 'reports' || activeTab === 'export'));

          return (
            <button
              key={tab.id}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              onMouseEnter={() => prefetchRoute(tab.id)}
              onTouchStart={() => prefetchRoute(tab.id)}
              onClick={() => handleTabClick(tab.id)}
              className={`relative flex flex-col items-center justify-center flex-1 h-full py-1 px-1 rounded-lg transition-colors select-none cursor-pointer touch-manipulation ${
                isActive
                  ? 'text-brand-600 dark:text-brand-400 font-semibold'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <div
                className={`relative px-3 py-1 rounded-lg transition-colors flex items-center justify-center ${
                  isActive
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-brand-700 dark:text-blue-300'
                    : 'bg-transparent'
                }`}
              >
                <Icon
                  className={`w-[19px] h-[19px] ${
                    isActive ? 'stroke-[2.2px]' : 'stroke-[1.8px]'
                  }`}
                />
              </div>

              <span
                className={`text-[11px] tracking-tight mt-0.5 leading-none ${
                  isActive
                    ? 'font-semibold text-brand-700 dark:text-blue-300'
                    : 'font-medium text-slate-600 dark:text-slate-300'
                }`}
              >
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
