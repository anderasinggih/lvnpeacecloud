import { ArrowLeft, Cloud, ShieldCheck } from 'lucide-react';

interface LegalPageProps {
  kind: 'privacy' | 'terms';
}

export function LegalPage({ kind }: LegalPageProps) {
  const isPrivacy = kind === 'privacy';

  return (
    <div className="min-h-[100svh] md:h-full md:overflow-y-auto px-4 pt-safe-sidebar pb-safe-sheet sm:py-12" style={{ background: 'var(--bg)', color: 'var(--ink)' }}>
      <div className="max-w-2xl mx-auto space-y-6 pb-safe">
        <div className="flex items-center justify-between">
          <a
            href="/"
            style={{ background: 'var(--surface)', color: 'var(--ink)' }}
            className="h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-80"
          >
            <ArrowLeft size={14} />
            <span>Back to LVN Drive</span>
          </a>
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold">
            <Cloud size={15} style={{ color: 'var(--primary)' }} />
            <span>LVN Drive</span>
          </div>
        </div>

        <article style={{ background: 'var(--card)' }} className="rounded-2xl b-all p-6 sm:p-8 space-y-5 selectable">
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
              style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
            >
              <ShieldCheck size={19} />
            </div>
            <div>
              <h1 className="text-lg font-semibold leading-tight">
                {isPrivacy ? 'Privacy Policy' : 'Terms of Service'}
              </h1>
              <p className="text-xs" style={{ color: 'var(--ink-3)' }}>
                Self-hosted personal Google Drive interface · Last updated December 2026
              </p>
            </div>
          </div>

          {isPrivacy ? (
            <div className="space-y-4 text-sm leading-relaxed" style={{ color: 'var(--ink-2)' }}>
              <p>
                <strong style={{ color: 'var(--ink)' }}>LVN Drive</strong> is a private, self-hosted cloud storage
                interface operated exclusively by its owner to browse, preview, organize, upload, and manage files
                stored in the owner&apos;s own Google Drive accounts.
              </p>

              <section className="space-y-1.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--ink)' }}>
                  1. Google User Data Accessed
                </h2>
                <p>
                  When connected via Google OAuth 2.0, LVN Drive requests access to your Google profile (email address,
                  display name, avatar) and Google Drive files (`drive` scope) solely to index file metadata locally in
                  your private MySQL/MariaDB database and proxy file operations (preview, upload, download, archive,
                  organize) directly between your browser and Google Drive.
                </p>
              </section>

              <section className="space-y-1.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--ink)' }}>
                  2. Storage, Encryption &amp; Security
                </h2>
                <p>
                  OAuth access and refresh tokens are encrypted at rest using AES-256-GCM before storage in your private
                  database. Authentication uses WebAuthn Passkeys (Face ID / Touch ID) and Argon2id-hashed recovery
                  phrases. File contents remain in Google Drive and are never sold, shared with third parties, or used
                  for advertising or AI training.
                </p>
              </section>

              <section className="space-y-1.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--ink)' }}>
                  3. Data Retention &amp; Revocation
                </h2>
                <p>
                  You can disconnect any linked Google Drive account at any time inside LVN Drive Settings, which
                  immediately deletes its encrypted OAuth tokens and local metadata index. You may also revoke access
                  directly from your Google Account Security settings.
                </p>
              </section>

              <section className="space-y-1.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--ink)' }}>
                  4. Google API Services User Data Policy
                </h2>
                <p>
                  LVN Drive&apos;s use and transfer of information received from Google APIs adheres to the{' '}
                  <a
                    href="https://developers.google.com/terms/api-services-user-data-policy"
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: 'var(--primary)' }}
                    className="underline"
                  >
                    Google API Services User Data Policy
                  </a>
                  , including the Limited Use requirements.
                </p>
              </section>
            </div>
          ) : (
            <div className="space-y-4 text-sm leading-relaxed" style={{ color: 'var(--ink-2)' }}>
              <p>
                <strong style={{ color: 'var(--ink)' }}>LVN Drive</strong> is a personal self-hosted web application
                provided &ldquo;as is&rdquo; for private cloud storage management by its instance owner.
              </p>

              <section className="space-y-1.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--ink)' }}>
                  1. Authorized Use
                </h2>
                <p>
                  Access to this instance is restricted to the configured owner and recipients of explicit public share
                  links created by the owner. Unauthorized access attempts are rate-limited and logged.
                </p>
              </section>

              <section className="space-y-1.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--ink)' }}>
                  2. Ownership &amp; Liability
                </h2>
                <p>
                  All files remain the sole property of the Google Drive account owner. Permanent deletions (including
                  emptying Trash) directly invoke the Google Drive API and cannot be reversed.
                </p>
              </section>
            </div>
          )}

          <div className="pt-4 b-t flex items-center justify-between text-xs" style={{ color: 'var(--ink-3)' }}>
            <span>LVN Drive · Personal Cloud Storage</span>
            <div className="flex items-center gap-3">
              <a href="/privacy" style={{ color: isPrivacy ? 'var(--primary)' : 'var(--ink-2)' }}>
                Privacy
              </a>
              <a href="/terms" style={{ color: !isPrivacy ? 'var(--primary)' : 'var(--ink-2)' }}>
                Terms
              </a>
            </div>
          </div>
        </article>
      </div>
    </div>
  );
}
