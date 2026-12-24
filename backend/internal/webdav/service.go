package webdav

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"

	xwebdav "golang.org/x/net/webdav"
	"lvnpeace/backend/internal/crypto"
	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/model"
	"lvnpeace/backend/internal/storage"
)

const (
	webdavChunkSize  = 4 * 1024 * 1024
	authCacheTTL     = 60 * time.Second
	maxWebDAVReadBuf = 24 * 1024 * 1024 // Buffer up to 24 MiB for instant macOS Finder seeking
)

type cachedAuth struct {
	accountID int64
	expiresAt time.Time
}

// Service exposes a clean RFC 4918 Class 2 WebDAV mount for macOS Finder / Windows Explorer.
type Service struct {
	db       *db.DB
	provider storage.Provider
	locks    xwebdav.LockSystem

	mu        sync.RWMutex
	authCache map[string]cachedAuth
}

func NewService(database *db.DB, provider storage.Provider) *Service {
	return &Service{
		db:        database,
		provider:  provider,
		locks:     xwebdav.NewMemLS(),
		authCache: make(map[string]cachedAuth),
	}
}

func (s *Service) InvalidateAuthCache() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.authCache = make(map[string]cachedAuth)
}

func (s *Service) authenticate(ctx context.Context, username, password string) (int64, bool) {
	u := strings.ToLower(strings.TrimSpace(username))
	if u == "" || password == "" {
		return 0, false
	}
	sum := sha256.Sum256([]byte(u + "\x00" + password))
	cacheKey := hex.EncodeToString(sum[:])

	s.mu.RLock()
	if hit, ok := s.authCache[cacheKey]; ok && time.Now().Before(hit.expiresAt) {
		s.mu.RUnlock()
		return hit.accountID, true
	}
	s.mu.RUnlock()

	cred, err := s.db.GetWebDAVCredentialByUsername(ctx, u)
	if err != nil {
		return 0, false
	}
	if !crypto.VerifyArgon2id(cred.PasswordHash, password) {
		return 0, false
	}

	s.mu.Lock()
	if len(s.authCache) > 128 {
		s.authCache = make(map[string]cachedAuth)
	}
	s.authCache[cacheKey] = cachedAuth{
		accountID: cred.AccountID,
		expiresAt: time.Now().Add(authCacheTTL),
	}
	s.mu.Unlock()

	go s.db.TouchWebDAVCredential(context.Background(), cred.AccountID)
	return cred.AccountID, true
}

func (s *Service) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	username, password, ok := r.BasicAuth()
	accountID, valid := s.authenticate(r.Context(), username, password)
	if !ok || !valid {
		w.Header().Set("WWW-Authenticate", `Basic realm="LVN Drive WebDAV"`)
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	acc, err := s.db.GetAccount(r.Context(), accountID)
	if err != nil {
		http.Error(w, "Account unavailable", http.StatusServiceUnavailable)
		return
	}

	handler := &xwebdav.Handler{
		Prefix:     "/webdav",
		FileSystem: &driveFS{db: s.db, provider: s.provider, accountID: acc.ID, rootID: acc.RootFolderID},
		LockSystem: s.locks,
	}
	handler.ServeHTTP(w, r)
}

// isMacMetadataFile detects macOS Finder sidecar clutter (.DS_Store, ._*, .Spotlight-V100, etc.)
// so Finder operations succeed smoothly without polluting Google Drive.
func isMacMetadataFile(cleanPath string) bool {
	base := path.Base(cleanPath)
	return base == ".DS_Store" ||
		strings.HasPrefix(base, "._") ||
		base == ".Spotlight-V100" ||
		base == ".Trashes" ||
		base == ".fseventsd" ||
		base == ".TemporaryItems" ||
		base == "desktop.ini" ||
		base == "Thumbs.db"
}

type driveFS struct {
	db        *db.DB
	provider  storage.Provider
	accountID int64
	rootID    string
}

func cleanWebDAVPath(name string) string {
	p := path.Clean("/" + strings.TrimSpace(name))
	if p == "." {
		return "/"
	}
	return p
}

