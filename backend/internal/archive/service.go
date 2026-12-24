package archive

import (
	"archive/tar"
	"archive/zip"
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"mime"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/model"
	"lvnpeace/backend/internal/realtime"
	"lvnpeace/backend/internal/storage"
)

const (
	uploadChunkSize = 4 * 1024 * 1024   // 4 MiB chunks for resumable upload
	maxInspectBytes = 150 * 1024 * 1024 // 150 MiB cap for archive inspection
	maxInspectItems = 500
)

type ArchiveEntry struct {
	Path           string     `json:"path"`
	IsDir          bool       `json:"isDir"`
	Size           int64      `json:"size"`
	CompressedSize int64      `json:"compressedSize,omitempty"`
	ModifiedTime   *time.Time `json:"modifiedTime,omitempty"`
}

type InspectResult struct {
	FileName   string         `json:"fileName"`
	Format     string         `json:"format"` // zip | tar.gz | tar
	TotalFiles int            `json:"totalFiles"`
	TotalDirs  int            `json:"totalDirs"`
	TotalSize  int64          `json:"totalSize"`
	Truncated  bool           `json:"truncated,omitempty"`
	Entries    []ArchiveEntry `json:"entries"`
}

type CompressRequest struct {
	FileIDs     []string `json:"fileIds"`
	ParentID    string   `json:"parentId"`
	ArchiveName string   `json:"archiveName"`
}

type ExtractRequest struct {
	FileID              string `json:"fileId"`
	DestinationParentID string `json:"destinationParentId"`
	CreateSubfolder     bool   `json:"createSubfolder"`
}

type ExtractResult struct {
	FolderID       string `json:"folderId"`
	FolderName     string `json:"folderName"`
	ExtractedFiles int    `json:"extractedFiles"`
}

type Service struct {
	db       *db.DB
	provider storage.Provider
	broker   *realtime.Broker
}

func NewService(database *db.DB, provider storage.Provider, broker *realtime.Broker) *Service {
	return &Service{db: database, provider: provider, broker: broker}
}

func IsExtractable(name string) bool {
	lower := strings.ToLower(strings.TrimSpace(name))
	return strings.HasSuffix(lower, ".zip") ||
		strings.HasSuffix(lower, ".tar.gz") ||
		strings.HasSuffix(lower, ".tgz") ||
		strings.HasSuffix(lower, ".tar")
}

// CleanArchivePath defends against Zip-Slip path traversal and skips macOS metadata clutter.
func CleanArchivePath(raw string) (string, bool) {
	p := strings.ReplaceAll(raw, "\\", "/")
	p = path.Clean("/" + p)
	p = strings.TrimPrefix(p, "/")
	if p == "" || p == "." || strings.HasPrefix(p, "..") {
		return "", false
	}
	parts := strings.Split(p, "/")
	for _, seg := range parts {
		if seg == "" || seg == "." || seg == ".." || seg == "__MACOSX" || seg == ".DS_Store" || strings.HasPrefix(seg, "._") {
			return "", false
		}
	}
	return p, true
}

func StripArchiveExt(name string) string {
	lower := strings.ToLower(name)
	switch {
	case strings.HasSuffix(lower, ".tar.gz"):
		return name[:len(name)-7]
	case strings.HasSuffix(lower, ".tgz"):
		return name[:len(name)-4]
	case strings.HasSuffix(lower, ".zip"):
		return name[:len(name)-4]
	case strings.HasSuffix(lower, ".tar"):
		return name[:len(name)-4]
	default:
		return name + "-extracted"
	}
}

