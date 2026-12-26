package api

import (
	"bytes"
	"context"
	"crypto/md5"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"lvnpeace/backend/internal/crypto"
	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/gdrive"
	"lvnpeace/backend/internal/realtime"
	"lvnpeace/backend/internal/storage"
)

const (
	shortcutMaxFileBytes = 512 * 1024 * 1024
	shortcutChunkBytes   = 4 * 1024 * 1024
)

func hashShortcutToken(raw string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(raw)))
	return hex.EncodeToString(sum[:])
}

func (s *Server) shortcutUploadURL(r *http.Request) string {
	return s.requestBaseURL(r) + "/api/shortcut/upload"
}

func (s *Server) handleGetShortcut(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	rec, err := s.db.GetShortcutTokenByAccount(r.Context(), accountID)
	if errors.Is(err, db.ErrNotFound) {
		writeJSON(w, http.StatusOK, map[string]any{
			"enabled":        false,
			"endpointUrl":    s.shortcutUploadURL(r),
			"folderId":       "",
			"folderName":     "Camera Roll",
			"duplicateMode":  "skip",
			"duplicateScope": "folder",
			"uploadCount":    0,
		})
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled":        true,
		"endpointUrl":    s.shortcutUploadURL(r),
		"folderId":       rec.FolderID,
		"folderName":     rec.FolderName,
		"duplicateMode":  rec.DuplicateMode,
		"duplicateScope": rec.DuplicateScope,
		"lastUsedAt":     rec.LastUsedAt,
		"uploadCount":    rec.UploadCount,
	})
}

func (s *Server) handleGenerateShortcut(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var body struct {
		FolderID   string `json:"folderId"`
		FolderName string `json:"folderName"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	if strings.TrimSpace(body.FolderName) == "" {
		if existing, err := s.db.GetShortcutTokenByAccount(r.Context(), accountID); err == nil {
			body.FolderID = existing.FolderID
			body.FolderName = existing.FolderName
		} else {
			body.FolderName = "Camera Roll"
		}
	}

	rawHex, err := crypto.RandomHex(24)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to generate token")
		return
	}
	plainToken := "lvn_sc_" + rawHex
	if err := s.db.UpsertShortcutToken(r.Context(), accountID, hashShortcutToken(plainToken), body.FolderID, body.FolderName); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	rec, _ := s.db.GetShortcutTokenByAccount(r.Context(), accountID)
	dupMode := "skip"
	dupScope := "folder"
	if rec != nil {
		dupMode = rec.DuplicateMode
		dupScope = rec.DuplicateScope
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled":        true,
		"endpointUrl":    s.shortcutUploadURL(r),
		"token":          plainToken,
		"folderId":       strings.TrimSpace(body.FolderID),
		"folderName":     strings.TrimSpace(body.FolderName),
		"duplicateMode":  dupMode,
		"duplicateScope": dupScope,
	})
}

func (s *Server) handleUpdateShortcut(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	existing, err := s.db.GetShortcutTokenByAccount(r.Context(), accountID)
	if err != nil {
		writeError(w, http.StatusNotFound, "shortcut upload is not enabled")
		return
	}
	var body struct {
		FolderID       *string `json:"folderId"`
		FolderName     *string `json:"folderName"`
		DuplicateMode  *string `json:"duplicateMode"`
		DuplicateScope *string `json:"duplicateScope"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}
	folderID := existing.FolderID
	folderName := existing.FolderName
	dupMode := existing.DuplicateMode
	dupScope := existing.DuplicateScope
	if body.FolderID != nil {
		folderID = strings.TrimSpace(*body.FolderID)
	}
	if body.FolderName != nil {
		folderName = strings.TrimSpace(*body.FolderName)
	}
	if body.DuplicateMode != nil {
		dupMode = db.NormalizeShortcutDuplicateMode(*body.DuplicateMode)
	}
	if body.DuplicateScope != nil {
		dupScope = db.NormalizeShortcutDuplicateScope(*body.DuplicateScope)
	}
	if err := s.db.UpdateShortcutSettings(r.Context(), accountID, folderID, folderName, dupMode, dupScope); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":             true,
		"folderId":       folderID,
		"folderName":     folderName,
		"duplicateMode":  dupMode,
		"duplicateScope": dupScope,
	})
}