// resolvePath walks the MySQL index from My Drive root (excluding Trash and Protected Folders).
func (dfs *driveFS) resolvePath(ctx context.Context, rawPath string) (*model.FileRecord, error) {
	p := cleanWebDAVPath(rawPath)
	if p == "/" {
		now := time.Now()
		return &model.FileRecord{
			ID:           dfs.rootID,
			AccountID:    dfs.accountID,
			Name:         "My Drive",
			IsFolder:     true,
			MimeType:     model.FolderMimeType,
			ModifiedTime: &now,
		}, nil
	}

	parts := strings.Split(strings.TrimPrefix(p, "/"), "/")
	currParent := dfs.rootID
	var current *model.FileRecord

	for idx, seg := range parts {
		if seg == "" {
			continue
		}
		children, err := dfs.db.ListFiles(ctx, db.ListFilesParams{
			AccountID:        dfs.accountID,
			ParentID:         currParent,
			RootID:           dfs.rootID,
			Section:          "drive",
			Limit:            2000,
			IncludeProtected: false,
		})
		if err != nil {
			return nil, err
		}

		var found *model.FileRecord
		for i := range children {
			if children[i].Protected {
				continue
			}
			if children[i].Name == seg {
				c := children[i]
				found = &c
				break
			}
		}
		if found == nil {
			return nil, os.ErrNotExist
		}
		if idx < len(parts)-1 && !found.IsFolder {
			return nil, os.ErrNotExist
		}
		current = found
		currParent = found.ID
	}

	if current == nil {
		return nil, os.ErrNotExist
	}
	return current, nil
}

func (dfs *driveFS) Mkdir(ctx context.Context, name string, _ os.FileMode) error {
	p := cleanWebDAVPath(name)
	if p == "/" {
		return os.ErrExist
	}
	if isMacMetadataFile(p) {
		return nil
	}
	parentPath, base := path.Split(p)
	parent, err := dfs.resolvePath(ctx, parentPath)
	if err != nil {
		return err
	}
	if !parent.IsFolder {
		return os.ErrInvalid
	}
	if _, err := dfs.resolvePath(ctx, p); err == nil {
		return os.ErrExist
	}
	_, err = dfs.provider.CreateFolder(ctx, dfs.accountID, parent.ID, base)
	return err
}

func (dfs *driveFS) RemoveAll(ctx context.Context, name string) error {
	p := cleanWebDAVPath(name)
	if p == "/" {
		return os.ErrPermission
	}
	if isMacMetadataFile(p) {
		return nil
	}
	rec, err := dfs.resolvePath(ctx, p)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	if !rec.CanTrash {
		return os.ErrPermission
	}
	trashed := true
	_, err = dfs.provider.UpdateFile(ctx, dfs.accountID, rec.ID, storage.UpdatePatch{Trashed: &trashed})
	return err
}

func (dfs *driveFS) Rename(ctx context.Context, oldName, newName string) error {
	oldP := cleanWebDAVPath(oldName)
	newP := cleanWebDAVPath(newName)
	if oldP == "/" || newP == "/" {
		return os.ErrPermission
	}
	if isMacMetadataFile(oldP) || isMacMetadataFile(newP) {
		return nil
	}
	rec, err := dfs.resolvePath(ctx, oldP)
	if err != nil {
		return err
	}
	newParentPath, newBase := path.Split(newP)
	newParent, err := dfs.resolvePath(ctx, newParentPath)
	if err != nil {
		return err
	}
	if !newParent.IsFolder {
		return os.ErrInvalid
	}

	patch := storage.UpdatePatch{}
	if newBase != rec.Name {
		if !rec.CanRename {
			return os.ErrPermission
		}
		patch.Name = &newBase
	}
	if newParent.ID != rec.ParentID {
		if !rec.CanMove {
			return os.ErrPermission
		}
		patch.ParentID = &newParent.ID
	}
	_, err = dfs.provider.UpdateFile(ctx, dfs.accountID, rec.ID, patch)
	return err
}

