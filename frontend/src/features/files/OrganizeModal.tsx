import { useEffect, useState } from 'react';
import { ArrowRight, Check, FolderTree, RefreshCw } from 'lucide-react';
import { api } from '../../lib/api';
import type { OrganizePlan } from '../../lib/types';
import { FileIcon, MacFolderIcon } from '../../ui/FileIcon';
import { Modal } from '../../ui/Modal';

interface OrganizeModalProps {
  accountId: number;
  target: { folderId: string; folderName: string } | null;
  onClose: () => void;
  onApplied: (msg: string) => void;
}

export function OrganizeModal({ accountId, target, onClose, onApplied }: OrganizeModalProps) {
  const [instruction, setInstruction] = useState('');
  const [plan, setPlan] = useState<OrganizePlan | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(() => new Set());
  const [confirmStep, setConfirmStep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (target) {
      setInstruction('');
      setPlan(null);
      setCheckedIds(new Set());
      setConfirmStep(false);
      setBusy(false);
      setErr('');
    }
  }, [target]);

  if (!target) return null;

  async function handlePlan(e: React.FormEvent) {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    setErr('');
    setConfirmStep(false);
    try {
      const res = await api.planOrganize(accountId, target.folderId, instruction.trim());
      setPlan(res);
      setCheckedIds(new Set(res.moves.map((m) => m.fileId)));
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to build plan');
    } finally {
      setBusy(false);
    }
  }

  async function handleApply() {
    if (!target || !plan) return;
    const approved = plan.moves
      .filter((m) => checkedIds.has(m.fileId))
      .map((m) => ({ fileId: m.fileId, targetFolder: m.targetFolder }));
    if (approved.length === 0) return;

    setBusy(true);
    setErr('');
    try {
      const res = await api.applyOrganize(accountId, target.folderId, approved);
      const summary =
        res.failed === 0
          ? `Moved ${res.moved} ${res.moved === 1 ? 'item' : 'items'}`
          : `Moved ${res.moved} items (${res.failed} failed)`;
      onApplied(summary);
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to apply changes');
      setBusy(false);
    }
  }

  const selectedCount = plan ? plan.moves.filter((m) => checkedIds.has(m.fileId)).length : 0;

  return (
    <Modal open={Boolean(target)} onClose={() => !busy && onClose()} maxWidth="sm:max-w-lg">
      <div className="p-5 space-y-4">
        {/* Header */}
        <div className="flex items-start gap-3">
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
          >
            <FolderTree size={17} />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold truncate">Organize &ldquo;{target.folderName}&rdquo;</div>
            <div className="text-xs" style={{ color: 'var(--ink-3)' }}>
              Move-only preview · No files are ever deleted
            </div>
          </div>
        </div>

        {/* Instruction form */}
        <form onSubmit={handlePlan} className="flex gap-2">
          <input
            type="text"
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="Optional rule (e.g. Group by topic or year)"
            disabled={busy}
            style={{ background: 'var(--bg)', color: 'var(--ink)' }}
            className="flex-1 h-9 px-3 rounded-xl b-all text-xs focus:outline-none focus:border-[var(--primary)]"
          />
          <button
            type="submit"
            disabled={busy}
            style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
            className="h-9 px-3.5 rounded-xl text-xs font-medium whitespace-nowrap inline-flex items-center gap-1.5 hover:brightness-95 disabled:opacity-60 cursor-pointer"
          >
            {busy && !plan && <RefreshCw size={12} className="animate-spin" />}
            <span>{plan ? 'Refresh' : 'Preview'}</span>
          </button>
        </form>

        {err && <div className="text-xs px-3 py-2 rounded-lg bg-red-500/10 text-red-500">{err}</div>}

        {/* Proposed Plan Preview */}
        {plan && (
          <div className="space-y-3">
            {plan.moves.length === 0 ? (
              <div
                style={{ background: 'var(--bg)', color: 'var(--ink-2)' }}
                className="p-5 rounded-xl b-all text-center text-xs"
              >
                {plan.totalScanned === 0
                  ? 'No loose files to organize in this folder.'
                  : 'Everything already looks tidy — no moves suggested.'}
              </div>
            ) : (
              <>
                {plan.createFolders.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span style={{ color: 'var(--ink-3)' }}>New folders:</span>
                    {plan.createFolders.map((name) => (
                      <span
                        key={name}
                        style={{ background: 'var(--bg)' }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full b-all font-medium"
                      >
                        <MacFolderIcon size={12} />
                        <span>{name}</span>
                      </span>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between text-xs px-0.5">
                  <span style={{ color: 'var(--ink-2)' }}>
                    {selectedCount} of {plan.moves.length} moves selected
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedCount === plan.moves.length) setCheckedIds(new Set());
                      else setCheckedIds(new Set(plan.moves.map((m) => m.fileId)));
                      setConfirmStep(false);
                    }}
                    style={{ color: 'var(--primary)' }}
                    className="font-medium hover:underline cursor-pointer"
                  >
                    {selectedCount === plan.moves.length ? 'Deselect All' : 'Select All'}
                  </button>
                </div>

                <div
                  style={{ background: 'var(--bg)' }}
                  className="rounded-xl b-all divide-y divide-[var(--border)] max-h-64 overflow-y-auto"
                >
                  {plan.moves.map((m) => {
                    const checked = checkedIds.has(m.fileId);
                    return (
                      <label
                        key={m.fileId}
                        className="px-3 py-2.5 flex items-center gap-2.5 text-xs hover:bg-[var(--hover)] cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setCheckedIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(m.fileId)) next.delete(m.fileId);
                              else next.add(m.fileId);
                              return next;
                            });
                            setConfirmStep(false);
                          }}
                          className="accent-[var(--primary)] shrink-0"
                        />
                        <FileIcon fileType={m.fileType} size={15} />
                        <span className="truncate flex-1 font-medium">{m.fileName}</span>
                        <ArrowRight size={12} className="shrink-0 opacity-50" />
                        <span
                          style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                          className="px-2 py-0.5 rounded-md text-[11px] font-medium shrink-0 max-w-[130px] truncate"
                        >
                          {m.targetFolder}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}

        {/* Explicit Confirmation Footer */}
        <div className="flex items-center justify-end gap-2 text-xs pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            style={{ background: 'var(--surface)', color: 'var(--ink)' }}
            className="h-9 px-3.5 rounded-xl font-medium disabled:opacity-50 cursor-pointer"
          >
            Cancel
          </button>

          {plan && selectedCount > 0 && (
            confirmStep ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleApply()}
                style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                className="h-9 px-4 rounded-xl font-medium inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer hover:brightness-95"
              >
                <Check size={14} />
                <span>{busy ? 'Moving...' : `Confirm Move (${selectedCount})`}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmStep(true)}
                style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
                className="h-9 px-4 rounded-xl font-medium disabled:opacity-60 cursor-pointer hover:brightness-95"
              >
                Apply ({selectedCount})
              </button>
            )
          )}
        </div>
      </div>
    </Modal>
  );
}