func (s *Service) Compress(ctx context.Context, accountID int64, req CompressRequest) (*model.FileRecord, error) {
	if len(req.FileIDs) == 0 {
		return nil, errors.New("at least one fileId is required")
	}
	acc, err := s.db.GetAccount(ctx, accountID)
	if err != nil {
		return nil, err
	}

	// Build archive filename
	archiveName := strings.TrimSpace(req.ArchiveName)
	if archiveName == "" {
		first, err := s.db.GetFile(ctx, accountID, req.FileIDs[0])
		if err == nil && len(req.FileIDs) == 1 {
			archiveName = first.Name + ".zip"
		} else {
			archiveName = "Archive.zip"
		}
	}
	if !strings.HasSuffix(strings.ToLower(archiveName), ".zip") {
		archiveName += ".zip"
	}

	parentID := req.ParentID
	if parentID == "" || parentID == "root" {
		parentID = acc.RootFolderID
	}

	// Create temporary zip file on disk (low RAM usage for shared hosting)
	tmpFile, err := os.CreateTemp("", "lvn-zip-*.zip")
	if err != nil {
		return nil, err
	}
	tmpPath := tmpFile.Name()
	defer os.Remove(tmpPath)

	zw := zip.NewWriter(tmpFile)
	added := 0
	for _, fid := range req.FileIDs {
		rec, err := s.db.GetFile(ctx, accountID, fid)
		if err != nil {
			continue
		}
		if err := s.addRecordToZip(ctx, accountID, zw, rec, "", &added); err != nil {
			_ = zw.Close()
			_ = tmpFile.Close()
			return nil, err
		}
	}
	if err := zw.Close(); err != nil {
		_ = tmpFile.Close()
		return nil, err
	}
	if err := tmpFile.Close(); err != nil {
		return nil, err
	}
	if added == 0 {
		return nil, errors.New("no downloadable files found to compress")
	}

	uploaded, err := s.uploadLocalFile(ctx, accountID, parentID, archiveName, "application/zip", tmpPath)
	if err != nil {
		return nil, err
	}
	s.broker.Publish(realtime.Event{Type: "files_updated", AccountID: accountID, Detail: "compress"})
	return uploaded, nil
}

func (s *Service) addRecordToZip(ctx context.Context, accountID int64, zw *zip.Writer, rec *model.FileRecord, prefix string, added *int) error {
	entryPath := rec.Name
	if prefix != "" {
		entryPath = prefix + "/" + rec.Name
	}

	if rec.IsFolder {
		children, err := s.db.ListFiles(ctx, db.ListFilesParams{
			AccountID: accountID,
			ParentID:  rec.ID,
			Section:   "drive",
			Limit:     2000,
		})
		if err != nil {
			return err
		}
		if len(children) == 0 {
			_, _ = zw.Create(entryPath + "/")
			return nil
		}
		for i := range children {
			if err := s.addRecordToZip(ctx, accountID, zw, &children[i], entryPath, added); err != nil {
				return err
			}
		}
		return nil
	}

	// Skip Google native Docs/Sheets/Slides (0-byte virtual files that cannot be alt=media streamed directly)
	if strings.HasPrefix(rec.MimeType, "application/vnd.google-apps.") {
		return nil
	}

	stream, err := s.provider.StreamFile(ctx, accountID, rec.ID, "")
	if err != nil {
		return fmt.Errorf("stream %s: %w", rec.Name, err)
	}
	defer stream.Body.Close()

	w, err := zw.Create(entryPath)
	if err != nil {
		return err
	}
	if _, err := io.Copy(w, stream.Body); err != nil {
		return err
	}
	*added++
	return nil
}