func (dfs *driveFS) Stat(ctx context.Context, name string) (os.FileInfo, error) {
	p := cleanWebDAVPath(name)
	if isMacMetadataFile(p) {
		return nil, os.ErrNotExist
	}
	rec, err := dfs.resolvePath(ctx, p)
	if err != nil {
		return nil, err
	}
	return driveFileInfo{rec: *rec}, nil
}

func (dfs *driveFS) OpenFile(ctx context.Context, name string, flag int, _ os.FileMode) (xwebdav.File, error) {
	p := cleanWebDAVPath(name)
	isWrite := flag&(os.O_WRONLY|os.O_RDWR|os.O_CREATE|os.O_TRUNC) != 0

	// Silently absorb macOS Finder .DS_Store & ._* writes so Drive stays spotless
	if isMacMetadataFile(p) {
		if isWrite {
			return &discardFile{name: path.Base(p)}, nil
		}
		return nil, os.ErrNotExist
	}

	if isWrite {
		parentPath, base := path.Split(p)
		parent, err := dfs.resolvePath(ctx, parentPath)
		if err != nil {
			return nil, err
		}
		if !parent.IsFolder {
			return nil, os.ErrInvalid
		}
		existing, _ := dfs.resolvePath(ctx, p)
		if existing != nil && existing.IsFolder {
			return nil, os.ErrInvalid
		}
		tmp, err := os.CreateTemp("", "lvn-dav-*")
		if err != nil {
			return nil, err
		}
		return &uploadFile{
			ctx:        context.Background(),
			provider:   dfs.provider,
			accountID:  dfs.accountID,
			parentID:   parent.ID,
			name:       base,
			existingID: func() string {
				if existing != nil {
					return existing.ID
				}
				return ""
			}(),
			tmp: tmp,
		}, nil
	}

	rec, err := dfs.resolvePath(ctx, p)
	if err != nil {
		return nil, err
	}

	if rec.IsFolder {
		children, err := dfs.db.ListFiles(ctx, db.ListFilesParams{
			AccountID:        dfs.accountID,
			ParentID:         rec.ID,
			RootID:           dfs.rootID,
			Section:          "drive",
			Limit:            2000,
			IncludeProtected: false,
		})
		if err != nil {
			return nil, err
		}
		infos := make([]os.FileInfo, 0, len(children))
		for i := range children {
			if children[i].Protected {
				continue
			}
			infos = append(infos, driveFileInfo{rec: children[i]})
		}
		return &dirFile{info: driveFileInfo{rec: *rec}, entries: infos}, nil
	}

	return &downloadFile{
		ctx:       ctx,
		provider:  dfs.provider,
		accountID: dfs.accountID,
		rec:       *rec,
	}, nil
}

// --- FileInfo ---

type driveFileInfo struct {
	rec model.FileRecord
}

func (fi driveFileInfo) Name() string { return fi.rec.Name }
func (fi driveFileInfo) Size() int64 {
	if fi.rec.IsFolder {
		return 0
	}
	return fi.rec.Size
}
func (fi driveFileInfo) Mode() os.FileMode {
	if fi.rec.IsFolder {
		return os.ModeDir | 0o755
	}
	return 0o644
}
func (fi driveFileInfo) ModTime() time.Time {
	if fi.rec.ModifiedTime != nil {
		return *fi.rec.ModifiedTime
	}
	return time.Now()
}
func (fi driveFileInfo) IsDir() bool { return fi.rec.IsFolder }
func (fi driveFileInfo) Sys() any    { return nil }

func (fi driveFileInfo) ContentType(_ context.Context) (string, error) {
	if fi.rec.IsFolder {
		return "httpd/unix-directory", nil
	}
	if fi.rec.MimeType != "" {
		return fi.rec.MimeType, nil
	}
	return "application/octet-stream", nil
}

// --- Directory Handle ---

type dirFile struct {
	info    driveFileInfo
	entries []os.FileInfo
	offset  int
}

