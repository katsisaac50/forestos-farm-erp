
'use client';

import { useState, useEffect, type FormEvent } from 'react';
import { useSession } from '@/lib/session-context';
import { ApiError } from '@/lib/api';
import { useRouter } from 'next/navigation';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const router = useRouter();
  const { status, login } = useSession();

  useEffect(() => {
    if (status === 'authenticated') {
      router.replace('/');
    }
  }, [status, router]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();

    if (busy) return;

    setBusy(true);
    setError('');

    try {
      const result = await login({
        email: email.trim(),
        password,
      });

      if (result === 'authenticated') {
        router.replace('/');
        return;
      }

      if (result === 'unavailable') {
        setError(
          'ForestOS is temporarily unavailable. Please try again shortly.'
        );
        return;
      }

      setError('Sign in could not be completed. Please try again.');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.kind === 'network' || err.status >= 500) {
          setError(
            'Unable to connect to ForestOS. Check your internet connection and try again.'
          );
        } else if (err.status === 401) {
          setError('The email address or password is incorrect.');
        } else if (err.status === 429) {
          setError(
            'Too many sign-in attempts. Please wait before trying again.'
          );
        } else {
          setError('Sign in could not be completed. Please try again.');
        }
      } else {
        setError('An unexpected error occurred. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="loginPage">
      <div className="loginBackground" aria-hidden="true" />
      <div className="loginOverlay" aria-hidden="true" />

      <div className="loginLayout">

        {/* Brand identity */}
        <header className="loginBrand">
          <div className="loginBrandIcon" aria-hidden="true">
            <svg
              viewBox="0 0 48 48"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                d="M24 4L9 25H18L10 36H21V45H27V36H38L30 25H39L24 4Z"
                fill="currentColor"
              />
              <path
                d="M24 21V42"
                stroke="#173D2A"
                strokeWidth="2"
              />
            </svg>
          </div>

          <div>
            <div className="loginBrandName">ForestOS</div>
            <div className="loginBrandSubtitle">
              FORESTRY MANAGEMENT SYSTEM
            </div>
          </div>
        </header>

        {/* Login content */}
        <section className="loginCard" aria-labelledby="loginHeading">

          <div className="loginCardTop">
            <span className="loginEyebrow">
              SECURE ACCESS
            </span>

            <div className="loginStatus">
              <span className="loginStatusDot" />
              SECURE PORTAL
            </div>
          </div>

          <div className="loginHeading">
            <h1 id="loginHeading">Welcome back.</h1>
            <p>
              Sign in to access your farm operations,
              resources and management workspace.
            </p>
          </div>

          <form onSubmit={submit} className="loginForm">

            <div className="loginField">
              <label htmlFor="loginEmail">
                Email address
              </label>

              <div className="loginInputWrap">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  aria-hidden="true"
                >
                  <rect x="3" y="5" width="18" height="14" rx="2" />
                  <path d="m3 7 9 6 9-6" />
                </svg>

                <input
                  id="loginEmail"
                  type="email"
                  name="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  disabled={busy}
                />
              </div>
            </div>

            <div className="loginField">
              <div className="loginPasswordLabel">
                <label htmlFor="loginPassword">
                  Password
                </label>
              </div>

              <div className="loginInputWrap">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  aria-hidden="true"
                >
                  <rect x="4" y="10" width="16" height="11" rx="2" />
                  <path d="M8 10V7a4 4 0 0 1 8 0v3" />
                </svg>

                <input
                  id="loginPassword"
                  type={showPassword ? 'text' : 'password'}
                  name="password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                  disabled={busy}
                />

                <button
                  type="button"
                  className="loginPasswordToggle"
                  onClick={() => setShowPassword(v => !v)}
                  aria-label={
                    showPassword ? 'Hide password' : 'Show password'
                  }
                  aria-pressed={showPassword}
                  disabled={busy}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            {error && (
              <div
                className="loginError"
                role="alert"
                aria-live="assertive"
              >
                <span aria-hidden="true">!</span>
                {error}
              </div>
            )}

            <button
              type="submit"
              className="loginSubmit"
              disabled={busy || !email.trim() || !password}
            >
              {busy ? (
                <>
                  <span className="loginSpinner" />
                  Authenticating...
                </>
              ) : (
                <>
                  Sign in to ForestOS
                  <span aria-hidden="true">→</span>
                </>
              )}
            </button>
          </form>

          <div className="loginSecurity">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              aria-hidden="true"
            >
              <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" />
              <path d="m9 12 2 2 4-4" />
            </svg>

            <span>
              Protected access · Authorised accounts only
            </span>
          </div>
        </section>

        {/* Footer */}
        <footer className="loginFooter">
          <span>© {new Date().getFullYear()} ForestOS</span>
          <span>Enterprise Forestry Management</span>
        </footer>

      </div>
    </main>
  );
}