func (s *Service) Extract(ctx context.Context, accountID int64, req ExtractRequest) (*ExtractResult, error) {
	rec, err := s.db.GetFile(ctx, accountID, req.FileID)
	if err != nil {
		return nil, err
	}
	if !IsExtractable(rec.Name) {
		return nil, errors.New("unsupported archive format (supported: .zip, .tar.gz, .tgz, .tar)")
	}
	acc, err := s.db.GetAccount(ctx, accountID)
	if err != nil {
		return nil, err
	}

	destParent := req.DestinationParentID
	if destParent == "" {
		destParent = rec.ParentID
	}
	if destParent == "" || destParent == "root" {
		destParent = acc.RootFolderID
	}

	// Download archive to temp file on disk
	stream, err := s.provider.StreamFile(ctx, accountID, rec.ID, "")
	if err != nil {
		return nil, fmt.Errorf("download archive: %w", err)
	}
	tmpFile, err := os.CreateTemp("", "lvn-extract-*")
	if err != nil {
		stream.Body.Close()
		return nil, err
	}
	tmpPath := tmpFile.Name()
	defer os.Remove(tmpPath)

	_, copyErr := io.Copy(tmpFile, stream.Body)
	stream.Body.Close()
	tmpFile.Close()
	if copyErr != nil {
		return nil, copyErr
	}

	// Create root destination subfolder (macOS Archive Utility behavior)
	targetFolderID := destParent
	targetFolderName := ""
	if req.CreateSubfolder {
		targetFolderName = StripArchiveExt(rec.Name)
		created, err := s.provider.CreateFolder(ctx, accountID, destParent, targetFolderName)
		if err != nil {
			return nil, fmt.Errorf("create extract folder: %w", err)
		}
		targetFolderID = created.ID
	}

	folderCache := map[string]string{"": targetFolderID}
	ensureDir := func(relDir string) (string, error) {
		if relDir == "" || relDir == "." {
			return targetFolderID, nil
		}
		if id, ok := folderCache[relDir]; ok {
			return id, nil
		}
		parts := strings.Split(relDir, "/")
		currPath := ""
		currParent := targetFolderID
		for _, part := range parts {
			if currPath == "" {
				currPath = part
			} else {
				currPath = currPath + "/" + part
			}
			if id, ok := folderCache[currPath]; ok {
				currParent = id
				continue
			}
			created, err := s.provider.CreateFolder(ctx, accountID, currParent, part)
			if err != nil {
				return "", err
			}
			folderCache[currPath] = created.ID
			currParent = created.ID
		}
		return currParent, nil
	}

	lower := strings.ToLower(rec.Name)
	var count int
	if strings.HasSuffix(lower, ".zip") {
		count, err = s.extractZip(ctx, accountID, tmpPath, ensureDir)
	} else {
		count, err = s.extractTar(ctx, accountID, tmpPath, strings.HasSuffix(lower, ".gz") || strings.HasSuffix(lower, ".tgz"), ensureDir)
	}
	if err != nil {
		return nil, err
	}

	s.broker.Publish(realtime.Event{Type: "files_updated", AccountID: accountID, Detail: "extract"})
	return &ExtractResult{
		FolderID:       targetFolderID,
		FolderName:     targetFolderName,
		ExtractedFiles: count,
	}, nil
}

func (s *Service) extractZip(ctx context.Context, accountID int64, zipPath string, ensureDir func(string) (string, error)) (int, error) {
	zr, err := zip.OpenReader(zipPath)
	if err != nil {
		return 0, fmt.Errorf("open zip: %w", err)
	}
	defer zr.Close()

	count := 0
	for _, entry := range zr.File {
		clean, ok := CleanArchivePath(entry.Name)
		if !ok {
			continue
		}
		if entry.FileInfo().IsDir() {
			if _, err := ensureDir(clean); err != nil {
				return count, err
			}
			continue
		}

		dir := path.Dir(clean)
		if dir == "." {
			dir = ""
		}
		parentID, err := ensureDir(dir)
		if err != nil {
			return count, err
		}

		rc, err := entry.Open()
		if err != nil {
			return count, err
		}
		err = s.uploadReader(ctx, accountID, parentID, path.Base(clean), rc)
		rc.Close()
		if err != nil {
			return count, err
		}
		count++
	}
	return count, nil
}