func (d *dirFile) Close() error                       { return nil }
func (d *dirFile) Read(_ []byte) (int, error)         { return 0, os.ErrInvalid }
func (d *dirFile) Write(_ []byte) (int, error)        { return 0, os.ErrPermission }
func (d *dirFile) Seek(_ int64, _ int) (int64, error) { return 0, nil }
func (d *dirFile) Stat() (os.FileInfo, error)         { return d.info, nil }
func (d *dirFile) Readdir(count int) ([]fs.FileInfo, error) {
	if count <= 0 {
		out := d.entries[d.offset:]
		d.offset = len(d.entries)
		return out, nil
	}
	if d.offset >= len(d.entries) {
		return nil, io.EOF
	}
	end := d.offset + count
	if end > len(d.entries) {
		end = len(d.entries)
	}
	out := d.entries[d.offset:end]
	d.offset = end
	return out, nil
}

// --- Streaming Download Handle (supports Seek for macOS Finder / Quick Look) ---

type downloadFile struct {
	ctx       context.Context
	provider  storage.Provider
	accountID int64
	rec       model.FileRecord

	offset int64
	buf    *bytes.Reader
	stream io.ReadCloser
}

func (f *downloadFile) Stat() (os.FileInfo, error) { return driveFileInfo{rec: f.rec}, nil }
func (f *downloadFile) Readdir(_ int) ([]fs.FileInfo, error) {
	return nil, os.ErrInvalid
}
func (f *downloadFile) Write(_ []byte) (int, error) { return 0, os.ErrPermission }

func (f *downloadFile) ensureOpen() error {
	if f.buf != nil || f.stream != nil {
		return nil
	}
	if f.rec.Size == 0 {
		f.buf = bytes.NewReader(nil)
		return nil
	}

	rangeHdr := ""
	if f.offset > 0 {
		rangeHdr = fmt.Sprintf("bytes=%d-", f.offset)
	}
	resp, err := f.provider.StreamFile(f.ctx, f.accountID, f.rec.ID, rangeHdr)
	if err != nil {
		return err
	}

	// Small/medium files (<= 24 MiB) buffered once so Finder's multiple Seek calls are instant
	if f.offset == 0 && f.rec.Size > 0 && f.rec.Size <= maxWebDAVReadBuf {
		defer resp.Body.Close()
		data, err := io.ReadAll(resp.Body)
		if err != nil {
			return err
		}
		f.buf = bytes.NewReader(data)
		return nil
	}
	f.stream = resp.Body
	return nil
}

func (f *downloadFile) Read(p []byte) (int, error) {
	if err := f.ensureOpen(); err != nil {
		return 0, err
	}
	if f.buf != nil {
		n, err := f.buf.Read(p)
		f.offset += int64(n)
		return n, err
	}
	n, err := f.stream.Read(p)
	f.offset += int64(n)
	return n, err
}

func (f *downloadFile) Seek(offset int64, whence int) (int64, error) {
	if f.buf != nil {
		pos, err := f.buf.Seek(offset, whence)
		if err == nil {
			f.offset = pos
		}
		return pos, err
	}
	var next int64
	switch whence {
	case io.SeekStart:
		next = offset
	case io.SeekCurrent:
		next = f.offset + offset
	case io.SeekEnd:
		next = f.rec.Size + offset
	default:
		return 0, os.ErrInvalid
	}
	if next < 0 {
		return 0, os.ErrInvalid
	}
	if next != f.offset && f.stream != nil {
		_ = f.stream.Close()
		f.stream = nil
	}
	f.offset = next
	return next, nil
}

func (f *downloadFile) Close() error {
	if f.stream != nil {
		err := f.stream.Close()
		f.stream = nil
		return err
	}
	return nil
}

// --- Upload Handle (buffers to temp file, then uploads in 4 MiB resumable chunks on Close) ---

type uploadFile struct {
	ctx        context.Context
	provider   storage.Provider
	accountID  int64
	parentID   string
	name       string
	existingID string
	tmp        *os.File
	closed     bool
}

