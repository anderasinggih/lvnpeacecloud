import { LiquiGlass } from '@liqui-design/glass';
import { Archive, ClipboardPaste, Copy, FolderInput, Info, Pencil, RotateCcw, Share, Star, Tag as TagIcon, Trash2, X } from 'lucide-react';
import type { ClipboardBuffer } from '../../lib/clipboard';
import { hapticTap } from '../../lib/haptics';
import type { FileRecord, Section } from '../../lib/types';

interface MobileBulkBarProps {
  section: Section;
  clipboard: ClipboardBuffer | null;
  selectedFiles: FileRecord[];
  selectMode: boolean;
  bulkBusy: boolean;
  isMember?: boolean;
  canWrite?: boolean;
  onPaste: () => void;
  onClearClipboard: () => void;
  onRestoreSelected: (targets: FileRecord[]) => void;
  onDeletePermanentSelected: (targets: FileRecord[]) => void;
  onToggleStarSelected: (targets: FileRecord[]) => void;
  onNativeShareSelected: (targets: FileRecord[]) => void;
  onCopySelected: (targets: FileRecord[]) => void;
  onCompressSelected: (targets: FileRecord[]) => void;
  onMoveSelected: (targets: FileRecord[]) => void;
  onBatchRenameSelected?: (targets: FileRecord[]) => void;
  onTagSelected?: (targets: FileRecord[]) => void;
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
  isMember = false,
  canWrite = true,
  onPaste,
  onClearClipboard,
  onRestoreSelected,
  onDeletePermanentSelected,
  onToggleStarSelected,
  onNativeShareSelected,
  onCopySelected,
  onCompressSelected,
  onMoveSelected,
  onBatchRenameSelected,
  onTagSelected,
  onTrashSelected,
  onInspectSingle,
  onClearSelection,
}: MobileBulkBarProps) {
  const showPasteBar =
    canWrite &&
    Boolean(clipboard && clipboard.files.length > 0) &&
    selectedFiles.length <= 1 &&
    section !== 'trash' &&
    section !== 'shares' &&
    section !== 'dashboard' &&
    section !== 'transfers';

  const showSelectionBar = (selectMode && selectedFiles.length >= 1) || selectedFiles.length > 1;
  const canMutateAny = !isMember || selectedFiles.some((f) => f.canRename);

  return (
    <>
      {showPasteBar && clipboard && (
        <div className="fixed ios-above-dock md:bottom-12 left-1/2 -translate-x-1/2 z-30">
          <LiquiGlass
            radius={22}
            corner="round"
            frost={0.24}
            refraction={52}
            bezel={14}
            elevated
            contentClassName="pl-3 pr-1.5 py-1.5 flex items-center gap-2 text-xs whitespace-nowrap"
          >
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
          </LiquiGlass>
        </div>
      )}

      {showSelectionBar && (
        <div className="lg:hidden fixed ios-above-dock md:bottom-12 left-1/2 -translate-x-1/2 z-30 max-w-[calc(100vw-20px)]">
          <LiquiGlass
            radius={22}
            corner="round"
            frost={0.24}
            refraction={52}
            bezel={14}
            elevated
            className="max-w-full"
            contentClassName="pl-2 pr-1.5 py-1.5 flex items-center gap-1 text-xs"
          >
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar whitespace-nowrap min-w-0 flex-1 pr-1">
              {section === 'trash' ? (
                <>
                  {selectedFiles.length > 1 &&
                    onBatchRenameSelected &&
                    selectedFiles.filter((f) => f.canRename).length > 1 && (
                      <button
                        type="button"
                        disabled={bulkBusy}
                        onClick={() => {
                          hapticTap();
                          onBatchRenameSelected(selectedFiles.filter((f) => f.canRename));
                        }}
                        className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        <Pencil size={13} />
                        <span>Rename</span>
                      </button>
                    )}
                  {selectedFiles.some((f) => f.canTrash) && (
                    <button
                      type="button"
                      disabled={bulkBusy}
                      onClick={() => {
                        hapticTap();
                        onRestoreSelected(selectedFiles.filter((f) => f.canTrash));
                      }}
                      className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] disabled:opacity-50 cursor-pointer shrink-0"
                    >
                      <RotateCcw size={13} />
                      <span>{bulkBusy ? 'Working...' : 'Restore'}</span>
                    </button>
                  )}
                  {selectedFiles.some((f) => f.canDelete) && (
                    <button
                      type="button"
                      disabled={bulkBusy}
                      onClick={() => {
                        hapticTap();
                        onDeletePermanentSelected(selectedFiles.filter((f) => f.canDelete));
                      }}
                      style={{ color: 'var(--error)' }}
                      className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 hover:bg-red-500/10 disabled:opacity-50 cursor-pointer shrink-0"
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
                      className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 font-medium hover:bg-[var(--surface)] cursor-pointer shrink-0"
                    >
                      <Info size={13} />
                      <span>Details</span>
                    </button>
                  )}
                  {canMutateAny && (
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        onToggleStarSelected(selectedFiles);
                      }}
                      className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] cursor-pointer shrink-0"
                    >
                      <Star size={13} />
                      <span>Star</span>
                    </button>
                  )}
                  {canMutateAny && onTagSelected && (
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        onTagSelected(selectedFiles);
                      }}
                      className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] cursor-pointer shrink-0"
                    >
                      <TagIcon size={13} />
                      <span>Tag</span>
                    </button>
                  )}
                  {selectedFiles.some((f) => !f.isFolder) && (
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        onNativeShareSelected(selectedFiles);
                      }}
                      className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] cursor-pointer shrink-0"
                    >
                      <Share size={13} />
                      <span>Send</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      hapticTap();
                      onCopySelected(selectedFiles);
                    }}
                    className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] cursor-pointer shrink-0"
                  >
                    <Copy size={13} />
                    <span>Copy</span>
                  </button>
                  {canMutateAny && (
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        onCompressSelected(selectedFiles);
                      }}
                      className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] cursor-pointer shrink-0"
                    >
                      <Archive size={13} />
                      <span>Zip</span>
                    </button>
                  )}
                  {selectedFiles.some((f) => f.canMove) && (
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        onMoveSelected(selectedFiles.filter((f) => f.canMove));
                      }}
                      className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] cursor-pointer shrink-0"
                    >
                      <FolderInput size={13} />
                      <span>Move</span>
                    </button>
                  )}
                  {selectedFiles.length > 1 &&
                    onBatchRenameSelected &&
                    selectedFiles.filter((f) => f.canRename).length > 1 && (
                      <button
                        type="button"
                        disabled={bulkBusy}
                        onClick={() => {
                          hapticTap();
                          onBatchRenameSelected(selectedFiles.filter((f) => f.canRename));
                        }}
                        className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 hover:bg-[var(--surface)] disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        <Pencil size={13} />
                        <span>Rename</span>
                      </button>
                    )}
                  {selectedFiles.some((f) => f.canTrash) && (
                    <button
                      type="button"
                      disabled={bulkBusy}
                      onClick={() => {
                        hapticTap();
                        onTrashSelected(selectedFiles.filter((f) => f.canTrash));
                      }}
                      style={{ color: 'var(--error)' }}
                      className="px-2.5 py-1.5 rounded-full inline-flex items-center gap-1.5 hover:bg-red-500/10 disabled:opacity-50 cursor-pointer shrink-0"
                    >
                      <Trash2 size={13} />
                      <span>Trash</span>
                    </button>
                  )}
                </>
              )}
            </div>

            <div className="h-4 w-px shrink-0" style={{ background: 'var(--border)' }} />
            <button
              type="button"
              aria-label="Clear selection"
              title="Clear selection (Esc)"
              onClick={() => {
                hapticTap();
                onClearSelection();
              }}
              style={{ background: 'var(--surface)', color: 'var(--ink-2)' }}
              className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 active:scale-90 transition-transform cursor-pointer"
            >
              <X size={14} strokeWidth={2.4} />
            </button>
          </LiquiGlass>
        </div>
      )}
    </>
  );
}
