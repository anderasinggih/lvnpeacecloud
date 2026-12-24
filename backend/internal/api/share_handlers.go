package api

import (
	"archive/zip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"

	"lvnpeace/backend/internal/crypto"
	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/model"
)

var validSlugRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-_]{1,62}$`)

func (s *Server) handleListShares(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"shares": []any{}})
		return
	}
	list, err := s.db.ListShares(r.Context(), accountID, r.URL.Query().Get("fileId"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"shares": list})
}

func (s *Server) handleCreateShare(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	var body struct {
		FileID       string `json:"fileId"`
		Slug         string `json:"slug"`
		Pin          string `json:"pin"`
		ExpiresHours int    `json:"expiresHours"` // 0 = never
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || strings.TrimSpace(body.FileID) == "" {
		writeError(w, http.StatusBadRequest, "fileId is required")
		return
	}
	if !s.requireVaultForItem(w, r, accountID, body.FileID) {
		return
	}

	slug := strings.ToLower(strings.TrimSpace(body.Slug))
	if slug == "" {
		slug, err = crypto.GenerateSlug(8)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}
	if !validSlugRe.MatchString(slug) {
		writeError(w, http.StatusBadRequest, "slug must be 2-63 lowercase letters, numbers, '-' or '_'")
		return
	}

	var hash string
	if pin := strings.TrimSpace(body.Pin); pin != "" {
		hash, err = crypto.HashArgon2id(pin)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}

	var exp *time.Time
	if body.ExpiresHours > 0 {
		t := time.Now().UTC().Add(time.Duration(body.ExpiresHours) * time.Hour)
		exp = &t
	}

	link, err := s.db.CreateShareLink(r.Context(), accountID, slug, body.FileID, hash, exp)
	if err != nil {
		writeError(w, http.StatusConflict, "slug already exists or failed to create share link")
		return
	}
	writeJSON(w, http.StatusCreated, link)
}

func (s *Server) handleDeleteShare(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid share id")
		return
	}
	if err := s.db.DeleteShareLink(r.Context(), accountID, id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) loadActivePublicShare(w http.ResponseWriter, r *http.Request, slug string) (*model.ShareLink, bool) {
	link, err := s.db.GetShareBySlug(r.Context(), slug)
	if errors.Is(err, db.ErrNotFound) {
		writeError(w, http.StatusNotFound, "share link not found")
		return nil, false
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return nil, false
	}
	if link.ExpiresAt != nil && time.Now().UTC().After(*link.ExpiresAt) {
		writeError(w, http.StatusGone, "share link has expired")
		return nil, false
	}
	f, err := s.db.GetFile(r.Context(), link.AccountID, link.FileID)
	if err != nil || f.Trashed {
		writeError(w, http.StatusNotFound, "shared item unavailable")
		return nil, false
	}
	if protected, err := s.db.IsPathProtected(r.Context(), link.AccountID, link.FileID); err == nil && protected {
		writeError(w, http.StatusForbidden, "shared item is protected")
		return nil, false
	}
	return link, true
}

func (s *Server) handlePublicShareMeta(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	link, ok := s.loadActivePublicShare(w, r, slug)
	if !ok {
		return
	}

	unlocked := !link.HasPassword || s.auth.Sessions().VerifyShareUnlock(r, slug)
	resp := map[string]any{
		"slug":             link.Slug,
		"fileName":         link.FileName,
		"fileMimeType":     link.FileMimeType,
		"fileSize":         link.FileSize,
		"isFolder":         link.IsFolder,
		"requiresPassword": link.HasPassword && !unlocked,
		"unlocked":         unlocked,
		"expiresAt":        link.ExpiresAt,
		"downloadCount":    link.DownloadCount,
	}

	if unlocked && link.IsFolder {
		folderID := strings.TrimSpace(r.URL.Query().Get("folderId"))
		if folderID == "" {
			folderID = link.FileID
		}
		allowed, err := s.db.IsDescendantOf(r.Context(), link.AccountID, folderID, link.FileID)
		if err != nil || !allowed {
			writeError(w, http.StatusForbidden, "folder outside shared scope")
			return
		}
		if protected, err := s.db.IsPathProtected(r.Context(), link.AccountID, folderID); err == nil && protected {
			writeError(w, http.StatusForbidden, "folder is protected")
			return
		}
		items, err := s.db.ListPublicFolderChildren(r.Context(), link.AccountID, folderID)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		crumbs, _ := s.db.GetScopedBreadcrumbs(r.Context(), link.AccountID, link.FileID, link.FileName, folderID)
		resp["items"] = items
		resp["breadcrumbs"] = crumbs
		resp["currentFolderId"] = folderID
	}

	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handlePublicShareUnlock(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	link, ok := s.loadActivePublicShare(w, r, slug)
	if !ok {
		return
	}

	var body struct {
		Pin string `json:"pin"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if link.HasPassword && !crypto.VerifyArgon2id(link.PasswordHash, strings.TrimSpace(body.Pin)) {
		writeError(w, http.StatusUnauthorized, "invalid PIN")
		return
	}
	if err := s.auth.Sessions().SetShareUnlock(w, slug); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to unlock share")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"unlocked": true})
}