func (u *uploadFile) Read(p []byte) (int, error)         { return u.tmp.Read(p) }
func (u *uploadFile) Write(p []byte) (int, error)        { return u.tmp.Write(p) }
func (u *uploadFile) Seek(o int64, w int) (int64, error) { return u.tmp.Seek(o, w) }
func (u *uploadFile) Readdir(_ int) ([]fs.FileInfo, error) {
	return nil, os.ErrInvalid
}
func (u *uploadFile) Stat() (os.FileInfo, error) { return u.tmp.Stat() }

func (u *uploadFile) Close() error {
	if u.closed {
		return nil
	}
	u.closed = true
	tmpPath := u.tmp.Name()
	defer os.Remove(tmpPath)

	info, err := u.tmp.Stat()
	if err != nil {
		_ = u.tmp.Close()
		return err
	}
	size := info.Size()
	if _, err := u.tmp.Seek(0, io.SeekStart); err != nil {
		_ = u.tmp.Close()
		return err
	}

	mimeType := mime.TypeByExtension(filepath.Ext(u.name))
	if mimeType == "" {
		mimeType = "application/octet-stream"
	}

	uploadCtx, cancel := context.WithTimeout(u.ctx, 15*time.Minute)
	defer cancel()

	// If overwriting an existing file with the same name, safely trash the previous copy first
	if u.existingID != "" {
		trashed := true
		_, _ = u.provider.UpdateFile(uploadCtx, u.accountID, u.existingID, storage.UpdatePatch{Trashed: &trashed})
	}

	uploadID, err := u.provider.InitUpload(uploadCtx, u.accountID, storage.UploadInitRequest{
		Name:     u.name,
		MimeType: mimeType,
		Size:     size,
		ParentID: u.parentID,
	})
	if err != nil {
		_ = u.tmp.Close()
		return err
	}

	if size == 0 {
		_, err = u.provider.UploadChunk(uploadCtx, uploadID, "", bytes.NewReader(nil), 0)
		_ = u.tmp.Close()
		return err
	}

	buf := make([]byte, webdavChunkSize)
	var offset int64
	for offset < size {
		toRead := webdavChunkSize
		if rem := size - offset; rem < int64(toRead) {
			toRead = int(rem)
		}
		n, readErr := io.ReadFull(u.tmp, buf[:toRead])
		if readErr != nil && !errors.Is(readErr, io.EOF) && !errors.Is(readErr, io.ErrUnexpectedEOF) {
			_ = u.tmp.Close()
			return readErr
		}
		if n == 0 {
			break
		}
		cr := fmt.Sprintf("bytes %d-%d/%d", offset, offset+int64(n)-1, size)
		if _, err := u.provider.UploadChunk(uploadCtx, uploadID, cr, bytes.NewReader(buf[:n]), int64(n)); err != nil {
			_ = u.tmp.Close()
			return err
		}
		offset += int64(n)
	}
	return u.tmp.Close()
}

// --- Discard Handle for macOS Finder .DS_Store / ._* clutter ---

type discardFile struct {
	name string
	size int64
}

func (d *discardFile) Close() error                       { return nil }
func (d *discardFile) Read(_ []byte) (int, error)         { return 0, io.EOF }
func (d *discardFile) Seek(_ int64, _ int) (int64, error) { return 0, nil }
func (d *discardFile) Readdir(_ int) ([]fs.FileInfo, error) {
	return nil, os.ErrInvalid
}
func (d *discardFile) Write(p []byte) (int, error) {
	d.size += int64(len(p))
	return len(p), nil
}
func (d *discardFile) Stat() (os.FileInfo, error) {
	return discardInfo{name: d.name, size: d.size}, nil
}

type discardInfo struct {
	name string
	size int64
}

func (i discardInfo) Name() string       { return i.name }
func (i discardInfo) Size() int64        { return i.size }
func (i discardInfo) Mode() os.FileMode  { return 0o644 }
func (i discardInfo) ModTime() time.Time { return time.Now() }
func (i discardInfo) IsDir() bool        { return false }
func (i discardInfo) Sys() any           { return nil }
