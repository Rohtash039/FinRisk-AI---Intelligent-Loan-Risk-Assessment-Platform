import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { getGoogleAuthConfigRequest } from '../../services/authService';
import { formatApiError } from '../../services/apiClient';

const GIS_SCRIPT_ID = 'google-identity-services';
const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

function loadGoogleScript() {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) {
      resolve();
      return;
    }
    const existing = document.getElementById(GIS_SCRIPT_ID);
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Google script')), {
        once: true,
      });
      return;
    }
    const script = document.createElement('script');
    script.id = GIS_SCRIPT_ID;
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Google Sign-In SDK.'));
    document.head.appendChild(script);
  });
}

function GoogleMark() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09A6.97 6.97 0 0 1 5.49 12c0-.72.13-1.43.35-2.09V7.07H2.18A10.97 10.97 0 0 0 1 12c0 1.77.42 3.45 1.18 4.93l3.66-2.84z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

/**
 * Real Google Identity Services (GIS) Sign-In button.
 * Verifies ID tokens server-side via POST /api/v1/auth/google.
 * Never simulates OAuth when GOOGLE_CLIENT_ID is not configured.
 */
export function GoogleSignInButton({ onCredential, onError, disabled = false, label = 'Sign in with Google' }) {
  const [clientId, setClientId] = useState(import.meta.env.VITE_GOOGLE_CLIENT_ID || '');
  const [enabled, setEnabled] = useState(Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID));
  const [gisReady, setGisReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [configNotice, setConfigNotice] = useState('');
  const gsiContainerRef = useRef(null);

  useEffect(() => {
    let active = true;
    getGoogleAuthConfigRequest()
      .then((cfg) => {
        if (!active || !cfg) return;
        setEnabled(Boolean(cfg.enabled && cfg.clientId));
        setClientId(cfg.clientId || '');
      })
      .catch(() => {
        // Backend offline or unavailable — keep button honest via click message
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled || !clientId) return;
    let active = true;

    loadGoogleScript()
      .then(() => {
        if (!active || !window.google?.accounts?.id) return;
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: async (response) => {
            if (!response?.credential) {
              onError?.('Google did not return a valid sign-in credential.');
              return;
            }
            setLoading(true);
            try {
              await onCredential(response.credential);
            } catch (err) {
              onError?.(formatApiError(err));
            } finally {
              setLoading(false);
            }
          },
        });
        if (gsiContainerRef.current) {
          gsiContainerRef.current.innerHTML = '';
          window.google.accounts.id.renderButton(gsiContainerRef.current, {
            theme: 'outline',
            size: 'large',
            shape: 'pill',
            text: label.toLowerCase().includes('continue') ? 'continue_with' : 'signin_with',
            width: Math.min(340, gsiContainerRef.current.offsetWidth || 340),
          });
        }
        setGisReady(true);
      })
      .catch((err) => {
        if (active) setConfigNotice(err.message);
      });

    return () => {
      active = false;
    };
  }, [enabled, clientId, onCredential, onError, label]);

  const handleFallbackClick = () => {
    if (!enabled || !clientId) {
      setConfigNotice(
        'Google Sign-In requires GOOGLE_CLIENT_ID in backend/.env. Use Work Email & Password or configure OAuth.'
      );
      return;
    }
    if (window.google?.accounts?.id) {
      window.google.accounts.id.prompt();
    }
  };

  return (
    <div className="w-full">
      {enabled && clientId ? (
        <div className="relative flex min-h-[40px] w-full items-center justify-center">
          <div ref={gsiContainerRef} className={gisReady ? 'w-full flex justify-center' : 'hidden'} />
          {!gisReady || loading ? (
            <button
              type="button"
              disabled={disabled || loading}
              onClick={handleFallbackClick}
              className="flex h-9 w-full items-center justify-center gap-2.5 rounded-full border border-[#E7E5E0] bg-white px-4 text-[12.5px] font-medium text-[#172033] shadow-sm transition-colors hover:bg-[#FAF9F6] disabled:opacity-60"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin text-[#2864D7]" /> : <GoogleMark />}
              <span>{loading ? 'Verifying Google account...' : label}</span>
            </button>
          ) : null}
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled}
          onClick={handleFallbackClick}
          className="flex h-9 w-full items-center justify-center gap-2.5 rounded-full border border-[#E7E5E0] bg-white px-4 text-[12.5px] font-medium text-[#172033] shadow-sm transition-colors hover:bg-[#FAF9F6] disabled:opacity-60"
        >
          <GoogleMark />
          <span>{label}</span>
        </button>
      )}

      {configNotice ? (
        <p role="status" className="mt-1.5 text-center text-[10.5px] leading-snug text-[#72777F]">
          {configNotice}
        </p>
      ) : null}
    </div>
  );
}
