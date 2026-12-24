package storage

import (
	"context"
	"io"

	"lvnpeace/backend/internal/model"
)

type UpdatePatch struct {
	Name     *string `json:"name,omitempty"`
	ParentID *string `json:"parentId,omitempty"`
	Starred  *bool   `json:"starred,omitempty"`
	Trashed  *bool   `json:"trashed,omitempty"`
}

type StreamResponse struct {
	Body          io.ReadCloser
	StatusCode    int
	ContentType   string
	ContentLength string
	ContentRange  string
	AcceptRanges  string
}

type UploadInitRequest struct {
	Name     string `json:"name"`
	MimeType string `json:"mimeType"`
	Size     int64  `json:"size"`
	ParentID string `json:"parentId"`
	Origin   string `json:"-"`
}

type ChunkResult struct {
	Completed     bool              `json:"completed"`
	UploadedBytes int64             `json:"uploadedBytes,omitempty"`
	File          *model.FileRecord `json:"file,omitempty"`
}

type UploadStatus struct {
	UploadID      string            `json:"uploadId"`
	UploadURL     string            `json:"uploadUrl,omitempty"`
	UploadedBytes int64             `json:"uploadedBytes"`
	TotalSize     int64             `json:"totalSize"`
	Completed     bool              `json:"completed"`
	Expired       bool              `json:"expired"`
	File          *model.FileRecord `json:"file,omitempty"`
}

// Provider defines the modular storage contract so additional backends (R2, S3, VPS, SFTP)
// can be added cleanly without modifying HTTP handlers or the frontend.
type Provider interface {
	Name() string
	FullSync(ctx context.Context, accountID int64) error
	DeltaSync(ctx context.Context, accountID int64) error
	EnsureWebhook(ctx context.Context, accountID int64) error
	StopWebhook(ctx context.Context, accountID int64) error

	CreateFolder(ctx context.Context, accountID int64, parentID, name string) (model.FileRecord, error)
	UpdateFile(ctx context.Context, accountID int64, fileID string, patch UpdatePatch) (model.FileRecord, error)
	CopyFile(ctx context.Context, accountID int64, fileID, destParentID string) (model.FileRecord, error)
	DeleteFile(ctx context.Context, accountID int64, fileID string) error
	EmptyTrash(ctx context.Context, accountID int64) error

	StreamFile(ctx context.Context, accountID int64, fileID, rangeHeader string) (*StreamResponse, error)
	FetchThumbnail(ctx context.Context, accountID int64, fileID string) (filePath string, contentType string, err error)

	InitUpload(ctx context.Context, accountID int64, req UploadInitRequest) (uploadID string, err error)
	QueryUploadStatus(ctx context.Context, uploadID string) (*UploadStatus, error)
	UploadChunk(ctx context.Context, uploadID, contentRange string, body io.Reader, contentLength int64) (*ChunkResult, error)
	FinalizeUpload(ctx context.Context, uploadID, driveFileID string, fileMetaJSON []byte) (*model.FileRecord, error)
	CancelUpload(uploadID string)
}