func (s *Service) extractTar(ctx context.Context, accountID int64, tarPath string, gzipped bool, ensureDir func(string) (string, error)) (int, error) {
	f, err := os.Open(tarPath)
	if err != nil {
		return 0, err
	}
	defer f.Close()

	var r io.Reader = f
	if gzipped {
		gz, err := gzip.NewReader(f)
		if err != nil {
			return 0, fmt.Errorf("open gzip: %w", err)
		}
		defer gz.Close()
		r = gz
	}

	tr := tar.NewReader(r)
	count := 0
	for {
		hdr, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return count, fmt.Errorf("read tar: %w", err)
		}
		clean, ok := CleanArchivePath(hdr.Name)
		if !ok {
			continue
		}
		if hdr.Typeflag == tar.TypeDir {
			if _, err := ensureDir(clean); err != nil {
				return count, err
			}
			continue
		}
		if hdr.Typeflag != tar.TypeReg {
			continue
		}

		dir := path.Dir(clean)
		if dir == "." {
			dir = ""
		}
		parentID, err := ensureDir(dir)
		if err != nil {
			return count, err
		}
		if err := s.uploadReader(ctx, accountID, parentID, path.Base(clean), tr); err != nil {
			return count, err
		}
		count++
	}
	return count, nil
}

func (s *Service) uploadReader(ctx context.Context, accountID int64, parentID, name string, r io.Reader) error {
	tmp, err := os.CreateTemp("", "lvn-entry-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	defer os.Remove(tmpPath)

	if _, err := io.Copy(tmp, r); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	ct := mime.TypeByExtension(filepath.Ext(name))
	if ct == "" {
		ct = "application/octet-stream"
	}
	_, err = s.uploadLocalFile(ctx, accountID, parentID, name, ct, tmpPath)
	return err
}

func (s *Service) uploadLocalFile(ctx context.Context, accountID int64, parentID, name, mimeType, localPath string) (*model.FileRecord, error) {
	info, err := os.Stat(localPath)
	if err != nil {
		return nil, err
	}
	size := info.Size()

	uploadID, err := s.provider.InitUpload(ctx, accountID, storage.UploadInitRequest{
		Name:     name,
		MimeType: mimeType,
		Size:     size,
		ParentID: parentID,
	})
	if err != nil {
		return nil, err
	}

	f, err := os.Open(localPath)
	if err != nil {
		s.provider.CancelUpload(uploadID)
		return nil, err
	}
	defer f.Close()

	if size == 0 {
		res, err := s.provider.UploadChunk(ctx, uploadID, "", io.LimitReader(f, 0), 0)
		if err != nil {
			return nil, err
		}
		return res.File, nil
	}

	var offset int64
	for offset < size {
		chunkLen := int64(uploadChunkSize)
		if offset+chunkLen > size {
			chunkLen = size - offset
		}
		contentRange := fmt.Sprintf("bytes %d-%d/%d", offset, offset+chunkLen-1, size)
		res, err := s.provider.UploadChunk(ctx, uploadID, contentRange, io.LimitReader(f, chunkLen), chunkLen)
		if err != nil {
			s.provider.CancelUpload(uploadID)
			return nil, err
		}
		offset += chunkLen
		if res.Completed && res.File != nil {
			return res.File, nil
		}
	}
	return nil, errors.New("upload ended without completion record")
}

// Inspect reads the contents table of a .zip, .tar.gz, .tgz, or .tar archive without extracting it.
func (s *Service) Inspect(ctx context.Context, accountID int64, fileID string) (*InspectResult, error) {
	meta, err := s.db.GetFile(ctx, accountID, fileID)
	if err != nil {
		return nil, err
	}
	if !IsExtractable(meta.Name) {
		return nil, fmt.Errorf("unsupported archive format: %s", meta.Name)
	}
	if meta.Size > maxInspectBytes {
		return nil, fmt.Errorf("archive exceeds %d MB inspection limit", maxInspectBytes>>20)
	}

	tmp, err := os.CreateTemp("", "lvn-inspect-*")
	if err != nil {
		return nil, err
	}
	tmpPath := tmp.Name()
	defer os.Remove(tmpPath)

	stream, err := s.provider.StreamFile(ctx, accountID, fileID, "")
	if err != nil {
		_ = tmp.Close()
		return nil, err
	}
	if _, err := io.Copy(tmp, io.LimitReader(stream.Body, maxInspectBytes+1)); err != nil {
		_ = stream.Body.Close()
		_ = tmp.Close()
		return nil, err
	}
	_ = stream.Body.Close()
	if err := tmp.Close(); err != nil {
		return nil, err
	}

	lower := strings.ToLower(meta.Name)
	switch {
	case strings.HasSuffix(lower, ".zip"):
		return inspectZipFile(meta.Name, tmpPath)
	case strings.HasSuffix(lower, ".tar.gz"), strings.HasSuffix(lower, ".tgz"):
		return inspectTarFile(meta.Name, tmpPath, true)
	case strings.HasSuffix(lower, ".tar"):
		return inspectTarFile(meta.Name, tmpPath, false)
	default:
		return nil, fmt.Errorf("unsupported archive format: %s", meta.Name)
	}
}

func inspectZipFile(fileName, zipPath string) (*InspectResult, error) {
	zr, err := zip.OpenReader(zipPath)
	if err != nil {
		return nil, err
	}
	defer zr.Close()

	res := &InspectResult{
		FileName: fileName,
		Format:   "zip",
		Entries:  make([]ArchiveEntry, 0, min(len(zr.File), maxInspectItems)),
	}
	for _, f := range zr.File {
		clean, ok := CleanArchivePath(f.Name)
		if !ok {
			continue
		}
		isDir := f.FileInfo().IsDir() || strings.HasSuffix(f.Name, "/")
		if isDir {
			res.TotalDirs++
		} else {
			res.TotalFiles++
			res.TotalSize += int64(f.UncompressedSize64)
		}
		if len(res.Entries) >= maxInspectItems {
			res.Truncated = true
			continue
		}
		mod := f.Modified.UTC()
		var modPtr *time.Time
		if !mod.IsZero() {
			modPtr = &mod
		}
		res.Entries = append(res.Entries, ArchiveEntry{
			Path:           clean,
			IsDir:          isDir,
			Size:           int64(f.UncompressedSize64),
			CompressedSize: int64(f.CompressedSize64),
			ModifiedTime:   modPtr,
		})
	}
	sortArchiveEntries(res.Entries)
	return res, nil
}

func inspectTarFile(fileName, tarPath string, gzipped bool) (*InspectResult, error) {
	f, err := os.Open(tarPath)
	if err != nil {
		return nil, err
	}
	defer f.Close()

	var reader io.Reader = f
	format := "tar"
	if gzipped {
		gz, err := gzip.NewReader(f)
		if err != nil {
			return nil, err
		}
		defer gz.Close()
		reader = gz
		format = "tar.gz"
	}

	tr := tar.NewReader(reader)
	res := &InspectResult{
		FileName: fileName,
		Format:   format,
		Entries:  make([]ArchiveEntry, 0, 64),
	}
	for {
		hdr, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, err
		}
		if hdr.Typeflag != tar.TypeReg && hdr.Typeflag != tar.TypeDir {
			continue
		}
		clean, ok := CleanArchivePath(hdr.Name)
		if !ok {
			continue
		}
		isDir := hdr.Typeflag == tar.TypeDir
		if isDir {
			res.TotalDirs++
		} else {
			res.TotalFiles++
			res.TotalSize += hdr.Size
		}
		if len(res.Entries) >= maxInspectItems {
			res.Truncated = true
			continue
		}
		mod := hdr.ModTime.UTC()
		var modPtr *time.Time
		if !mod.IsZero() {
			modPtr = &mod
		}
		res.Entries = append(res.Entries, ArchiveEntry{
			Path:         clean,
			IsDir:        isDir,
			Size:         hdr.Size,
			ModifiedTime: modPtr,
		})
	}
	sortArchiveEntries(res.Entries)
	return res, nil
}

func sortArchiveEntries(entries []ArchiveEntry) {
	sort.Slice(entries, func(i, j int) bool {
		if entries[i].IsDir != entries[j].IsDir {
			return entries[i].IsDir
		}
		return strings.ToLower(entries[i].Path) < strings.ToLower(entries[j].Path)
	})
}
