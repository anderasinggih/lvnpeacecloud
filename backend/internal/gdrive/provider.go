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
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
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

const fileFields = "id,name,mimeType,parents,size,starred,trashed,shared,ownedByMe,capabilities(canRename,canMoveItemWithinDrive,canTrash,canDelete),modifiedTime,createdTime,imageMediaMetadata(time),webViewLink,thumbnailLink,md5Checksum"

type Provider struct {
	cfg           config.Config
	db            *db.DB
	oauth         *OAuthManager
	broker        *realtime.Broker
	syncLock      sync.Map // accountID -> *sync.Mutex
	lastQuotaUnix sync.Map // accountID -> int64 unix seconds
	lastPruneUnix atomic.Int64
}

var _ storage.Provider = (*Provider)(nil)

func NewProvider(cfg config.Config, database *db.DB, oauth *OAuthManager, broker *realtime.Broker) *Provider {
	_ = os.MkdirAll(cfg.ThumbCacheDir, 0o755)
	return &Provider{
		cfg:    cfg,
		db:     database,
		oauth:  oauth,
		broker: broker,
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
	existing, err := p.db.GetFileMeta(ctx, accountID, fileID)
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

func (p *Provider) CopyFile(ctx context.Context, accountID int64, fileID, destParentID string) (model.FileRecord, error) {
	srv, err := p.oauth.DriveService(ctx, accountID)
	if err != nil {
		return model.FileRecord{}, err
	}
	acc, err := p.db.GetAccount(ctx, accountID)
	if err != nil {
		return model.FileRecord{}, err
	}
	if destParentID == "" || destParentID == "root" {
		destParentID = acc.RootFolderID
	}

	src, err := p.db.GetFile(ctx, accountID, fileID)
	if err != nil {
		return model.FileRecord{}, err
	}

	if src.IsFolder {
		if inside, err := p.db.IsDescendantOf(ctx, accountID, destParentID, src.ID); err == nil && inside {
			return model.FileRecord{}, errors.New("cannot copy a folder inside itself")
		}
	}

	rec, err := p.copyRecursive(ctx, srv, accountID, *src, destParentID, 0)
	if err != nil {
		return model.FileRecord{}, err
	}
	p.broker.Publish(realtime.Event{Type: "files_updated", AccountID: accountID, Detail: "copy"})
	return rec, nil
}

func (p *Provider) copyRecursive(ctx context.Context, srv *drive.Service, accountID int64, src model.FileRecord, destParentID string, depth int) (model.FileRecord, error) {
	if depth > 12 {
		return model.FileRecord{}, errors.New("folder copy exceeded maximum nesting depth")
	}

	name := src.Name
	if depth == 0 && src.ParentID == destParentID {
		name = copyFileName(src.Name, src.IsFolder)
	}

	if !src.IsFolder {
		copied, err := srv.Files.Copy(src.ID, &drive.File{
			Name:    name,
			Parents: []string{destParentID},
		}).Fields(fileFields).Context(ctx).Do()
		if err != nil {
			return model.FileRecord{}, err
		}
		rec := mapDriveFile(accountID, copied)
		if rec.ParentID == "" {
			rec.ParentID = destParentID
		}
		if err := p.db.UpsertFile(ctx, rec); err != nil {
			return model.FileRecord{}, err
		}
		return rec, nil
	}

	created, err := srv.Files.Create(&drive.File{
		Name:     name,
		MimeType: model.FolderMimeType,
		Parents:  []string{destParentID},
	}).Fields(fileFields).Context(ctx).Do()
	if err != nil {
		return model.FileRecord{}, err
	}
	folderRec := mapDriveFile(accountID, created)
	if folderRec.ParentID == "" {
		folderRec.ParentID = destParentID
	}
	if err := p.db.UpsertFile(ctx, folderRec); err != nil {
		return model.FileRecord{}, err
	}

	children, err := p.db.ListFiles(ctx, db.ListFilesParams{
		AccountID:        accountID,
		ParentID:         src.ID,
		Section:          "drive",
		Limit:            2000,
		IncludeProtected: true,
	})
	if err == nil {
		for _, child := range children {
			_, _ = p.copyRecursive(ctx, srv, accountID, child, folderRec.ID, depth+1)
		}
	}
	return folderRec, nil
}

func copyFileName(name string, isFolder bool) string {
	if isFolder {
		return name + " copy"
	}
	ext := filepath.Ext(name)
	if ext == "" || ext == name {
		return name + " copy"
	}
	return strings.TrimSuffix(name, ext) + " copy" + ext
}

func (p *Provider) DeleteFile(ctx context.Context, accountID int64, fileID string) error {
	var deletedSize int64
	if existing, err := p.db.GetFileMeta(ctx, accountID, fileID); err == nil && !existing.IsFolder {
		deletedSize = existing.Size
	}
	srv, err := p.oauth.DriveService(ctx, accountID)
	if err != nil {
		return err
	}
	if err := srv.Files.Delete(fileID).Context(ctx).Do(); err != nil {
		var gErr *googleapi.Error

		if !errors.As(err, &gErr) || gErr.Code != http.StatusNotFound {
			return err
		}
	}
	if err := p.db.DeleteFile(ctx, accountID, fileID); err != nil {
		return err
	}
	if deletedSize > 0 {
		_ = p.db.AdjustAccountStorageUsed(ctx, accountID, -deletedSize)
	}
	baseThumb := fmt.Sprintf("%d_%s", accountID, sanitizeFilename(fileID))
	_ = os.Remove(filepath.Join(p.cfg.ThumbCacheDir, baseThumb+".img"))
	_ = os.Remove(filepath.Join(p.cfg.ThumbCacheDir, baseThumb+"_sm.img"))
	_ = os.Remove(filepath.Join(p.cfg.ThumbCacheDir, baseThumb+"_lg.img"))
	p.broker.Publish(realtime.Event{Type: "files_updated", AccountID: accountID, Detail: "delete"})
	p.RefreshQuotaAsync(accountID, false)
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
	p.RefreshQuotaAsync(accountID, true)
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

func (p *Provider) FetchThumbnail(ctx context.Context, accountID int64, fileID, size string) (string, string, error) {
	variant := "sm"
	driveSize := "s280"
	if strings.EqualFold(size, "lg") {
		variant = "lg"
		driveSize = "s720"
	}

	safeName := fmt.Sprintf("%d_%s_%s.img", accountID, sanitizeFilename(fileID), variant)
	cachePath := filepath.Join(p.cfg.ThumbCacheDir, safeName)
	if info, err := os.Stat(cachePath); err == nil && info.Size() > 0 {
		return cachePath, "image/jpeg", nil
	}

	rec, err := p.db.GetFileMeta(ctx, accountID, fileID)
	if err != nil {
		return "", "", err
	}

	client, err := p.oauth.HTTPClientForAccount(ctx, accountID)
	if err != nil {
		return "", "", err
	}

	downloadToCache := func(rawURL string) (string, error) {
		if rawURL == "" {
			return "", db.ErrNotFound
		}
		candidates := []string{upgradeThumbSize(rawURL, driveSize)}
		if candidates[0] != rawURL {
			candidates = append(candidates, rawURL)
		}

		var lastErr error
		for _, u := range candidates {
			req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
			if err != nil {
				lastErr = err
				continue
			}
			resp, err := client.Do(req)
			if err != nil {
				lastErr = err
				continue
			}
			if resp.StatusCode != http.StatusOK {
				_ = resp.Body.Close()
				lastErr = fmt.Errorf("thumbnail status %d", resp.StatusCode)
				continue
			}

			tmpPath := fmt.Sprintf("%s.%d.tmp", cachePath, time.Now().UnixNano())
			f, err := os.Create(tmpPath)
			if err != nil {
				_ = resp.Body.Close()
				return "", err
			}
			n, copyErr := io.Copy(f, resp.Body)
			_ = resp.Body.Close()
			_ = f.Close()
			if copyErr != nil || n == 0 {
				_ = os.Remove(tmpPath)
				if copyErr != nil {
					lastErr = copyErr
				} else {
					lastErr = errors.New("empty thumbnail response")
				}
				continue
			}
			if err := os.Rename(tmpPath, cachePath); err != nil {
				_ = os.Remove(tmpPath)
				return "", err
			}
			ct := resp.Header.Get("Content-Type")
			if ct == "" {
				ct = "image/jpeg"
			}
			return ct, nil
		}
		return "", lastErr
	}

	if rec.ThumbnailLink != "" {
		if ct, err := downloadToCache(rec.ThumbnailLink); err == nil {
			return cachePath, ct, nil
		}
	}

	srv, err := p.oauth.DriveService(ctx, accountID)
	if err != nil {
		return "", "", err
	}
	df, err := srv.Files.Get(fileID).Fields("thumbnailLink").Context(ctx).Do()
	if err != nil {
		return "", "", err
	}
	if strings.TrimSpace(df.ThumbnailLink) == "" {
		return "", "", db.ErrNotFound
	}
	_ = p.db.UpdateFileThumbnailLink(ctx, accountID, fileID, df.ThumbnailLink)

	ct, err := downloadToCache(df.ThumbnailLink)
	if err != nil {
		return "", "", err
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
	if req.ModifiedTime != "" {
		if ts, err := time.Parse(time.RFC3339, req.ModifiedTime); err == nil {
			iso := ts.UTC().Format(time.RFC3339)
			meta["modifiedTime"] = iso
			meta["createdTime"] = iso
		}
	}
	payload, _ := json.Marshal(meta)

	initURL := "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=" + fileFields
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, initURL, bytes.NewReader(payload))
	if err != nil {
		return "", err
	}
	httpReq.Header.Set("Content-Type", "application/json; charset=UTF-8")
	if req.Origin != "" {
		httpReq.Header.Set("Origin", req.Origin)
	}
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
	nowUnix := time.Now().Unix()
	if prev := p.lastPruneUnix.Load(); nowUnix-prev >= 600 && p.lastPruneUnix.CompareAndSwap(prev, nowUnix) {
		_ = p.db.PruneExpiredUploadSessions(ctx, 48*time.Hour)
	}
	mimeType := strings.TrimSpace(req.MimeType)
	if mimeType == "" {
		mimeType = "application/octet-stream"
	}
	if err := p.db.CreateUploadSession(ctx, db.UploadSession{
		ID:            uploadID,
		AccountID:     accountID,
		ParentID:      parentID,
		FileName:      strings.TrimSpace(req.Name),
		MimeType:      mimeType,
		TotalSize:     req.Size,
		UploadURL:     loc,
		UploadedBytes: 0,
	}); err != nil {
		return "", err
	}
	return uploadID, nil
}

func parseDriveRangeEnd(rangeHdr string) (int64, bool) {
	rangeHdr = strings.TrimSpace(rangeHdr)
	if rangeHdr == "" {
		return 0, false
	}
	idx := strings.LastIndexByte(rangeHdr, '-')
	if idx < 0 || idx+1 >= len(rangeHdr) {
		return 0, false
	}
	end, err := strconv.ParseInt(strings.TrimSpace(rangeHdr[idx+1:]), 10, 64)
	if err != nil || end < 0 {
		return 0, false
	}
	return end + 1, true
}

func (p *Provider) QueryUploadStatus(ctx context.Context, uploadID string) (*storage.UploadStatus, error) {
	sess, err := p.db.GetUploadSession(ctx, uploadID)
	if errors.Is(err, db.ErrNotFound) {
		return &storage.UploadStatus{UploadID: uploadID, Expired: true}, nil
	}
	if err != nil {
		return nil, err
	}

	client, err := p.oauth.HTTPClientForAccount(ctx, sess.AccountID)
	if err != nil {
		return nil, err
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPut, sess.UploadURL, nil)
	if err != nil {
		return nil, err
	}
	if sess.TotalSize > 0 {
		httpReq.Header.Set("Content-Range", fmt.Sprintf("bytes */%d", sess.TotalSize))
	} else {
		httpReq.Header.Set("Content-Range", "bytes */*")
	}
	httpReq.ContentLength = 0

	resp, err := client.Do(httpReq)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusPermanentRedirect {
		var offset int64
		if next, ok := parseDriveRangeEnd(resp.Header.Get("Range")); ok {
			offset = next
		}
		_ = p.db.UpdateUploadSessionOffset(ctx, uploadID, offset)
		return &storage.UploadStatus{
			UploadID:      uploadID,
			UploadURL:     sess.UploadURL,
			UploadedBytes: offset,
			TotalSize:     sess.TotalSize,
			Completed:     false,
		}, nil
	}

	if resp.StatusCode == http.StatusOK || resp.StatusCode == http.StatusCreated {
		var df drive.File
		var recPtr *model.FileRecord
		if err := json.NewDecoder(resp.Body).Decode(&df); err == nil && df.Id != "" {
			rec := mapDriveFile(sess.AccountID, &df)
			if rec.ParentID == "" {
				rec.ParentID = sess.ParentID
			}
			_ = p.db.UpsertFile(ctx, rec)
			recPtr = &rec
			p.broker.Publish(realtime.Event{Type: "files_updated", AccountID: sess.AccountID, Detail: "upload"})
		}
		_ = p.db.DeleteUploadSession(ctx, uploadID)
		return &storage.UploadStatus{
			UploadID:      uploadID,
			UploadedBytes: sess.TotalSize,
			TotalSize:     sess.TotalSize,
			Completed:     true,
			File:          recPtr,
		}, nil
	}

	if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone {
		_ = p.db.DeleteUploadSession(ctx, uploadID)
		return &storage.UploadStatus{UploadID: uploadID, Expired: true}, nil
	}

	return &storage.UploadStatus{
		UploadID:      uploadID,
		UploadURL:     sess.UploadURL,
		UploadedBytes: sess.UploadedBytes,
		TotalSize:     sess.TotalSize,
	}, nil
}

func (p *Provider) FinalizeUpload(ctx context.Context, uploadID, driveFileID string, fileMetaJSON []byte) (*model.FileRecord, error) {
	sess, err := p.db.GetUploadSession(ctx, uploadID)
	if errors.Is(err, db.ErrNotFound) {
		return nil, errors.New("upload session not found or already finalized")
	}
	if err != nil {
		return nil, err
	}

	var df *drive.File
	if len(fileMetaJSON) > 2 {
		var parsed drive.File
		if err := json.Unmarshal(fileMetaJSON, &parsed); err == nil && strings.TrimSpace(parsed.Id) != "" {
			if parsed.Name == "" {
				parsed.Name = sess.FileName
			}
			if parsed.MimeType == "" {
				parsed.MimeType = sess.MimeType
			}
			if parsed.Size == 0 && sess.TotalSize > 0 {
				parsed.Size = sess.TotalSize
			}
			df = &parsed
		}
	}

	if df == nil {
		if strings.TrimSpace(driveFileID) == "" {
			st, err := p.QueryUploadStatus(ctx, uploadID)
			if err != nil {
				return nil, err
			}
			if st.Completed && st.File != nil {
				return st.File, nil
			}
			return nil, errors.New("upload not completed on Google Drive")
		}

		srv, err := p.oauth.DriveService(ctx, sess.AccountID)
		if err != nil {
			return nil, err
		}
		fetched, err := srv.Files.Get(strings.TrimSpace(driveFileID)).Fields(fileFields).Context(ctx).Do()
		if err != nil {
			return nil, fmt.Errorf("fetch uploaded file metadata: %w", err)
		}
		df = fetched
	}

	_ = p.db.DeleteUploadSession(ctx, uploadID)

	rec := mapDriveFile(sess.AccountID, df)
	if rec.ParentID == "" {
		rec.ParentID = sess.ParentID
	}
	if err := p.db.UpsertFile(ctx, rec); err != nil {
		return nil, err
	}
	if rec.Size > 0 {
		_ = p.db.AdjustAccountStorageUsed(ctx, sess.AccountID, rec.Size)
	}
	p.broker.Publish(realtime.Event{Type: "files_updated", AccountID: sess.AccountID, Detail: "upload"})
	p.RefreshQuotaAsync(sess.AccountID, false)
	return &rec, nil
}

func (p *Provider) UploadChunk(ctx context.Context, uploadID, contentRange string, body io.Reader, contentLength int64) (*storage.ChunkResult, error) {
	sess, err := p.db.GetUploadSession(ctx, uploadID)
	if errors.Is(err, db.ErrNotFound) {
		return nil, errors.New("upload session not found or expired")
	}
	if err != nil {
		return nil, err
	}

	data, err := io.ReadAll(body)
	if err != nil {
		return nil, fmt.Errorf("read upload chunk: %w", err)
	}

	client, err := p.oauth.HTTPClientForAccount(ctx, sess.AccountID)
	if err != nil {
		return nil, err
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPut, sess.UploadURL, bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	if contentRange != "" {
		httpReq.Header.Set("Content-Range", contentRange)
	}
	httpReq.ContentLength = int64(len(data))

	resp, err := client.Do(httpReq)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusPermanentRedirect {
		var uploaded int64
		if next, ok := parseDriveRangeEnd(resp.Header.Get("Range")); ok {
			uploaded = next
			_ = p.db.UpdateUploadSessionOffset(ctx, uploadID, uploaded)
		}
		return &storage.ChunkResult{Completed: false, UploadedBytes: uploaded}, nil
	}
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusCreated {
		errBody, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return nil, fmt.Errorf("chunk upload failed (%d): %s", resp.StatusCode, string(errBody))
	}

	var df drive.File
	if err := json.NewDecoder(resp.Body).Decode(&df); err != nil {
		return nil, fmt.Errorf("decode uploaded file: %w", err)
	}

	_ = p.db.DeleteUploadSession(ctx, uploadID)

	rec := mapDriveFile(sess.AccountID, &df)
	if rec.ParentID == "" {
		rec.ParentID = sess.ParentID
	}
	if err := p.db.UpsertFile(ctx, rec); err != nil {
		return nil, err
	}
	p.broker.Publish(realtime.Event{Type: "files_updated", AccountID: sess.AccountID, Detail: "upload"})
	return &storage.ChunkResult{Completed: true, UploadedBytes: sess.TotalSize, File: &rec}, nil
}

func (p *Provider) CancelUpload(uploadID string) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	sess, err := p.db.GetUploadSession(ctx, uploadID)
	if err == nil {
		if client, err := p.oauth.HTTPClientForAccount(ctx, sess.AccountID); err == nil {
			if req, err := http.NewRequestWithContext(ctx, http.MethodDelete, sess.UploadURL, nil); err == nil {
				if resp, err := client.Do(req); err == nil {
					_ = resp.Body.Close()
				}
			}
		}
	}
	_ = p.db.DeleteUploadSession(ctx, uploadID)
}

var (
	reFilenameDateTime = regexp.MustCompile(`(?:^|[^0-9])((?:199|20[0-3])[0-9])[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12][0-9]|3[01])(?:[\sT_-]|(?:\s+at\s+))([01][0-9]|2[0-3])[:._-]?([0-5][0-9])[:._-]?([0-5][0-9])(?:[^0-9]|$)`)
	reFilenameDateOnly = regexp.MustCompile(`(?:^|[^0-9])((?:199|20[0-3])[0-9])[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12][0-9]|3[01])(?:[^0-9]|$)`)
)

func parseExifTime(raw string) *time.Time {
	s := strings.TrimSpace(raw)
	if s == "" {
		return nil
	}
	layouts := []string{
		"2006:01:02 15:04:05",
		"2006-01-02 15:04:05",
		time.RFC3339,
		"2006:01:02 15:04:05-07:00",
		"2006:01:02 15:04:05Z07:00",
	}
	for _, layout := range layouts {
		if t, err := time.Parse(layout, s); err == nil {
			if t.Year() >= 1990 && t.Before(time.Now().Add(48*time.Hour)) {
				u := t.UTC()
				return &u
			}
		}
	}
	return nil
}

func parseFilenameTime(name string) *time.Time {
	nowLimit := time.Now().Add(48 * time.Hour)
	if m := reFilenameDateTime.FindStringSubmatch(name); len(m) == 7 {
		yr, _ := strconv.Atoi(m[1])
		mo, _ := strconv.Atoi(m[2])
		da, _ := strconv.Atoi(m[3])
		hr, _ := strconv.Atoi(m[4])
		mi, _ := strconv.Atoi(m[5])
		se, _ := strconv.Atoi(m[6])
		t := time.Date(yr, time.Month(mo), da, hr, mi, se, 0, time.UTC)
		if t.Year() == yr && int(t.Month()) == mo && t.Day() == da && t.Before(nowLimit) {
			return &t
		}
	}
	if m := reFilenameDateOnly.FindStringSubmatch(name); len(m) == 4 {
		yr, _ := strconv.Atoi(m[1])
		mo, _ := strconv.Atoi(m[2])
		da, _ := strconv.Atoi(m[3])
		t := time.Date(yr, time.Month(mo), da, 12, 0, 0, 0, time.UTC)
		if t.Year() == yr && int(t.Month()) == mo && t.Day() == da && t.Before(nowLimit) {
			return &t
		}
	}
	return nil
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

	var exifPtr *time.Time
	if df.ImageMediaMetadata != nil && df.ImageMediaMetadata.Time != "" {
		exifPtr = parseExifTime(df.ImageMediaMetadata.Time)
	}
	if exifPtr != nil {
		crtPtr = exifPtr
	} else {
		if modPtr != nil && (crtPtr == nil || modPtr.Before(*crtPtr)) {
			u := *modPtr
			crtPtr = &u
		}
		if fnPtr := parseFilenameTime(df.Name); fnPtr != nil {
			if crtPtr == nil || fnPtr.Before(*crtPtr) {
				crtPtr = fnPtr
			}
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
