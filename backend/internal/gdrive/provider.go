package gdrive

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"google.golang.org/api/drive/v3"
	"google.golang.org/api/googleapi"
	"lvnpeace/backend/internal/config"
	"lvnpeace/backend/internal/crypto"
	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/model"
	"lvnpeace/backend/internal/realtime"
	"lvnpeace/backend/internal/storage"
)

const fileFields = "id,name,mimeType,parents,size,starred,trashed,shared,ownedByMe,capabilities(canRename,canMoveItemWithinDrive,canTrash,canDelete),modifiedTime,createdTime,webViewLink,thumbnailLink,md5Checksum"

type uploadSession struct {
	accountID int64
	uploadURL string
	parentID  string
	createdAt time.Time
}

type Provider struct {
	cfg      config.Config
	db       *db.DB
	oauth    *OAuthManager
	broker   *realtime.Broker
	syncLock sync.Map // accountID -> *sync.Mutex

	upMu    sync.Mutex
	uploads map[string]uploadSession
}

var _ storage.Provider = (*Provider)(nil)

func NewProvider(cfg config.Config, database *db.DB, oauth *OAuthManager, broker *realtime.Broker) *Provider {
	_ = os.MkdirAll(cfg.ThumbCacheDir, 0o755)
	return &Provider{
		cfg:     cfg,
		db:      database,
		oauth:   oauth,
		broker:  broker,
		uploads: make(map[string]uploadSession),
	}
}

func (p *Provider) Name() string { return "gdrive" }

func (p *Provider) lockFor(accountID int64) *sync.Mutex {
	val, _ := p.syncLock.LoadOrStore(accountID, &sync.Mutex{})
	return val.(*sync.Mutex)
}

func (p *Provider) CreateFolder(ctx context.Context, accountID int64, parentID, name string) (model.FileRecord, error) {
	srv, err := p.oauth.DriveService(ctx, accountID)
	if err != nil {
		return model.FileRecord{}, err
	}
	acc, err := p.db.GetAccount(ctx, accountID)
	if err != nil {
		return model.FileRecord{}, err
	}
	if parentID == "" || parentID == "root" {
		parentID = acc.RootFolderID
	}

	df := &drive.File{
		Name:     strings.TrimSpace(name),
		MimeType: model.FolderMimeType,
	}
	if parentID != "" {
		df.Parents = []string{parentID}
	}
	created, err := srv.Files.Create(df).Fields(fileFields).Context(ctx).Do()
	if err != nil {
		return model.FileRecord{}, err
	}
	rec := mapDriveFile(accountID, created)
	if err := p.db.UpsertFile(ctx, rec); err != nil {
		return model.FileRecord{}, err
	}
	p.broker.Publish(realtime.Event{Type: "files_updated", AccountID: accountID, Detail: "mkdir"})
	return rec, nil
}

func (p *Provider) UpdateFile(ctx context.Context, accountID int64, fileID string, patch storage.UpdatePatch) (model.FileRecord, error) {
	srv, err := p.oauth.DriveService(ctx, accountID)
	if err != nil {
		return model.FileRecord{}, err
	}
	existing, err := p.db.GetFile(ctx, accountID, fileID)
	if err != nil {
		return model.FileRecord{}, err
	}
	acc, err := p.db.GetAccount(ctx, accountID)
	if err != nil {
		return model.FileRecord{}, err
	}

	body := &drive.File{}
	var forceSend []string
	if patch.Name != nil {
		body.Name = strings.TrimSpace(*patch.Name)
	}
	if patch.Starred != nil {
		body.Starred = *patch.Starred
		forceSend = append(forceSend, "Starred")
	}
	if patch.Trashed != nil {
		body.Trashed = *patch.Trashed
		forceSend = append(forceSend, "Trashed")
	}
	body.ForceSendFields = forceSend

	call := srv.Files.Update(fileID, body).Fields(fileFields).Context(ctx)
	if patch.ParentID != nil {
		newParent := *patch.ParentID
		if newParent == "" || newParent == "root" {
			newParent = acc.RootFolderID
		}
		if newParent != "" && newParent != existing.ParentID {
			call = call.AddParents(newParent)
			if existing.ParentID != "" {
				call = call.RemoveParents(existing.ParentID)
			}
		}
	}

	updated, err := call.Do()
	if err != nil {
		return model.FileRecord{}, err
	}
	rec := mapDriveFile(accountID, updated)
	if err := p.db.UpsertFile(ctx, rec); err != nil {
		return model.FileRecord{}, err
	}
	p.broker.Publish(realtime.Event{Type: "files_updated", AccountID: accountID, Detail: "update"})
	return rec, nil
}