func (s *Server) resolvePublicShareTarget(w http.ResponseWriter, r *http.Request, link *model.ShareLink) (string, bool) {
	if link.HasPassword && !s.auth.Sessions().VerifyShareUnlock(r, link.Slug) {
		writeError(w, http.StatusUnauthorized, "PIN required")
		return "", false
	}
	targetID := strings.TrimSpace(r.URL.Query().Get("fileId"))
	if targetID == "" {
		return link.FileID, true
	}
	if !link.IsFolder && targetID != link.FileID {
		writeError(w, http.StatusForbidden, "file outside shared scope")
		return "", false
	}
	allowed, err := s.db.IsDescendantOf(r.Context(), link.AccountID, targetID, link.FileID)
	if err != nil || !allowed {
		writeError(w, http.StatusForbidden, "file outside shared scope")
		return "", false
	}
	if protected, err := s.db.IsPathProtected(r.Context(), link.AccountID, targetID); err == nil && protected {
		writeError(w, http.StatusForbidden, "file is protected")
		return "", false
	}
	return targetID, true
}

func (s *Server) handlePublicShareThumbnail(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	link, ok := s.loadActivePublicShare(w, r, slug)
	if !ok {
		return
	}
	targetID, ok := s.resolvePublicShareTarget(w, r, link)
	if !ok {
		return
	}
	// For folder shares without explicit fileId (e.g. OG image), pick first image inside the folder
	if targetID == link.FileID && link.IsFolder {
		items, err := s.db.ListPublicFolderChildren(r.Context(), link.AccountID, link.FileID)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		found := ""
		for _, it := range items {
			if !it.IsFolder && (it.ThumbnailLink != "" || it.FileType == "image") {
				found = it.ID
				break
			}
		}
		if found == "" {
			http.NotFound(w, r)
			return
		}
		targetID = found
	}

	thumbPath, ct, err := s.provider.FetchThumbnail(r.Context(), link.AccountID, targetID)
	if err != nil {
		// Fall back to direct image stream when Drive thumbnail isn't present
		if f, err2 := s.db.GetFile(r.Context(), link.AccountID, targetID); err2 == nil && f.FileType == "image" {
			s.streamFileDirect(w, r, link.AccountID, targetID, false)
			return
		}
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", "public, max-age=3600")
	http.ServeFile(w, r, thumbPath)
}

func (s *Server) handlePublicShareDownload(w http.ResponseWriter, r *http.Request) {
	s.servePublicShare(w, r, true)
}

func (s *Server) handlePublicShareStream(w http.ResponseWriter, r *http.Request) {
	s.servePublicShare(w, r, false)
}

func (s *Server) servePublicShare(w http.ResponseWriter, r *http.Request, asAttachment bool) {
	slug := r.PathValue("slug")
	link, ok := s.loadActivePublicShare(w, r, slug)
	if !ok {
		return
	}
	targetID, ok := s.resolvePublicShareTarget(w, r, link)
	if !ok {
		return
	}

	// Downloading a shared folder (no specific fileId) streams a live .zip directly to the client!
	if link.IsFolder && targetID == link.FileID && asAttachment {
		_ = s.db.IncrementShareDownload(r.Context(), link.ID)
		s.streamFolderZip(w, r, link.AccountID, link.FileID, link.FileName, false)
		return
	}

	if asAttachment {
		_ = s.db.IncrementShareDownload(r.Context(), link.ID)
	}
	s.streamFileDirect(w, r, link.AccountID, targetID, asAttachment)
}

func (s *Server) streamFolderZip(w http.ResponseWriter, r *http.Request, accountID int64, folderID, folderName string, includeProtected bool) {
	zipName := strings.TrimSpace(folderName)
	if zipName == "" {
		zipName = "Folder"
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.zip"`, strings.ReplaceAll(zipName, `"`, "")))

	zw := zip.NewWriter(w)
	defer zw.Close()

	var addFolder func(ctx context.Context, currFolderID, prefix string, depth int)
	addFolder = func(ctx context.Context, currFolderID, prefix string, depth int) {
		if depth > 12 {
			return
		}
		var (
			children []model.FileRecord
			err      error
		)
		if includeProtected {
			children, err = s.db.ListFiles(ctx, db.ListFilesParams{
				AccountID:        accountID,
				ParentID:         currFolderID,
				Section:          "drive",
				IncludeProtected: true,
			})
		} else {
			children, err = s.db.ListPublicFolderChildren(ctx, accountID, currFolderID)
		}
		if err != nil {
			return
		}
		for _, child := range children {
			entryPath := child.Name
			if prefix != "" {
				entryPath = path.Join(prefix, child.Name)
			}
			if child.IsFolder {
				addFolder(ctx, child.ID, entryPath, depth+1)
				continue
			}
			stream, err := s.provider.StreamFile(ctx, accountID, child.ID, "")
			if err != nil {
				continue
			}
			if strings.HasPrefix(child.MimeType, "application/vnd.google-apps.") &&
				strings.EqualFold(stream.ContentType, "application/pdf") &&
				!strings.HasSuffix(strings.ToLower(entryPath), ".pdf") {
				entryPath += ".pdf"
			}
			if entryW, err := zw.Create(entryPath); err == nil {
				_, _ = io.Copy(entryW, stream.Body)
			}
			_ = stream.Body.Close()
		}
	}
	addFolder(r.Context(), folderID, "", 0)
}

// buildShareOGTags generates Open Graph / Twitter Card HTML meta tags for rich WhatsApp, Telegram, and iMessage previews.
func (s *Server) buildShareOGTags(ctx context.Context, slug string) string {
	link, err := s.db.GetShareBySlug(ctx, slug)
	if err != nil {
		return ""
	}
	if link.ExpiresAt != nil && time.Now().UTC().After(*link.ExpiresAt) {
		return ""
	}
	f, err := s.db.GetFile(ctx, link.AccountID, link.FileID)
	if err != nil || f.Trashed {
		return ""
	}
	if protected, err := s.db.IsPathProtected(ctx, link.AccountID, link.FileID); err == nil && protected {
		return ""
	}

	shareURL := strings.TrimRight(s.cfg.BaseURL, "/") + "/s/" + slug

	// Never leak filename or thumbnail when share link is PIN-protected
	if link.HasPassword {
		return fmt.Sprintf(`
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="LVN Drive" />
    <meta property="og:title" content="Protected Share · LVN Drive" />
    <meta property="og:description" content="PIN required to unlock this shared item." />
    <meta property="og:url" content="%s" />`,
			html.EscapeString(shareURL),
		)
	}

	desc := "Shared via LVN Drive"
	if link.IsFolder {
		desc = "Shared folder · View & download on LVN Drive"
	} else if link.FileSize > 0 {
		desc = fmt.Sprintf("%s · Shared via LVN Drive", formatHumanBytes(link.FileSize))
	}

	var sb strings.Builder
	sb.WriteString("\n    <meta property=\"og:type\" content=\"website\" />")
	sb.WriteString("\n    <meta property=\"og:site_name\" content=\"LVN Drive\" />")
	sb.WriteString(fmt.Sprintf("\n    <meta property=\"og:title\" content=\"%s\" />", html.EscapeString(link.FileName)))
	sb.WriteString(fmt.Sprintf("\n    <meta property=\"og:description\" content=\"%s\" />", html.EscapeString(desc)))
	sb.WriteString(fmt.Sprintf("\n    <meta property=\"og:url\" content=\"%s\" />", html.EscapeString(shareURL)))

	hasThumb := link.IsFolder || f.ThumbnailLink != "" || f.FileType == "image"
	if hasThumb {
		imgURL := strings.TrimRight(s.cfg.BaseURL, "/") + "/s/" + slug + "/thumbnail"
		sb.WriteString(fmt.Sprintf("\n    <meta property=\"og:image\" content=\"%s\" />", html.EscapeString(imgURL)))
		sb.WriteString("\n    <meta name=\"twitter:card\" content=\"summary_large_image\" />")
	}
	return sb.String()
}

func formatHumanBytes(b int64) string {
	const unit = 1024
	if b < unit {
		return fmt.Sprintf("%d B", b)
	}
	div, exp := int64(unit), 0
	for n := b / unit; n >= unit; n /= unit {
		div *= unit
		exp++
	}
	return fmt.Sprintf("%.1f %cB", float64(b)/float64(div), "KMGTPE"[exp])
}