func (s *Server) handleDeleteShortcut(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	if err := s.db.DeleteShortcutToken(r.Context(), accountID); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleListShortcutTransfers(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	logs, err := s.db.ListShortcutTransferLogs(r.Context(), accountID, 150)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"transfers": logs})
}

func (s *Server) handleDeleteShortcutTransfer(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	id, err := strconv.ParseInt(strings.TrimPrefix(r.PathValue("id"), "sc-"), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid transfer id")
		return
	}
	if err := s.db.DeleteShortcutTransferLog(r.Context(), accountID, id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleClearShortcutTransfers(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	scope := strings.TrimSpace(r.URL.Query().Get("scope"))
	if err := s.db.ClearShortcutTransferLogs(r.Context(), accountID, scope); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func extractBearerToken(r *http.Request) string {
	authz := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(authz) > 7 && strings.EqualFold(authz[:7], "Bearer ") {
		return strings.TrimSpace(authz[7:])
	}
	if tok := strings.TrimSpace(r.Header.Get("X-Shortcut-Token")); tok != "" {
		return tok
	}
	return strings.TrimSpace(r.URL.Query().Get("token"))
}

func cleanShortcutFilename(raw, mimeType string) string {
	name := strings.TrimSpace(raw)
	if name != "" {
		name = filepath.Base(strings.ReplaceAll(name, "\\", "/"))
		name = strings.Map(func(r rune) rune {
			if r < 32 || r == 127 || r == '/' || r == '\\' {
				return -1
			}
			return r
		}, name)
		name = strings.TrimSpace(name)
	}
	ext := extFromMime(mimeType)
	if name == "" || name == "." || name == ".." {
		prefix := "FILE_"
		if strings.HasPrefix(mimeType, "image/") {
			prefix = "IMG_"
		} else if strings.HasPrefix(mimeType, "video/") {
			prefix = "VID_"
		}
		return prefix + time.Now().UTC().Format("20060102_150405") + ext
	}
	if filepath.Ext(name) == "" && ext != "" {
		name += ext
	}
	return name
}

func extFromMime(mimeType string) string {
	m := strings.ToLower(strings.TrimSpace(strings.Split(mimeType, ";")[0]))
	switch m {
	case "image/jpeg", "image/jpg":
		return ".jpg"
	case "image/heic":
		return ".heic"
	case "image/heif":
		return ".heif"
	case "image/png":
		return ".png"
	case "image/webp":
		return ".webp"
	case "image/gif":
		return ".gif"
	case "video/quicktime":
		return ".mov"
	case "video/mp4":
		return ".mp4"
	case "application/pdf":
		return ".pdf"
	case "audio/mp4", "audio/x-m4a":
		return ".m4a"
	case "audio/mpeg":
		return ".mp3"
	case "", "application/octet-stream":
		return ""
	}
	if exts, err := mime.ExtensionsByType(m); err == nil && len(exts) > 0 {
		if exts[0] == ".bin" {
			return ""
		}
		return exts[0]
	}
	return ""
}

func sniffMimeType(declared, filename string, head []byte) string {
	m := strings.ToLower(strings.TrimSpace(strings.Split(declared, ";")[0]))
	if m != "" && m != "application/octet-stream" {
		return m
	}
	if ext := strings.ToLower(filepath.Ext(filename)); ext != "" {
		switch ext {
		case ".heic":
			return "image/heic"
		case ".heif":
			return "image/heif"
		case ".mov":
			return "video/quicktime"
		case ".mp4", ".m4v":
			return "video/mp4"
		case ".jpg", ".jpeg":
			return "image/jpeg"
		case ".png":
			return "image/png"
		case ".webp":
			return "image/webp"
		}
		if byExt := mime.TypeByExtension(ext); byExt != "" {
			return strings.Split(byExt, ";")[0]
		}
	}
	if len(head) >= 12 && string(head[4:8]) == "ftyp" {
		brand := string(head[8:12])
		switch brand {
		case "heic", "heix", "hevc", "mif1":
			return "image/heic"
		case "qt  ":
			return "video/quicktime"
		case "mp41", "mp42", "isom", "M4V ":
			return "video/mp4"
		}
	}
	if len(head) > 0 {
		return http.DetectContentType(head)
	}
	return "application/octet-stream"
}

func (s *Server) resolveShortcutDestination(ctx context.Context, tok *db.ShortcutToken) (string, string, error) {
	acc, err := s.db.GetAccount(ctx, tok.AccountID)
	if err != nil {
		return "", "", err
	}
	if tok.FolderID != "" {
		if tok.FolderID == "root" || tok.FolderID == acc.RootFolderID {
			return acc.RootFolderID, "My Drive", nil
		}
		if folder, err := s.db.GetFile(ctx, tok.AccountID, tok.FolderID); err == nil && folder.IsFolder && !folder.Trashed {
			return folder.ID, folder.Name, nil
		}
	}

	targetName := strings.TrimSpace(tok.FolderName)
	if targetName == "" {
		targetName = "Camera Roll"
	}
	if strings.EqualFold(targetName, "My Drive") {
		return acc.RootFolderID, "My Drive", nil
	}
	if existing, err := s.db.FindChildFolder(ctx, tok.AccountID, acc.RootFolderID, targetName); err == nil {
		_ = s.db.UpdateShortcutFolder(ctx, tok.AccountID, existing.ID, existing.Name)
		return existing.ID, existing.Name, nil
	}
	created, err := s.provider.CreateFolder(ctx, tok.AccountID, acc.RootFolderID, targetName)
	if err != nil {
		return "", "", err
	}
	_ = s.db.UpdateShortcutFolder(ctx, tok.AccountID, created.ID, created.Name)
	return created.ID, created.Name, nil
}

func (s *Server) ingestShortcutReader(
	ctx context.Context,
	accountID int64,
	parentID string,
	folderName string,
	dupMode string,
	dupScope string,
	rawName string,
	declaredMime string,
	src io.Reader,
) (uploaded bool, skipped bool, finalName string, err error) {
	publishTransfer := func(detail string) {
		if s.broker != nil {
			s.broker.Publish(realtime.Event{
				Type:      "shortcut_transfer",
				AccountID: accountID,
				Detail:    detail,
			})
		}
	}

	tmp, err := os.CreateTemp("", "lvn-sc-*")
	if err != nil {
		return false, false, "", err
	}
	tmpPath := tmp.Name()
	defer func() {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
	}()

	hasher := md5.New()
	limited := io.LimitReader(src, shortcutMaxFileBytes+1)
	size, err := io.Copy(io.MultiWriter(tmp, hasher), limited)
	if err != nil {
		return false, false, "", err
	}
	if size == 0 {
		return false, true, "", nil
	}
	if size > shortcutMaxFileBytes {
		return false, false, "", errors.New("file exceeds 512 MB limit")
	}

	md5Hex := hex.EncodeToString(hasher.Sum(nil))

	headLen := int64(131072)
	if size < headLen {
		headLen = size
	}
	headBuf := make([]byte, headLen)
	_, _ = tmp.ReadAt(headBuf, 0)

	mimeType := sniffMimeType(declaredMime, rawName, headBuf)
	finalName = cleanShortcutFilename(rawName, mimeType)

	logID, _ := s.db.CreateShortcutTransferLog(ctx, accountID, finalName, folderName, size)
	publishTransfer("started")

	dupMode = db.NormalizeShortcutDuplicateMode(dupMode)
	dupScope = db.NormalizeShortcutDuplicateScope(dupScope)

	var replaceID string
	if dupMode != "keep_both" {
		if existingID, found, err := s.db.FindShortcutDuplicate(ctx, accountID, parentID, dupScope, dupMode, md5Hex, finalName, size); err == nil && found {
			if dupMode == "skip" {
				s.db.FinishShortcutTransferLog(ctx, logID, finalName, size, 0, "skipped", "")
				publishTransfer("skipped")
				return false, true, finalName, nil
			}
			if dupMode == "replace" {
				replaceID = existingID
			}
		}
	}

	var capturedAt *time.Time
	var latPtr, lonPtr *float64
	if strings.HasPrefix(mimeType, "image/") {
		capturedAt = gdrive.ParseJPEGExifTime(headBuf)
		latPtr, lonPtr = gdrive.ParseJPEGExifLocation(headBuf)
	} else if strings.HasPrefix(mimeType, "video/") {
		capturedAt = gdrive.ParseQuickTimeCreationTime(headBuf)
		latPtr, lonPtr = gdrive.ParseQuickTimeLocation(headBuf)
		if (capturedAt == nil || latPtr == nil) && size > 131072 {
			tailStart := size - 524288
			if tailStart < 0 {
				tailStart = 0
			}
			tailBuf := make([]byte, size-tailStart)
			if n, _ := tmp.ReadAt(tailBuf, tailStart); n > 0 {
				tailBuf = tailBuf[:n]
				if capturedAt == nil {
					capturedAt = gdrive.ParseQuickTimeCreationTime(tailBuf)
				}
				if latPtr == nil {
					latPtr, lonPtr = gdrive.ParseQuickTimeLocation(tailBuf)
				}
			}
		}
	}

	initReq := storage.UploadInitRequest{
		Name:     finalName,
		MimeType: mimeType,
		Size:     size,
		ParentID: parentID,
	}
	if capturedAt != nil {
		initReq.ModifiedTime = capturedAt.UTC().Format(time.RFC3339)
	}
	uploadID, err := s.provider.InitUpload(ctx, accountID, initReq)
	if err != nil {
		s.db.FinishShortcutTransferLog(ctx, logID, finalName, size, 0, "error", err.Error())
		publishTransfer("error")
		return false, false, finalName, err
	}

	if _, err := tmp.Seek(0, io.SeekStart); err != nil {
		s.provider.CancelUpload(uploadID)
		s.db.FinishShortcutTransferLog(ctx, logID, finalName, size, 0, "error", err.Error())
		publishTransfer("error")
		return false, false, finalName, err
	}

	buf := make([]byte, shortcutChunkBytes)
	var offset int64
	var uploadedFileID string
	for offset < size {
		toRead := shortcutChunkBytes
		if rem := size - offset; rem < int64(toRead) {
			toRead = int(rem)
		}
		n, readErr := io.ReadFull(tmp, buf[:toRead])
		if readErr != nil && !errors.Is(readErr, io.EOF) && !errors.Is(readErr, io.ErrUnexpectedEOF) {
			s.provider.CancelUpload(uploadID)
			s.db.FinishShortcutTransferLog(ctx, logID, finalName, size, offset, "error", readErr.Error())
			publishTransfer("error")
			return false, false, finalName, readErr
		}
		if n == 0 {
			break
		}
		end := offset + int64(n) - 1
		contentRange := fmt.Sprintf("bytes %d-%d/%d", offset, end, size)
		res, chunkErr := s.provider.UploadChunk(ctx, uploadID, contentRange, bytes.NewReader(buf[:n]), int64(n))
		if chunkErr != nil {
			s.provider.CancelUpload(uploadID)
			s.db.FinishShortcutTransferLog(ctx, logID, finalName, size, offset, "error", chunkErr.Error())
			publishTransfer("error")
			return false, false, finalName, chunkErr
		}
		offset += int64(n)
		if offset < size {
			s.db.UpdateShortcutTransferProgress(ctx, logID, offset)
			publishTransfer("progress")
		}
		if res != nil && res.Completed && res.File != nil {
			uploadedFileID = res.File.ID
		}
	}

	if uploadedFileID != "" {
		if capturedAt != nil {
			_ = s.db.UpdateMediaCaptureDate(ctx, accountID, uploadedFileID, capturedAt)
		}
		if latPtr != nil && lonPtr != nil {
			_ = s.db.UpdateMediaLocation(ctx, accountID, uploadedFileID, latPtr, lonPtr)
		}
		if replaceID != "" && replaceID != uploadedFileID {
			trashed := true
			_, _ = s.provider.UpdateFile(ctx, accountID, replaceID, storage.UpdatePatch{Trashed: &trashed})
		}
	}

	s.db.FinishShortcutTransferLog(ctx, logID, finalName, size, size, "done", "")
	publishTransfer("done")
	return true, false, finalName, nil
}

func (s *Server) handleShortcutUpload(w http.ResponseWriter, r *http.Request) {
	ip := clientIP(r)
	rawToken := extractBearerToken(r)
	if rawToken == "" {
		writeError(w, http.StatusUnauthorized, "missing shortcut token")
		return
	}
	tok, err := s.db.GetShortcutTokenByHash(r.Context(), hashShortcutToken(rawToken))
	if err != nil {
		if ok, _ := s.authLimiter.allow(ip); !ok {
			writeError(w, http.StatusTooManyRequests, "too many invalid attempts")
			return
		}
		writeError(w, http.StatusUnauthorized, "invalid shortcut token")
		return
	}

	parentID, folderName, err := s.resolveShortcutDestination(r.Context(), tok)
	if err != nil {
		writeError(w, http.StatusBadGateway, "destination folder unavailable")
		return
	}

	dupMode := tok.DuplicateMode
	if ov := strings.TrimSpace(r.Header.Get("X-Duplicate-Mode")); ov != "" {
		dupMode = db.NormalizeShortcutDuplicateMode(ov)
	} else if ov := strings.TrimSpace(r.URL.Query().Get("duplicate")); ov != "" {
		dupMode = db.NormalizeShortcutDuplicateMode(ov)
	}
	dupScope := tok.DuplicateScope
	if ov := strings.TrimSpace(r.Header.Get("X-Duplicate-Scope")); ov != "" {
		dupScope = db.NormalizeShortcutDuplicateScope(ov)
	} else if ov := strings.TrimSpace(r.URL.Query().Get("scope")); ov != "" {
		dupScope = db.NormalizeShortcutDuplicateScope(ov)
	}

	ct := strings.ToLower(r.Header.Get("Content-Type"))
	uploaded := 0
	skipped := 0
	var lastName string

	if strings.HasPrefix(ct, "multipart/form-data") {
		mr, err := r.MultipartReader()
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid multipart upload")
			return
		}
		for {
			part, err := mr.NextPart()
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				writeError(w, http.StatusBadRequest, "failed reading upload part")
				return
			}
			partCT := strings.ToLower(part.Header.Get("Content-Type"))
			if part.FileName() == "" && part.FormName() != "file" && part.FormName() != "files" &&
				!strings.HasPrefix(partCT, "image/") && !strings.HasPrefix(partCT, "video/") &&
				!strings.HasPrefix(partCT, "audio/") && !strings.HasPrefix(partCT, "application/") {
				_ = part.Close()
				continue
			}
			up, sk, fname, upErr := s.ingestShortcutReader(
				r.Context(),
				tok.AccountID,
				parentID,
				folderName,
				dupMode,
				dupScope,
				part.FileName(),
				part.Header.Get("Content-Type"),
				part,
			)
			_ = part.Close()
			if upErr != nil {
				writeError(w, http.StatusBadGateway, upErr.Error())
				return
			}
			if fname != "" {
				lastName = fname
			}
			if up {
				uploaded++
			} else if sk {
				skipped++
			}
		}
	} else {
		rawName := strings.TrimSpace(r.Header.Get("X-Filename"))
		if rawName == "" {
			rawName = strings.TrimSpace(r.URL.Query().Get("filename"))
		}
		if rawName == "" {
			if _, params, err := mime.ParseMediaType(r.Header.Get("Content-Disposition")); err == nil {
				rawName = params["filename"]
			}
		}
		up, sk, fname, upErr := s.ingestShortcutReader(
			r.Context(),
			tok.AccountID,
			parentID,
			folderName,
			dupMode,
			dupScope,
			rawName,
			r.Header.Get("Content-Type"),
			r.Body,
		)
		if upErr != nil {
			writeError(w, http.StatusBadGateway, upErr.Error())
			return
		}
		lastName = fname
		if up {
			uploaded++
		} else if sk {
			skipped++
		}
	}

	s.db.TouchShortcutToken(r.Context(), tok.AccountID, uploaded)
	if uploaded > 0 {
		s.logSecurityEvent(r, "Shortcut", "shortcut_upload", fmt.Sprintf("%d item(s) to %s", uploaded, folderName))
	}

	var msg string
	switch {
	case uploaded == 1 && skipped == 0 && lastName != "":
		msg = fmt.Sprintf("Saved %s to %s", lastName, folderName)
	case uploaded > 0 && skipped > 0:
		msg = fmt.Sprintf("Saved %d to %s (%d already backed up)", uploaded, folderName, skipped)
	case uploaded > 0:
		msg = fmt.Sprintf("Saved %d items to %s", uploaded, folderName)
	case skipped > 0:
		msg = fmt.Sprintf("Already backed up in %s", folderName)
	default:
		msg = "No files received"
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":       true,
		"uploaded": uploaded,
		"skipped":  skipped,
		"folder":   folderName,
		"message":  msg,
	})
}

