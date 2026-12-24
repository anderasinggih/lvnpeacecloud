import { useEffect, useRef } from 'react';
import { extractPastedFiles, type ClipboardBuffer } from '../lib/clipboard';
import type { QueuedUploadItem } from '../lib/folderUpload';
import type { Breadcrumb, FileRecord, Section, ViewMode } from '../lib/types';

interface UseFinderKeyboardArgs {
  enabled: boolean;
  section: Section;
  files: FileRecord[];
  crumbs: Breadcrumb[];
  clipboard: ClipboardBuffer | null;
  selectedFile: FileRecord | null;
  selectedFiles: FileRecord[];
  lastSelectedId: string | null;
  previewFile: FileRecord | null;
  onSelectAll: () => void;
  onSelectSingle: (f: FileRecord) => void;
  onClearSelection: () => void;
  onViewChange: (v: ViewMode) => void;
  onOpenFolder: (id: string) => void;
  onPreview: (f: FileRecord | null) => void;
  onCopy: (files: FileRecord[]) => void;
  onCut: (files: FileRecord[]) => void;
  onPasteInternal: () => void;
  onPasteOSFiles: (items: QueuedUploadItem[]) => void;
  onDeleteSelected: (files: FileRecord[]) => void;
}

/**
 * Full macOS Finder keyboard + OS Clipboard (Copy/Cut/Paste) controller.
 */
export function useFinderKeyboard({
  enabled,
  section,
  files,
  crumbs,
  clipboard,
  selectedFile,
  selectedFiles,
  lastSelectedId,
  previewFile,
  onSelectAll,
  onSelectSingle,
  onClearSelection,
  onViewChange,
  onOpenFolder,
  onPreview,
  onCopy,
  onCut,
  onPasteInternal,
  onPasteOSFiles,
  onDeleteSelected,
}: UseFinderKeyboardArgs) {
  const blurredSinceCopyRef = useRef(false);

  // Reset blur tracker whenever a fresh internal copy/cut occurs
  useEffect(() => {
    blurredSinceCopyRef.current = false;
  }, [clipboard?.createdAt]);

  useEffect(() => {
    const onBlur = () => {
      blurredSinceCopyRef.current = true;
    };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, []);

  // Global OS Paste (Cmd+V from macOS Finder, Screenshots, or internal LVN Drive clipboard)
  useEffect(() => {
    if (!enabled) return;
    const onPaste = (e: ClipboardEvent) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (section === 'trash' || section === 'shares' || section === 'dashboard' || section === 'transfers') return;

      const osFiles = extractPastedFiles(e);
      const hasInternal = Boolean(clipboard && clipboard.files.length > 0);
      const isOwnOSSync = Boolean(
        clipboard?.osBlobSize && osFiles.length === 1 && osFiles[0].file.size === clipboard.osBlobSize
      );
      const isFreshScreenshot = Boolean(
        clipboard &&
          osFiles.length > 0 &&
          osFiles.some((item) => item.file.lastModified > clipboard.createdAt + 250)
      );

      // Prefer OS file upload when there's no internal clipboard, or user switched to Finder/took a new screenshot
      if (osFiles.length > 0 && !isOwnOSSync && (!hasInternal || blurredSinceCopyRef.current || isFreshScreenshot)) {
        e.preventDefault();
        onPasteOSFiles(osFiles);
        return;
      }

      if (hasInternal) {
        e.preventDefault();
        onPasteInternal();
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [enabled, section, clipboard, onPasteOSFiles, onPasteInternal]);

  // macOS Finder Keyboard Shortcuts
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      const inBrowser = section !== 'shares' && section !== 'dashboard' && section !== 'transfers';
      const mod = e.metaKey || e.ctrlKey;

      if (mod && !isTyping && !previewFile && inBrowser) {
        const key = e.key.toLowerCase();
        if (key === 'a') {
          e.preventDefault();
          onSelectAll();
          return;
        }
        if (key === 'c' && selectedFiles.length > 0 && section !== 'trash') {
          e.preventDefault();
          onCopy(selectedFiles);
          return;
        }
        if (key === 'x' && selectedFiles.length > 0 && section !== 'trash') {
          e.preventDefault();
          onCut(selectedFiles);
          return;
        }
        if (e.key === '1' || e.key === '2') {
          e.preventDefault();
          onViewChange(e.key === '1' ? 'list' : 'grid');
          return;
        }
        if ((key === 'o' || e.key === 'ArrowDown') && selectedFile) {
          e.preventDefault();
          if (selectedFile.isFolder && !selectedFile.trashed) onOpenFolder(selectedFile.id);
          else if (!selectedFile.isFolder) onPreview(selectedFile);
          return;
        }
        if (e.key === 'Backspace' && selectedFiles.length > 0) {
          e.preventDefault();
          onDeleteSelected(selectedFiles);
          return;
        }
      }

      if (
        !mod &&
        !isTyping &&
        !previewFile &&
        inBrowser &&
        files.length > 0 &&
        (e.key === 'ArrowDown' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowLeft')
      ) {
        e.preventDefault();
        const currIdx = lastSelectedId ? files.findIndex((f) => f.id === lastSelectedId) : -1;
        const delta = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
        const nextIdx =
          currIdx === -1
            ? delta > 0
              ? 0
              : files.length - 1
            : Math.max(0, Math.min(files.length - 1, currIdx + delta));
        const nextFile = files[nextIdx];
        if (nextFile) onSelectSingle(nextFile);
        return;
      }

      if (e.code === 'Space' && !isTyping && inBrowser) {
        if (previewFile) {
          e.preventDefault();
          onPreview(null);
          return;
        }
        if (selectedFile && !selectedFile.isFolder) {
          e.preventDefault();
          onPreview(selectedFile);
          return;
        }
      }

      if (e.key === 'Escape' && !isTyping && !previewFile && selectedFiles.length > 0) {
        onClearSelection();
        return;
      }

      if (e.key === 'Backspace' && !mod && !isTyping && !previewFile && crumbs.length > 1) {
        onOpenFolder(crumbs[crumbs.length - 2].id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    enabled,
    section,
    files,
    crumbs,
    selectedFile,
    selectedFiles,
    lastSelectedId,
    previewFile,
    onSelectAll,
    onSelectSingle,
    onClearSelection,
    onViewChange,
    onOpenFolder,
    onPreview,
    onCopy,
    onCut,
    onDeleteSelected,
  ]);
}
