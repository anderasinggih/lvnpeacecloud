import { Archive, ClipboardPaste, Copy, FolderInput, Info, RotateCcw, Share, Star, Trash2, X } from 'lucide-react';
import type { ClipboardBuffer } from '../../lib/clipboard';
import { hapticTap } from '../../lib/haptics';
import type { FileRecord, Section } from '../../lib/types';

interface MobileBulkBarProps {
  section: Section;
  clipboard: ClipboardBuffer | null;
  selectedFiles: FileRecord[];
  selectMode: boolean;
  bulkBusy: boolean;
  onPaste: () => void;
  onClearClipboard: () => void;
  onRestoreSelected: (targets: FileRecord[]) => void;
  onDeletePermanentSelected: (targets: FileRecord[]) => void;
  onToggleStarSelected: (targets: FileRecord[]) => void;
  onNativeShareSelected: (targets: FileRecord[]) => void;
  onCopySelected: (targets: FileRecord[]) => void;
  onCompressSelected: (targets: FileRecord[]) => void;
  onMoveSelected: (targets: FileRecord[]) => void;
  onTrashSelected: (targets: FileRecord[]) => void;
  onInspectSingle?: (file: FileRecord) => void;
  onClearSelection: () => void;
}

export function MobileBulkBar({
  section,
  clipboard,
  selectedFiles,
  selectMode,
  bulkBusy,
  onPaste,
  onClearClipboard,
  onRestoreSelected,
  onDeletePermanentSelected,
  onToggleStarSelected,
  onNativeShareSelected,
  onCopySelected,
  onCompressSelected,
  onMoveSelected,
  onTrashSelected,
  onInspectSingle,
  onClearSelection,
}: MobileBulkBarProps) {
  const showPasteBar =
    Boolean(clipboard && clipboard.files.length > 0) &&
    selectedFiles.length <= 1 &&
    section !== 'trash' &&
    section !== 'shares' &&
    section !== 'dashboard' &&
    section !== 'transfers';

  const showSelectionBar = (selectMode && selectedFiles.length >= 1) || selectedFiles.length > 1;

  return (
    <>
      {showPasteBar && clipboard && (
        <div className="fixed ios-above-dock md:bottom-12 left-1/2 -translate-x-1/2 z-30">
          <div className="ios-glass pl-3 pr-1.5 py-1.5 rounded-full flex items-center gap-2 text-xs whitespace-nowrap">
            <button
              type="button"
              onClick={() => {
                hapticTap();
                onPaste();
              }}
              style={{ background: 'var(--primary)', color: 'var(--primary-ink)' }}
              className="px-3.5 py-1.5 md:px-3 md:py-1 rounded-full inline-flex items-center gap-1.5 font-medium hover:brightness-95 cursor-pointer"
            >
              <ClipboardPaste size={13} />
              <span>
                {clipboard.mode === 'cut'
                  ? `Move ${clipboard.files.length === 1 ? '1 item' : `${clipboard.files.length} items`} here`
                  : `Paste ${clipboard.files.length === 1 ? '1 item' : `${clipboard.files.length} items`}`}
              </span>
            </button>
            <button
              type="button"
              title="Clear clipboard"
              onClick={onClearClipboard}
              style={{ color: 'var(--ink-3)' }}
              className="p-1.5 rounded-full hover:bg-[var(--surface)] cursor-pointer"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}

      {showSelectionBar && (
        <div className="lg:hidden fixed ios-above-dock md:bottom-12 left-1/2 -translate-x-1/2 z-30 max-w-[calc(100vw-20px)]">
          <div className="ios-glass px-3 py-2 rounded-full flex items-center gap-1.5 text-xs whitespace-nowrap overflow-x-auto no-scrollbar">
            <span className="font-semibold px-1.5 mono">{selectedFiles.length} selected</span>
            <div className="h-4 w-px" style={{ background: 'var(--border)' }} />

            {section === 'trash' ? (
              <>
                {selectedFiles.some((f) => f.canTrash) && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => onRestoreSelected(selectedFiles.filter((f) => f.canTrash))}
                    className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] disabled:opacity-50 cursor-pointer"
                  >
                    <RotateCcw size={13} />
                    <span>{bulkBusy ? 'Working...' : 'Restore'}</span>
                  </button>
                )}
                {selectedFiles.some((f) => f.canDelete) && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => onDeletePermanentSelected(selectedFiles.filter((f) => f.canDelete))}
                    style={{ color: 'var(--error)' }}
                    className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 hover:bg-red-500/10 disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 size={13} />
                    <span>Delete</span>
                  </button>
                )}
              </>
            ) : (
              <>
                {selectedFiles.length === 1 && onInspectSingle && (
                  <button
                    type="button"
                    onClick={() => {
                      hapticTap();
                      onInspectSingle(selectedFiles[0]);
                    }}
                    style={{ color: 'var(--primary)' }}
                    className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 font-medium hover:bg-[var(--surface)] cursor-pointer"
                  >
                    <Info size={13} />
                    <span>Details</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    onToggleStarSelected(selectedFiles);
                  }}
                  className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] cursor-pointer"
                >
                  <Star size={13} />
                  <span>Star</span>
                </button>
                {selectedFiles.some((f) => !f.isFolder) && (
                  <button
                    type="button"
                    onClick={() => onNativeShareSelected(selectedFiles)}
                    className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] cursor-pointer"
                  >
                    <Share size={13} />
                    <span>Send</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onCopySelected(selectedFiles)}
                  className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] cursor-pointer"
                >
                  <Copy size={13} />
                  <span>Copy</span>
                </button>
                <button
                  type="button"
                  onClick={() => onCompressSelected(selectedFiles)}
                  className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] cursor-pointer"
                >
                  <Archive size={13} />
                  <span>Compress</span>
                </button>
                {selectedFiles.some((f) => f.canMove) && (
                  <button
                    type="button"
                    onClick={() => onMoveSelected(selectedFiles.filter((f) => f.canMove))}
                    className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] cursor-pointer"
                  >
                    <FolderInput size={13} />
                    <span>Move</span>
                  </button>
                )}
                {selectedFiles.some((f) => f.canTrash) && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => onTrashSelected(selectedFiles.filter((f) => f.canTrash))}
                    style={{ color: 'var(--error)' }}
                    className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 hover:bg-red-500/10 disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 size={13} />
                    <span>{bulkBusy ? 'Working...' : 'Trash'}</span>
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              title="Clear selection (Esc)"
              onClick={onClearSelection}
              style={{ color: 'var(--ink-3)' }}
              className="p-1.5 rounded-full hover:bg-[var(--surface)] cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
