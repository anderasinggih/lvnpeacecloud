import { ChevronRight, ExternalLink } from 'lucide-react';

export function AboutSettingsTab() {
  const host = typeof window !== 'undefined' ? window.location.host : 'lvnpeace.my.id';

  const specs: Array<{ label: string; value: string; href?: string }> = [
    { label: 'Author', value: 'anderasinggih', href: 'https://anderasinggih.my.id' },
    { label: 'Edition', value: 'Personal & Family Archive' },
    { label: 'Horizon', value: '2026 – 2100' },
    { label: 'Architecture', value: 'Storage-agnostic (Drive · NAS ready)' },
    { label: 'Instance', value: host },
  ];

  return (
    <div className="space-y-5">
      <div style={{ background: 'var(--card)' }} className="rounded-2xl b-all p-5 sm:p-6 space-y-3">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-[14px] bg-[#0a0a0c] text-[#f5f5f7] b-all flex flex-col items-center justify-center shrink-0 leading-none select-none">
            <span className="text-[13px] font-bold tracking-tight">LVN</span>
            <span className="text-[8px] font-medium opacity-75 mt-0.5">Cloud</span>
          </div>
          <div className="min-w-0">
            <div className="text-[16px] font-semibold leading-tight">LVN Cloud</div>
            <div className="text-xs mt-0.5" style={{ color: 'var(--ink-3)' }}>
              Built by anderasinggih · 2026 – 2100
            </div>
          </div>
        </div>

        <p className="text-xs leading-relaxed m-0" style={{ color: 'var(--ink-2)' }}>
          A quiet, private cloud crafted by anderasinggih to preserve family photos, documents,
          and memories for the long term. Designed around open standards, full data ownership,
          and seamless portability from cloud storage to personal NAS — built to stay dependable
          through 2100.
        </p>
      </div>

      <div className="space-y-2">
        <div className="px-1 text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
          Details
        </div>
        <div
          style={{ background: 'var(--card)' }}
          className="rounded-2xl b-all divide-y divide-[var(--border)] overflow-hidden"
        >
          {specs.map((row) => (
            <div key={row.label} className="px-4 py-3 flex items-center justify-between gap-4 text-[13px]">
              <span style={{ color: 'var(--ink-3)' }} className="shrink-0">
                {row.label}
              </span>
              {row.href ? (
                <a
                  href={row.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: 'var(--primary)' }}
                  className="font-medium inline-flex items-center gap-1 hover:underline truncate"
                >
                  <span>{row.value}</span>
                  <ExternalLink size={12} className="shrink-0" />
                </a>
              ) : (
                <span className="font-medium text-right truncate mono">{row.value}</span>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <div className="px-1 text-xs font-medium" style={{ color: 'var(--ink-3)' }}>
          Legal
        </div>
        <div
          style={{ background: 'var(--card)' }}
          className="rounded-2xl b-all divide-y divide-[var(--border)] overflow-hidden"
        >
          <a
            href="/privacy"
            className="px-4 py-3 flex items-center justify-between gap-3 text-[13px] font-medium hover:bg-[var(--hover)] transition-colors"
            style={{ color: 'var(--ink)' }}
          >
            <span>Privacy Policy</span>
            <ChevronRight size={15} style={{ color: 'var(--ink-3)' }} />
          </a>
          <a
            href="/terms"
            className="px-4 py-3 flex items-center justify-between gap-3 text-[13px] font-medium hover:bg-[var(--hover)] transition-colors"
            style={{ color: 'var(--ink)' }}
          >
            <span>Terms of Use</span>
            <ChevronRight size={15} style={{ color: 'var(--ink-3)' }} />
          </a>
        </div>
      </div>

      <div className="pt-1 text-center text-[11px]" style={{ color: 'var(--ink-3)' }}>
        Crafted by anderasinggih · Built to endure.
      </div>
    </div>
  );
}