func (p *Provider) DeleteFile(ctx context.Context, accountID int64, fileID string) error {
	srv, err := p.oauth.DriveService(ctx, accountID)
	if err != nil {
		return err
	}
	if err := srv.Files.Delete(fileID).Context(ctx).Do(); err != nil {
		var gErr *googleapi.Error
		// Treat 404 as already deleted on Drive (e.g. child deleted along with its parent folder)
		if !errors.As(err, &gErr) || gErr.Code != http.StatusNotFound {
			return err
		}
	}
	if err := p.db.DeleteFile(ctx, accountID, fileID); err != nil {
		return err
	}
	_ = os.Remove(filepath.Join(p.cfg.ThumbCacheDir, fmt.Sprintf("%d_%s.img", accountID, sanitizeFilename(fileID))))
	p.broker.Publish(realtime.Event{Type: "files_updated", AccountID: accountID, Detail: "delete"})
	return nil
}

func (p *Provider) EmptyTrash(ctx context.Context, accountID int64) error {
	srv, err := p.oauth.DriveService(ctx, accountID)
	if err != nil {
		return err
	}
	if err := srv.Files.EmptyTrash().Context(ctx).Do(); err != nil {
		return err
	}
	if err := p.db.DeleteTrashedFiles(ctx, accountID); err != nil {
		return err
	}
	p.broker.Publish(realtime.Event{Type: "files_updated", AccountID: accountID, Detail: "empty_trash"})
	return nil
}

func isGoogleWorkspaceExportable(mimeType string) bool {
	switch mimeType {
	case "application/vnd.google-apps.document",
		"application/vnd.google-apps.spreadsheet",
		"application/vnd.google-apps.presentation",
		"application/vnd.google-apps.drawing":
		return true
	default:
		return false
	}
}

