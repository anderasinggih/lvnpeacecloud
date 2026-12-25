import { ArrowLeft } from 'lucide-react';

interface LegalPageProps {
  kind: 'privacy' | 'terms';
}

export function LegalPage({ kind }: LegalPageProps) {
  const isPrivacy = kind === 'privacy';

  return (
    <div
      className="min-h-[100svh] md:h-full md:overflow-y-auto px-4 pt-safe-sidebar pb-safe-sheet sm:py-12"
      style={{ background: 'var(--bg)', color: 'var(--ink)' }}
    >
      <div className="max-w-xl mx-auto space-y-5 pb-safe">
        <div className="flex items-center justify-between">
          <a
            href="/"
            style={{ background: 'var(--surface)', color: 'var(--ink)' }}
            className="h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-80"
          >
            <ArrowLeft size={14} />
            <span>Back</span>
          </a>
          <span className="text-xs font-semibold tracking-tight">LVN Cloud</span>
        </div>

        <article style={{ background: 'var(--card)' }} className="rounded-2xl b-all p-6 sm:p-7 space-y-5 selectable">
          <div className="space-y-1">
            <h1 className="text-lg font-semibold leading-tight m-0">
              {isPrivacy ? 'Privacy Policy' : 'Terms of Service'}
            </h1>
            <p className="text-xs m-0" style={{ color: 'var(--ink-3)' }}>
              LVN Cloud · Updated December 2026
            </p>
          </div>

          {isPrivacy ? (
            <div className="space-y-4 text-[13.5px] leading-relaxed" style={{ color: 'var(--ink-2)' }}>
              <p className="m-0">
                LVN Cloud is a private personal cloud interface connected to your own Google Drive account.
              </p>

              <section className="space-y-1">
                <h2 className="text-[13px] font-semibold m-0" style={{ color: 'var(--ink)' }}>
                  Data we access
                </h2>
                <p className="m-0">
                  When you sign in with Google, LVN Cloud reads your basic profile and Google Drive file metadata to
                  display, preview, upload, and organize your files. File contents stay in your Google Drive.
                </p>
              </section>

              <section className="space-y-1">
                <h2 className="text-[13px] font-semibold m-0" style={{ color: 'var(--ink)' }}>
                  Security
                </h2>
                <p className="m-0">
                  OAuth tokens are encrypted at rest with AES-256-GCM. Sign-in uses Passkeys (Face ID / Touch ID) and
                  Argon2id-hashed passphrases. Nothing is shared, sold, or used for ads.
                </p>
              </section>

              <section className="space-y-1">
                <h2 className="text-[13px] font-semibold m-0" style={{ color: 'var(--ink)' }}>
                  Removing access
                </h2>
                <p className="m-0">
                  You can disconnect your Google account anytime in Settings or from your Google Account security page.
                  Use of Google API data follows the{' '}
                  <a
                    href="https://developers.google.com/terms/api-services-user-data-policy"
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: 'var(--primary)' }}
                    className="underline"
                  >
                    Google API Services User Data Policy
                  </a>
                  .
                </p>
              </section>
            </div>
          ) : (
            <div className="space-y-4 text-[13.5px] leading-relaxed" style={{ color: 'var(--ink-2)' }}>
              <p className="m-0">
                LVN Cloud is a private, self-hosted storage interface provided as-is for personal and invited family use.
              </p>

              <section className="space-y-1">
                <h2 className="text-[13px] font-semibold m-0" style={{ color: 'var(--ink)' }}>
                  Access
                </h2>
                <p className="m-0">
                  Only the owner, invited family members, and recipients of explicit share links may access files on
                  this server.
                </p>
              </section>

              <section className="space-y-1">
                <h2 className="text-[13px] font-semibold m-0" style={{ color: 'var(--ink)' }}>
                  Files &amp; deletions
                </h2>
                <p className="m-0">
                  All files remain owned by the connected Google Drive account. Permanent deletes and emptying Trash
                  remove files directly from Google Drive and cannot be undone.
                </p>
              </section>
            </div>
          )}

          <div className="pt-4 b-t flex items-center justify-between text-xs" style={{ color: 'var(--ink-3)' }}>
            <span>LVN Cloud</span>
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
