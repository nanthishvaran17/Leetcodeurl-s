import React, { useState, useEffect } from 'react';
import { ShieldCheck, Eye, EyeOff, Loader2, AlertTriangle, CheckCircle2, Lock, User, Phone, Building2, Check } from 'lucide-react';
import api from '../services/api';
import { safeDisplayText } from '../utils/safeRender';

const SetupAccountPage: React.FC = () => {
  const token = (() => {
    const searchToken = new URLSearchParams(window.location.search).get('token');
    if (searchToken) return searchToken;
    const hashQuery = window.location.hash.includes('?') ? window.location.hash.split('?')[1] : '';
    return new URLSearchParams(hashQuery).get('token');
  })();
  const navigateToLogin = () => {
    window.location.href = '/#/landing';
  };

  const [activeStep, setActiveStep] = useState(1);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Profile Data
  const [fullName, setFullName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSuccess, setIsSuccess] = useState(false);

  useEffect(() => {
    if (!token) {
      setError('Invalid or missing setup token. Please open the link from your onboarding email.');
    }
  }, [token]);

  const getPasswordReqs = (pw: string) => ({
    length: pw.length >= 8,
    upper: /[A-Z]/.test(pw),
    lower: /[a-z]/.test(pw),
    number: /[0-9]/.test(pw),
    special: /[^A-Za-z0-9]/.test(pw),
  });

  const pwReqs = getPasswordReqs(password);
  const allReqsMet = Boolean(password) && Object.values(pwReqs).every(Boolean);
  const strengthScore = Object.values(pwReqs).filter(Boolean).length;
  const strengthStr = !password ? 'None' : strengthScore <= 2 ? 'Weak' : strengthScore <= 4 ? 'Fair' : 'Strong';
  const passwordsMatch = Boolean(password) && password === confirmPassword;

  const handleNext = () => {
    setError(null);
    if (!token) {
      setError('Missing setup token. Please open a valid onboarding link.');
      return;
    }
    if (activeStep === 1) {
      if (!allReqsMet) return setError('Password must have 8+ chars, uppercase, lowercase, a number, and a special character.');
      if (!passwordsMatch) return setError('Passwords do not match.');
      setActiveStep(2);
    } else if (activeStep === 2) {
      if (fullName.trim().length < 2) return setError('Please enter your full legal name.');
      if (!/^[\d\s+\-()]{7,18}$/.test(phoneNumber.trim())) {
        return setError('Please enter a valid 7-15 digit phone number.');
      }
      setActiveStep(3);
    } else if (activeStep === 3) {
      setActiveStep(4);
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    if (!token) {
      setError('Invalid setup token.');
      return;
    }

    setIsSubmitting(true);
    try {
      await api.post('/auth/setup-account', {
        token,
        new_password: password,
        full_name: fullName.trim(),
        phone_number: phoneNumber.trim(),
      });
      setIsSuccess(true);
    } catch (err: any) {
      setError(err.response?.data?.detail || 'Failed to set up account. The link may have expired.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isSuccess) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0F1115] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white dark:bg-[#111827] rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 p-8 text-center">
          <div className="w-14 h-14 mx-auto rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center mb-5">
            <CheckCircle2 className="w-7 h-7" />
          </div>
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-white mb-2">Your account is ready</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mb-6">
            Your profile has been activated. You can now sign in to Nandha LeetCode Tracker.
          </p>
          <button
            type="button"
            onClick={navigateToLogin}
            className="w-full h-10 rounded-lg text-sm font-medium text-white bg-brand-600 hover:bg-brand-700 transition-colors cursor-pointer"
          >
            Go to Sign In
          </button>
        </div>
      </div>
    );
  }

  const steps = [
    { num: 1, title: 'Password' },
    { num: 2, title: 'Profile' },
    { num: 3, title: 'Scope' },
    { num: 4, title: 'Review' },
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0F1115] flex items-center justify-center p-4 py-10">
      <div className="max-w-xl w-full bg-white dark:bg-[#111827] rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 overflow-hidden">
        {/* Header */}
        <div className="p-6 text-center border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
          <div className="w-12 h-12 mx-auto rounded-xl bg-brand-600 text-white flex items-center justify-center mb-3">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white">Account Onboarding</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
            Complete the steps below to activate your institutional account.
          </p>
        </div>

        {/* Stepper */}
        <div className="px-6 pt-6 pb-2">
          <div className="flex items-start justify-between relative">
            <div className="absolute left-8 right-8 top-4 h-0.5 bg-slate-200 dark:bg-slate-800 z-0" />
            {steps.map((step) => (
              <div key={step.num} className="relative z-10 flex flex-col items-center gap-1.5 bg-white dark:bg-[#111827] px-2">
                <div
                  className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold ${
                    activeStep === step.num
                      ? 'bg-brand-600 text-white'
                      : activeStep > step.num
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {activeStep > step.num ? <Check className="w-4 h-4" /> : step.num}
                </div>
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">{step.title}</span>
              </div>
            ))}
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (activeStep < 4) handleNext();
            else handleSubmit(e);
          }}
          className="p-6 space-y-5"
        >
          {error && (
            <div
              role="alert"
              className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 flex items-start gap-2.5 text-rose-800 dark:text-rose-200"
            >
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div className="text-xs font-medium">{safeDisplayText(error)}</div>
            </div>
          )}

          {/* STEP 1: PASSWORD */}
          {activeStep === 1 && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="setup-password" className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  New Password *
                </label>
                <div className="relative w-full">
                  <input
                    id="setup-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter strong password"
                    autoComplete="new-password"
                    className="w-full h-10 pl-3.5 pr-11 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:border-brand-600 outline-none"
                  />
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="no-tap-scale absolute right-1 top-0 h-10 w-10 flex items-center justify-center rounded-lg text-slate-500 hover:text-brand-600 dark:text-slate-400 dark:hover:text-brand-400 cursor-pointer"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">Password Strength</span>
                  <span
                    className={`text-xs font-semibold ${
                      !password
                        ? 'text-slate-500'
                        : strengthStr === 'Strong'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : strengthStr === 'Fair'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    {strengthStr}
                  </span>
                </div>

                <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-200 ${
                      !password
                        ? 'w-0'
                        : strengthScore <= 2
                          ? 'bg-rose-600 w-1/3'
                          : strengthScore <= 4
                            ? 'bg-amber-600 w-2/3'
                            : 'bg-emerald-600 w-full'
                    }`}
                  />
                </div>

                <div className="grid grid-cols-2 gap-1.5 pt-1 text-xs font-medium">
                  <div className={`flex items-center gap-1.5 ${pwReqs.length ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-400'}`}>
                    <Lock className="w-3.5 h-3.5 shrink-0" /> Min 8 characters
                  </div>
                  <div className={`flex items-center gap-1.5 ${pwReqs.upper ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-400'}`}>
                    <Lock className="w-3.5 h-3.5 shrink-0" /> Uppercase letter
                  </div>
                  <div className={`flex items-center gap-1.5 ${pwReqs.lower ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-400'}`}>
                    <Lock className="w-3.5 h-3.5 shrink-0" /> Lowercase letter
                  </div>
                  <div className={`flex items-center gap-1.5 ${pwReqs.number && pwReqs.special ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-400'}`}>
                    <Lock className="w-3.5 h-3.5 shrink-0" /> Number &amp; special char
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="setup-confirm-password" className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Confirm Password *
                </label>
                <div className="relative">
                  <input
                    id="setup-confirm-password"
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    autoComplete="new-password"
                    className="w-full h-10 pl-3.5 pr-11 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:border-brand-600 outline-none"
                  />
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    className="no-tap-scale absolute right-1 top-0 h-10 w-10 flex items-center justify-center rounded-lg text-slate-500 hover:text-brand-600 dark:text-slate-400 dark:hover:text-brand-400 cursor-pointer"
                    aria-label={showConfirmPassword ? 'Hide confirmation password' : 'Show confirmation password'}
                  >
                    {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: PROFILE INFO */}
          {activeStep === 2 && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="setup-fullname" className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Full Legal Name *
                </label>
                <div className="relative">
                  <div className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none">
                    <User className="w-4 h-4" />
                  </div>
                  <input
                    id="setup-fullname"
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Enter your full name"
                    autoComplete="name"
                    className="w-full h-10 pl-9 pr-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:border-brand-600 outline-none"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="setup-phone" className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Phone Number *
                </label>
                <div className="relative">
                  <div className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none">
                    <Phone className="w-4 h-4" />
                  </div>
                  <input
                    id="setup-phone"
                    type="tel"
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder="Enter contact phone number"
                    autoComplete="tel"
                    className="w-full h-10 pl-9 pr-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:border-brand-600 outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: INSTITUTIONAL SCOPE */}
          {activeStep === 3 && (
            <div className="space-y-4 text-center">
              <div className="w-12 h-12 mx-auto rounded-xl bg-slate-100 dark:bg-slate-800 text-brand-600 dark:text-brand-400 flex items-center justify-center">
                <Building2 className="w-6 h-6" />
              </div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Institutional Scope</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Your department and cohort permissions are assigned by the System Administrator and visible in Account Settings once signed in.
              </p>
              <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5 text-left">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                  <Lock className="w-4 h-4 text-brand-600 dark:text-brand-400" /> Managed Centrally
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Contact the institution administrator if your department or mentoring allocation needs updating.
                </p>
              </div>
            </div>
          )}

          {/* STEP 4: FINAL REVIEW */}
          {activeStep === 4 && (
            <div className="space-y-4">
              <div className="text-center">
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Review and Activate</h2>
                <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
                  Confirm your details below to activate your account.
                </p>
              </div>

              <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-left space-y-2.5">
                <div className="flex justify-between items-center pb-2 border-b border-slate-200 dark:border-slate-800 text-xs">
                  <span className="text-slate-600 dark:text-slate-400 font-medium">Name</span>
                  <span className="font-semibold text-slate-900 dark:text-white">{fullName}</span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-600 dark:text-slate-400 font-medium">Phone</span>
                  <span className="font-semibold text-slate-900 dark:text-white">{phoneNumber}</span>
                </div>
              </div>
            </div>
          )}

          {/* Controls */}
          <div className="pt-2 flex gap-3">
            {activeStep > 1 && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setActiveStep(activeStep - 1);
                }}
                disabled={isSubmitting}
                className="h-10 px-4 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
              >
                Back
              </button>
            )}

            {activeStep < 4 ? (
              <button
                type="submit"
                disabled={!token}
                className="flex-1 h-10 rounded-lg text-sm font-medium text-white bg-brand-600 hover:bg-brand-700 transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Continue
              </button>
            ) : (
              <button
                type="submit"
                disabled={!token || isSubmitting}
                className="flex-1 h-10 rounded-lg text-sm font-medium text-white bg-brand-600 hover:bg-brand-700 transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Activating...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    <span>Activate Account</span>
                  </>
                )}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};

export default SetupAccountPage;