func (p *Provider) StreamFile(ctx context.Context, accountID int64, fileID, rangeHeader string) (*storage.StreamResponse, error) {
	client, err := p.oauth.HTTPClientForAccount(ctx, accountID)
	if err != nil {
		return nil, err
	}

	isWorkspace := false
	if rec, err := p.db.GetFile(ctx, accountID, fileID); err == nil && isGoogleWorkspaceExportable(rec.MimeType) {
		isWorkspace = true
	}

	var endpoint string
	if isWorkspace {
		endpoint = fmt.Sprintf("https://www.googleapis.com/drive/v3/files/%s/export?mimeType=application/pdf", fileID)
	} else {
		endpoint = fmt.Sprintf("https://www.googleapis.com/drive/v3/files/%s?alt=media", fileID)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	if rangeHeader != "" && !isWorkspace {
		req.Header.Set("Range", rangeHeader)
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode >= 400 {
		defer resp.Body.Close()
		return nil, fmt.Errorf("drive stream error: status %d", resp.StatusCode)
	}
	ct := resp.Header.Get("Content-Type")
	if isWorkspace && ct == "" {
		ct = "application/pdf"
	}
	return &storage.StreamResponse{
		Body:          resp.Body,
		StatusCode:    resp.StatusCode,
		ContentType:   ct,
		ContentLength: resp.Header.Get("Content-Length"),
		ContentRange:  resp.Header.Get("Content-Range"),
		AcceptRanges:  resp.Header.Get("Accept-Ranges"),
	}, nil
}

func (p *Provider) FetchThumbnail(ctx context.Context, accountID int64, fileID string) (string, string, error) {
	safeName := fmt.Sprintf("%d_%s.img", accountID, sanitizeFilename(fileID))
	cachePath := filepath.Join(p.cfg.ThumbCacheDir, safeName)
	if info, err := os.Stat(cachePath); err == nil && info.Size() > 0 {
		return cachePath, "image/jpeg", nil
	}

	rec, err := p.db.GetFile(ctx, accountID, fileID)
	if err != nil {
		return "", "", err
	}
	if rec.ThumbnailLink == "" {
		return "", "", db.ErrNotFound
	}

	// Request crisp 640px thumbnail for frameless photo grid
	thumbURL := upgradeThumbSize(rec.ThumbnailLink, "s640")
	client, err := p.oauth.HTTPClientForAccount(ctx, accountID)
	if err != nil {
		return "", "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, thumbURL, nil)
	if err != nil {
		return "", "", err
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", "", fmt.Errorf("thumbnail status %d", resp.StatusCode)
	}

	tmpPath := cachePath + ".tmp"
	f, err := os.Create(tmpPath)
	if err != nil {
		return "", "", err
	}
	if _, err := io.Copy(f, resp.Body); err != nil {
		_ = f.Close()
		_ = os.Remove(tmpPath)
		return "", "", err
	}
	_ = f.Close()
	if err := os.Rename(tmpPath, cachePath); err != nil {
		return "", "", err
	}
	ct := resp.Header.Get("Content-Type")
	if ct == "" {
		ct = "image/jpeg"
	}
	return cachePath, ct, nil
}

func (p *Provider) InitUpload(ctx context.Context, accountID int64, req storage.UploadInitRequest) (string, error) {
	client, err := p.oauth.HTTPClientForAccount(ctx, accountID)
	if err != nil {
		return "", err
	}
	acc, err := p.db.GetAccount(ctx, accountID)
	if err != nil {
		return "", err
	}
	parentID := req.ParentID
	if parentID == "" || parentID == "root" {
		parentID = acc.RootFolderID
	}

	meta := map[string]any{"name": strings.TrimSpace(req.Name)}
	if parentID != "" {
		meta["parents"] = []string{parentID}
	}
	payload, _ := json.Marshal(meta)

	initURL := "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=" + fileFields
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, initURL, bytes.NewReader(payload))
	if err != nil {
		return "", err
	}
	httpReq.Header.Set("Content-Type", "application/json; charset=UTF-8")
	if req.MimeType != "" {
		httpReq.Header.Set("X-Upload-Content-Type", req.MimeType)
	}
	if req.Size > 0 {
		httpReq.Header.Set("X-Upload-Content-Length", strconv.FormatInt(req.Size, 10))
	}

	resp, err := client.Do(httpReq)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("resumable init failed: status %d", resp.StatusCode)
	}
	loc := resp.Header.Get("Location")
	if loc == "" {
		return "", errors.New("missing resumable upload Location header")
	}

	uploadID, err := crypto.RandomHex(16)
	if err != nil {
		return "", err
	}
	p.upMu.Lock()
	// Prune stale sessions older than 6 hours
	cutoff := time.Now().Add(-6 * time.Hour)
	for k, v := range p.uploads {
		if v.createdAt.Before(cutoff) {
			delete(p.uploads, k)
		}
	}
	p.uploads[uploadID] = uploadSession{
		accountID: accountID,
		uploadURL: loc,
		parentID:  parentID,
		createdAt: time.Now(),
	}
	p.upMu.Unlock()
	return uploadID, nil
}

func (p *Provider) UploadChunk(ctx context.Context, uploadID, contentRange string, body io.Reader, contentLength int64) (*storage.ChunkResult, error) {
	p.upMu.Lock()
	sess, ok := p.uploads[uploadID]
	p.upMu.Unlock()
	if !ok {
		return nil, errors.New("upload session not found or expired")
	}

	client, err := p.oauth.HTTPClientForAccount(ctx, sess.accountID)
	if err != nil {
		return nil, err
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPut, sess.uploadURL, body)
	if err != nil {
		return nil, err
	}
	if contentRange != "" {
		httpReq.Header.Set("Content-Range", contentRange)
	}
	if contentLength >= 0 {
		httpReq.ContentLength = contentLength
	}

	resp, err := client.Do(httpReq)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	// 308 Resume Incomplete -> intermediate chunk accepted
	if resp.StatusCode == http.StatusPermanentRedirect {
		return &storage.ChunkResult{Completed: false}, nil
	}
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusCreated {
		errBody, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return nil, fmt.Errorf("chunk upload failed (%d): %s", resp.StatusCode, string(errBody))
	}

	var df drive.File
	if err := json.NewDecoder(resp.Body).Decode(&df); err != nil {
		return nil, fmt.Errorf("decode uploaded file: %w", err)
	}

	p.upMu.Lock()
	delete(p.uploads, uploadID)
	p.upMu.Unlock()

	rec := mapDriveFile(sess.accountID, &df)
	if rec.ParentID == "" {
		rec.ParentID = sess.parentID
	}
	if err := p.db.UpsertFile(ctx, rec); err != nil {
		return nil, err
	}
	p.broker.Publish(realtime.Event{Type: "files_updated", AccountID: sess.accountID, Detail: "upload"})
	return &storage.ChunkResult{Completed: true, File: &rec}, nil
}

func (p *Provider) CancelUpload(uploadID string) {
	p.upMu.Lock()
	delete(p.uploads, uploadID)
	p.upMu.Unlock()
}

func mapDriveFile(accountID int64, df *drive.File) model.FileRecord {
	var parentID string
	if len(df.Parents) > 0 {
		parentID = df.Parents[0]
	}
	var modPtr, crtPtr *time.Time
	if df.ModifiedTime != "" {
		if t, err := time.Parse(time.RFC3339, df.ModifiedTime); err == nil {
			u := t.UTC()
			modPtr = &u
		}
	}
	if df.CreatedTime != "" {
		if t, err := time.Parse(time.RFC3339, df.CreatedTime); err == nil {
			u := t.UTC()
			crtPtr = &u
		}
	}
	canRename, canMove, canTrash, canDelete := df.OwnedByMe, df.OwnedByMe, df.OwnedByMe, df.OwnedByMe
	if df.Capabilities != nil {
		canRename = df.Capabilities.CanRename
		canMove = df.Capabilities.CanMoveItemWithinDrive
		canTrash = df.Capabilities.CanTrash
		canDelete = df.Capabilities.CanDelete
	}
	return model.FileRecord{
		ID:            df.Id,
		AccountID:     accountID,
		Name:          df.Name,
		MimeType:      df.MimeType,
		FileType:      db.ClassifyFileType(df.MimeType, df.Name),
		IsFolder:      df.MimeType == model.FolderMimeType,
		ParentID:      parentID,
		Size:          df.Size,
		Starred:       df.Starred,
		Trashed:       df.Trashed,
		Shared:        df.Shared,
		OwnedByMe:     df.OwnedByMe,
		CanRename:     canRename,
		CanMove:       canMove,
		CanTrash:      canTrash,
		CanDelete:     canDelete,
		ModifiedTime:  modPtr,
		CreatedTime:   crtPtr,
		WebViewLink:   df.WebViewLink,
		ThumbnailLink: df.ThumbnailLink,
		MD5Checksum:   df.Md5Checksum,
	}
}

func upgradeThumbSize(rawURL, size string) string {
	idx := strings.LastIndex(rawURL, "=s")
	if idx == -1 {
		return rawURL
	}
	return rawURL[:idx] + "=" + size
}

func sanitizeFilename(s string) string {
	var sb strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			sb.WriteRune(r)
		}
	}
	return sb.String()
}