func parseFlexibleInt64(raw json.RawMessage) int64 {
	s := strings.TrimSpace(string(raw))
	if s == "" || s == "null" {
		return 0
	}
	s = strings.Trim(s, `"`)
	s = strings.ReplaceAll(s, ",", "")
	s = strings.TrimSpace(s)
	if v, err := strconv.ParseInt(s, 10, 64); err == nil && v >= 0 {
		return v
	}
	if f, err := strconv.ParseFloat(s, 64); err == nil && f >= 0 {
		return int64(f)
	}
	upper := strings.ToUpper(s)
	mult := float64(1)
	switch {
	case strings.HasSuffix(upper, "GB"):
		mult = 1024 * 1024 * 1024
		upper = strings.TrimSpace(strings.TrimSuffix(upper, "GB"))
	case strings.HasSuffix(upper, "MB"):
		mult = 1024 * 1024
		upper = strings.TrimSpace(strings.TrimSuffix(upper, "MB"))
	case strings.HasSuffix(upper, "KB"):
		mult = 1024
		upper = strings.TrimSpace(strings.TrimSuffix(upper, "KB"))
	case strings.HasSuffix(upper, "BYTES"):
		upper = strings.TrimSpace(strings.TrimSuffix(upper, "BYTES"))
	case strings.HasSuffix(upper, "B"):
		upper = strings.TrimSpace(strings.TrimSuffix(upper, "B"))
	}
	if f, err := strconv.ParseFloat(upper, 64); err == nil && f >= 0 {
		return int64(f * mult)
	}
	return 0
}

