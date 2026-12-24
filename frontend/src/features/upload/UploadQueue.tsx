import { X } from 'lucide-react';

export interface UploadJob {
  id: string;
  name: string;
  progress: number;
  status: 'uploading' | 'done' | 'error';
  error?: string;
}

export function UploadQueueToast({ jobs, onClear }: { jobs: UploadJob[]; onClear: () => void }) {
  if (jobs.length === 0) return null;
  const activeCount = jobs.filter((j) => j.status === 'uploading').length;

  return (
    <div
      style={{ background: 'var(--card)' }}
      className="fixed bottom-24 md:bottom-4 right-4 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-2xl b-all shadow-lg overflow-hidden text-xs"
    >
      <div className="flex items-center justify-between px-3.5 py-2.5 b-b" style={{ background: 'var(--sidebar)' }}>
        <span className="font-medium">
          {activeCount > 0 ? `Uploading ${activeCount} file(s)...` : 'Uploads complete'}
        </span>
        <button type="button" onClick={onClear} className="cursor-pointer" style={{ color: 'var(--ink-3)' }}>
          <X size={14} />
        </button>
      </div>
      <div className="p-3 space-y-2.5 max-h-48 overflow-y-auto">
        {jobs.map((j) => (
          <div key={j.id} className="space-y-1">
            <div className="flex justify-between gap-2">
              <span className="truncate font-medium">{j.name}</span>
              <span
                className="mono shrink-0"
                style={{ color: j.status === 'error' ? 'var(--error)' : 'var(--ink-2)' }}
              >
                {j.status === 'error' ? 'Failed' : `${j.progress}%`}
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--surface)' }}>
              <div
                className="h-full transition-all duration-150"
                style={{
                  width: `${j.progress}%`,
                  background: j.status === 'error' ? 'var(--error)' : 'var(--primary)',
                }}
              />
            </div>
            {j.error && (
              <div className="text-[11px]" style={{ color: 'var(--error)' }}>
                {j.error}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
