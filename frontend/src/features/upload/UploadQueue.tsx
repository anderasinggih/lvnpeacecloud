import { RotateCw, X } from 'lucide-react';

export interface UploadJob {
  id: string;
  name: string;
  progress: number;
  status: 'uploading' | 'resuming' | 'paused' | 'done' | 'error';
  uploadId?: string;
  error?: string;
}

export function UploadQueueToast({
  jobs,
  onClear,
  onResumePaused,
  onCancelJob,
}: {
  jobs: UploadJob[];
  onClear: () => void;
  onResumePaused?: (jobId: string) => void;
  onCancelJob?: (jobId: string) => void;
}) {
  if (jobs.length === 0) return null;
  const activeCount = jobs.filter((j) => j.status === 'uploading' || j.status === 'resuming').length;
  const pausedCount = jobs.filter((j) => j.status === 'paused').length;

  return (
    <div
      style={{ background: 'var(--card)' }}
      className="fixed bottom-24 md:bottom-12 right-4 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-2xl b-all shadow-lg overflow-hidden text-xs"
    >
      <div className="flex items-center justify-between px-3.5 py-2.5 b-b" style={{ background: 'var(--sidebar)' }}>
        <span className="font-medium">
          {activeCount > 0
            ? `Uploading ${activeCount} file(s)...`
            : pausedCount > 0
              ? `${pausedCount} upload(s) ready to resume`
              : 'Uploads complete'}
        </span>
        <button type="button" onClick={onClear} className="cursor-pointer" style={{ color: 'var(--ink-3)' }}>
          <X size={14} />
        </button>
      </div>
      <div className="p-3 space-y-2.5 max-h-56 overflow-y-auto">
        {jobs.map((j) => (
          <div key={j.id} className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium">{j.name}</span>
              <div className="flex items-center gap-1.5 shrink-0">
                <span
                  className="mono"
                  style={{
                    color:
                      j.status === 'error'
                        ? 'var(--error)'
                        : j.status === 'resuming'
                          ? 'var(--primary)'
                          : 'var(--ink-2)',
                  }}
                >
                  {j.status === 'error'
                    ? 'Failed'
                    : j.status === 'paused'
                      ? `Paused ${j.progress}%`
                      : j.status === 'resuming'
                        ? `Resuming ${j.progress}%`
                        : `${j.progress}%`}
                </span>
                {j.status === 'paused' && onResumePaused && (
                  <button
                    type="button"
                    onClick={() => onResumePaused(j.id)}
                    style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                    className="px-2 py-0.5 rounded-full text-[10px] font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCw size={10} />
                    <span>Resume</span>
                  </button>
                )}
                {(j.status === 'paused' || j.status === 'error') && onCancelJob && (
                  <button
                    type="button"
                    title="Dismiss upload"
                    onClick={() => onCancelJob(j.id)}
                    style={{ color: 'var(--ink-3)' }}
                    className="p-0.5 rounded hover:opacity-80 cursor-pointer"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            </div>
            <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--surface)' }}>
              <div
                className="h-full transition-all duration-150"
                style={{
                  width: `${j.progress}%`,
                  background:
                    j.status === 'error'
                      ? 'var(--error)'
                      : j.status === 'paused'
                        ? 'var(--warning)'
                        : 'var(--primary)',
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