func parseFlexibleDate(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	layouts := []string{
		time.RFC3339,
		time.RFC3339Nano,
		"2006-01-02T15:04:05-0700",
		"2006-01-02 15:04:05 -0700",
		"2006-01-02 15:04:05",
		"2006-01-02",
	}
	for _, layout := range layouts {
		if t, err := time.Parse(layout, s); err == nil {
			return t.UTC().Format(time.RFC3339)
		}
	}
	return ""
}

func (s *Server) authenticateShortcutRequest(w http.ResponseWriter, r *http.Request) (*db.ShortcutToken, bool) {
	ip := clientIP(r)
	rawToken := extractBearerToken(r)
	if rawToken == "" {
		writeError(w, http.StatusUnauthorized, "missing shortcut token")
		return nil, false
	}
	tok, err := s.db.GetShortcutTokenByHash(r.Context(), hashShortcutToken(rawToken))
	if err != nil {
		if ok, _ := s.authLimiter.allow(ip); !ok {
			writeError(w, http.StatusTooManyRequests, "too many invalid attempts")
			return nil, false
		}
		writeError(w, http.StatusUnauthorized, "invalid shortcut token")
		return nil, false
	}
	return tok, true
}

func (s *Server) handleShortcutDirectInit(w http.ResponseWriter, r *http.Request) {
	tok, ok := s.authenticateShortcutRequest(w, r)
	if !ok {
		return
	}

	var body struct {
		Name         string          `json:"name"`
		Ext          string          `json:"ext"`
		Size         json.RawMessage `json:"size"`
		MimeType     string          `json:"mimeType"`
		ModifiedTime string          `json:"modifiedTime"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json payload")
		return
	}

	size := parseFlexibleInt64(body.Size)
	rawName := strings.TrimSpace(body.Name)
	ext := strings.TrimPrefix(strings.TrimSpace(body.Ext), ".")
	if ext != "" {
		if rawName != "" && filepath.Ext(rawName) == "" {
			rawName = rawName + "." + ext
		} else if rawName == "" {
			rawName = "IMG_" + time.Now().UTC().Format("20060102_150405") + "." + strings.ToLower(ext)
		}
	}
	mimeType := sniffMimeType(body.MimeType, rawName, nil)
	finalName := cleanShortcutFilename(rawName, mimeType)

	parentID, folderName, err := s.resolveShortcutDestination(r.Context(), tok)
	if err != nil {
		writeError(w, http.StatusBadGateway, "destination folder unavailable")
		return
	}

	dupMode := tok.DuplicateMode
	if ov := strings.TrimSpace(r.Header.Get("X-Duplicate-Mode")); ov != "" {
		dupMode = db.NormalizeShortcutDuplicateMode(ov)
	} else if ov := strings.TrimSpace(r.URL.Query().Get("duplicate")); ov != "" {
		dupMode = db.NormalizeShortcutDuplicateMode(ov)
	}
	dupScope := tok.DuplicateScope
	if ov := strings.TrimSpace(r.Header.Get("X-Duplicate-Scope")); ov != "" {
		dupScope = db.NormalizeShortcutDuplicateScope(ov)
	} else if ov := strings.TrimSpace(r.URL.Query().Get("scope")); ov != "" {
		dupScope = db.NormalizeShortcutDuplicateScope(ov)
	}

	publishTransfer := func(detail string) {
		if s.broker != nil {
			s.broker.Publish(realtime.Event{
				Type:      "shortcut_transfer",
				AccountID: tok.AccountID,
				Detail:    detail,
			})
		}
	}

	var replaceID string
	if dupMode != "keep_both" {
		if existingID, found, err := s.db.FindShortcutDuplicate(r.Context(), tok.AccountID, parentID, dupScope, dupMode, "", finalName, size); err == nil && found {
			if dupMode == "skip" {
				logID, _ := s.db.CreateShortcutTransferLog(r.Context(), tok.AccountID, finalName, folderName, size)
				s.db.FinishShortcutTransferLog(r.Context(), logID, finalName, size, 0, "skipped", "")
				publishTransfer("skipped")
				writeJSON(w, http.StatusOK, map[string]any{
					"ok":        true,
					"skip":      true,
					"uploadId":  "",
					"uploadUrl": "",
					"logId":     logID,
					"replaceId": "",
					"folder":    folderName,
					"fileName":  finalName,
					"message":   fmt.Sprintf("Already backed up in %s", folderName),
				})
				return
			}
			if dupMode == "replace" {
				replaceID = existingID
			}
		}
	}

	initReq := storage.UploadInitRequest{
		Name:         finalName,
		MimeType:     "",
		Size:         0,
		ParentID:     parentID,
		ModifiedTime: parseFlexibleDate(body.ModifiedTime),
	}
	uploadID, err := s.provider.InitUpload(r.Context(), tok.AccountID, initReq)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	sess, err := s.db.GetUploadSession(r.Context(), uploadID)
	if err != nil || sess.UploadURL == "" {
		s.provider.CancelUpload(uploadID)
		writeError(w, http.StatusBadGateway, "failed to create direct upload url")
		return
	}

	logID, _ := s.db.CreateShortcutTransferLog(r.Context(), tok.AccountID, finalName, folderName, size)
	publishTransfer("started")

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":        true,
		"skip":      false,
		"uploadId":  uploadID,
		"uploadUrl": sess.UploadURL,
		"logId":     logID,
		"replaceId": replaceID,
		"folder":    folderName,
		"fileName":  finalName,
		"mimeType":  mimeType,
	})
}

func (s *Server) handleShortcutDirectComplete(w http.ResponseWriter, r *http.Request) {
	tok, ok := s.authenticateShortcutRequest(w, r)
	if !ok {
		return
	}

	var body struct {
		UploadID      string          `json:"uploadId"`
		LogID         json.RawMessage `json:"logId"`
		ReplaceID     string          `json:"replaceId"`
		FileID        string          `json:"fileId"`
		FileMeta      json.RawMessage `json:"fileMeta"`
		DriveResponse json.RawMessage `json:"driveResponse"`
		Error         string          `json:"error"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid json payload")
		return
	}

	uploadID := strings.TrimSpace(body.UploadID)
	logID := parseFlexibleInt64(body.LogID)
	if uploadID == "" {
		if latest, err := s.db.GetLatestUploadSessionForAccount(r.Context(), tok.AccountID); err == nil && latest != nil {
			uploadID = latest.ID
		}
	}
	if uploadID == "" {
		writeError(w, http.StatusBadRequest, "uploadId is required")
		return
	}

	publishTransfer := func(detail string) {
		if s.broker != nil {
			s.broker.Publish(realtime.Event{
				Type:      "shortcut_transfer",
				AccountID: tok.AccountID,
				Detail:    detail,
			})
		}
	}

	sess, err := s.db.GetUploadSession(r.Context(), uploadID)
	if err == nil && sess.AccountID != tok.AccountID {
		writeError(w, http.StatusForbidden, "upload session does not belong to this account")
		return
	}
	if logID <= 0 {
		hintName := ""
		if err == nil && sess != nil {
			hintName = sess.FileName
		}
		logID = s.db.FindLatestActiveShortcutLog(r.Context(), tok.AccountID, hintName)
	}

	if errMsg := strings.TrimSpace(body.Error); errMsg != "" {
		s.provider.CancelUpload(uploadID)
		s.db.FinishShortcutTransferLog(r.Context(), logID, "", 0, 0, "error", errMsg)
		publishTransfer("error")
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "message": errMsg})
		return
	}

	meta := body.FileMeta
	if len(meta) == 0 && len(body.DriveResponse) > 0 {
		meta = body.DriveResponse
	}
	fileID := strings.TrimSpace(body.FileID)
	if fileID == "" && len(meta) > 0 {
		var parsed struct {
			ID string `json:"id"`
		}
		if json.Unmarshal(meta, &parsed) == nil && parsed.ID != "" {
			fileID = parsed.ID
		}
	}

	rec, err := s.provider.FinalizeUpload(r.Context(), uploadID, fileID, meta)
	if err != nil {
		s.db.FinishShortcutTransferLog(r.Context(), logID, "", 0, 0, "error", err.Error())
		publishTransfer("error")
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}

	replaceID := strings.TrimSpace(body.ReplaceID)
	if replaceID != "" && rec != nil && replaceID != rec.ID {
		trashed := true
		_, _ = s.provider.UpdateFile(r.Context(), tok.AccountID, replaceID, storage.UpdatePatch{Trashed: &trashed})
	}

	finalName := ""
	var finalSize int64
	if rec != nil {
		finalName = rec.Name
		finalSize = rec.Size
	}
	s.db.FinishShortcutTransferLog(r.Context(), logID, finalName, finalSize, finalSize, "done", "")
	s.db.TouchShortcutToken(r.Context(), tok.AccountID, 1)
	s.logSecurityEvent(r, "Shortcut", "shortcut_upload", fmt.Sprintf("1 item (direct) to %s", tok.FolderName))
	publishTransfer("done")

	folderLabel := tok.FolderName
	if folderLabel == "" {
		folderLabel = "Camera Roll"
	}
	msg := fmt.Sprintf("Saved to %s", folderLabel)
	if finalName != "" {
		msg = fmt.Sprintf("Saved %s to %s", finalName, folderLabel)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":       true,
		"uploaded": 1,
		"file":     rec,
		"folder":   folderLabel,
		"message":  msg,
	})
}
