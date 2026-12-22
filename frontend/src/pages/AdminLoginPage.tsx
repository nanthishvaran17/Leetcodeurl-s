import React, { useState } from 'react';
import { Shield, Key, Mail, Eye, EyeOff, Loader2, AlertCircle } from 'lucide-react';
import api from '../services/api';
import { setAdminOtpVerified } from '../utils/adminOtpAuth';
import { useAuth } from '../context/AuthContext';

export const AdminLoginPage = () => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [otp, setOtp] = useState('');
  const [otpFocused, setOtpFocused] = useState(false);
  const [step, setStep] = useState<'CREDENTIALS' | 'OTP'>('CREDENTIALS');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [targetEmail, setTargetEmail] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const { login } = useAuth();

  const completeAdminAuth = (payload: any) => {
    const token = payload.access_token;
    if (payload.refresh_token) {
      localStorage.setItem('refresh_token', payload.refresh_token);
    }
    setAdminOtpVerified(true);
    sessionStorage.setItem('admin_login_portal', 'true');
    localStorage.setItem('admin_login_portal', 'true');
    const userWithOtp = {
      ...(payload.user || { username, role: 'super admin' }),
      admin_otp_verified: true,
    };
    login(token, userWithOtp);
    window.location.hash = '#/dev-studio';
    window.location.pathname = '/';
  };

  const handleCredentialSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const res = await api.post('/auth/admin-login', { username: username.trim(), password });
      if (res.data?.success && res.data?.access_token) {
        completeAdminAuth(res.data);
        return;
      } else if (res.data?.success && res.data?.otp_required) {
        setStep('OTP');
        const emailStr = res.data.email || res.data.masked_email || '';
        setTargetEmail(emailStr);
        setSuccessMsg(res.data.message || `Verification code sent to ${emailStr}`);
      }
    } catch (err: any) {
      setError(err.response?.data?.detail || 'Invalid credentials or unauthorized access.');
    } finally {
      setLoading(false);
    }
  };

  const handleOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const res = await api.post('/auth/admin-verify-otp', { username: username.trim(), password, otp });
      if (res.data?.success && res.data?.access_token) {
        completeAdminAuth(res.data);
      }
    } catch (err: any) {
      setError(err.response?.data?.detail || 'Invalid OTP code. Please check and try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0F1115] text-slate-900 dark:text-slate-200 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-sm p-6 sm:p-8 relative">
          <div className="text-center mb-6">
            <div className="w-12 h-12 bg-brand-50 dark:bg-slate-900 rounded-xl border border-brand-200 dark:border-slate-800 flex items-center justify-center mx-auto mb-3">
              <Shield className="w-6 h-6 text-brand-600 dark:text-brand-400" />
            </div>
            <h1 className="text-2xl font-semibold text-slate-900 dark:text-white tracking-tight">Admin Portal</h1>
            <p className="text-slate-600 dark:text-slate-400 text-sm mt-1">Secure access for authorized administrators</p>
          </div>

          {error && (
            <div role="alert" className="mb-5 p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 rounded-lg flex items-start gap-2.5 text-rose-700 dark:text-rose-200 text-sm">
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <p>{error}</p>
            </div>
          )}
          {successMsg && (
            <div role="status" className="mb-5 p-3 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/60 rounded-lg flex items-start gap-2.5 text-emerald-700 dark:text-emerald-200 text-sm">
              <Mail className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <p>{successMsg}</p>
            </div>
          )}

          {step === 'CREDENTIALS' ? (
            <form onSubmit={handleCredentialSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="admin-username" className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                  Username or Email
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Mail className="w-4 h-4" />
                  </div>
                  <input
                    id="admin-username"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    autoComplete="username"
                    required
                    className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg pl-9 pr-3 text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-brand-500"
                    placeholder="Admin username or email"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="admin-password" className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                  Password
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Key className="w-4 h-4" />
                  </div>
                  <input
                    id="admin-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                    className="w-full h-10 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg pl-9 pr-10 text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-brand-500"
                    placeholder="Enter password"
                  />
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="no-tap-scale absolute inset-y-0 right-0 px-3 flex items-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || !username.trim() || !password}
                className="w-full h-10 bg-brand-600 hover:bg-brand-700 text-white font-medium text-sm rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Continue</span>}
              </button>
            </form>
          ) : (
            <form onSubmit={handleOtpSubmit} className="space-y-4">
              <div className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
                <Mail className="w-4 h-4 shrink-0 text-brand-600 dark:text-brand-400 mt-0.5" />
                <div>
                  <p className="font-semibold text-slate-900 dark:text-white">Enter 6-Digit Verification Code</p>
                  <p className="mt-0.5 text-slate-600 dark:text-slate-300">
                    Sent to <span className="text-slate-900 dark:text-white font-mono font-semibold">{targetEmail || 'your email'}</span>
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <label htmlFor="admin-otp-input" className="text-xs font-semibold text-slate-700 dark:text-slate-300 block text-center">
                  Verification Code
                </label>
                <div className="relative">
                  <input
                    id="admin-otp-input"
                    aria-label="6-digit verification code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]*"
                    maxLength={6}
                    value={otp}
                    onFocus={() => setOtpFocused(true)}
                    onBlur={() => setOtpFocused(false)}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    required
                    autoFocus
                    className="absolute inset-0 w-full h-full opacity-0 z-20 cursor-text"
                    placeholder="000000"
                  />

                  <div className={`grid grid-cols-6 gap-2 py-1 rounded-lg ${otpFocused ? 'ring-2 ring-brand-500/40' : ''}`}>
                    {[0, 1, 2, 3, 4, 5].map((index) => {
                      const char = otp[index] || '';
                      const isCurrent = otp.length === index;
                      const isFilled = Boolean(char);

                      return (
                        <div
                          key={index}
                          className={`h-12 flex items-center justify-center rounded-lg font-mono text-xl font-semibold select-none border ${isCurrent && otpFocused
                            ? 'border-brand-500 bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                            : isFilled
                              ? 'border-slate-400 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white'
                              : 'border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 text-slate-400 dark:text-slate-500'
                            }`}
                        >
                          {char || '•'}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || otp.length < 6}
                className="w-full h-10 bg-brand-600 hover:bg-brand-700 text-white font-medium text-sm rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Verify and Open Developer Studio</span>}
              </button>

              <button
                type="button"
                onClick={() => {
                  setStep('CREDENTIALS');
                  setOtp('');
                  setError('');
                  setSuccessMsg('');
                }}
                className="w-full text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white text-sm transition-colors py-2 cursor-pointer"
              >
                Back to credentials
              </button>
            </form>
          )}

          <div className="pt-4 text-center border-t border-slate-200 dark:border-slate-800 mt-5">
            <a
              href="/#/dashboard"
              className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors inline-flex items-center gap-1.5 cursor-pointer"
            >
              Return to Portal
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
