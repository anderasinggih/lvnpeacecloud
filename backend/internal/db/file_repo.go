package db

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"regexp"
	"strings"

	"lvnpeace/backend/internal/model"
)

type ListFilesParams struct {
	AccountID int64
	ParentID  string
	RootID    string
	Section   string // drive | recent | starred | trash
	FileType  string // "" | all | folder | image | video | pdf | doc | code | archive | other
	TagID     int64
	SortBy    string // name | modified | size
	SortDir   string // asc | desc
	Limit     int
	Offset    int
}

const fileSelectCols = `
		f.id, f.account_id, f.name, f.mime_type, f.file_type, f.is_folder, f.parent_id,
		COALESCE(p.name, '') AS parent_name,
		f.size, f.starred, f.trashed, f.shared,
		f.owned_by_me, f.can_rename, f.can_move, f.can_trash, f.can_delete,
		f.modified_time, f.created_time, f.web_view_link, f.thumbnail_link, f.md5_checksum`

var fulltextTokenRe = regexp.MustCompile(`^[a-zA-Z0-9]{3,}$`)

func ClassifyFileType(mimeType, name string) string {
	m := strings.ToLower(strings.TrimSpace(mimeType))
	ext := strings.ToLower(filepath.Ext(name))

	if m == model.FolderMimeType {
		return "folder"
	}
	if strings.HasPrefix(m, "image/") {
		return "image"
	}
	if strings.HasPrefix(m, "video/") {
		return "video"
	}
	if m == "application/pdf" || ext == ".pdf" {
		return "pdf"
	}
	if strings.Contains(m, "zip") || strings.Contains(m, "gzip") || strings.Contains(m, "tar") ||
		strings.Contains(m, "rar") || strings.Contains(m, "7z") ||
		ext == ".zip" || ext == ".gz" || ext == ".tar" || ext == ".rar" || ext == ".7z" {
		return "archive"
	}
	if strings.Contains(m, "document") || strings.Contains(m, "spreadsheet") ||
		strings.Contains(m, "presentation") || strings.Contains(m, "msword") ||
		strings.Contains(m, "ms-excel") || strings.Contains(m, "powerpoint") ||
		ext == ".doc" || ext == ".docx" || ext == ".xls" || ext == ".xlsx" ||
		ext == ".ppt" || ext == ".pptx" || ext == ".csv" {
		return "doc"
	}
	if strings.HasPrefix(m, "text/") || strings.Contains(m, "json") || m == "application/xml" || m == "text/xml" ||
		strings.Contains(m, "javascript") || strings.Contains(m, "yaml") ||
		strings.Contains(m, "httpd-php") || strings.Contains(m, "shellscript") ||
		ext == ".go" || ext == ".ts" || ext == ".tsx" || ext == ".js" || ext == ".jsx" ||
		ext == ".php" || ext == ".py" || ext == ".sql" || ext == ".md" || ext == ".sh" || ext == ".yml" ||
		ext == ".yaml" || ext == ".json" || ext == ".css" || ext == ".html" || ext == ".toml" || ext == ".xml" {
		return "code"
	}
	return "other"
}

// SearchStrategy deterministically selects FULLTEXT or LIKE based on token grammar (no hidden retry fallbacks).
func SearchStrategy(query string) (mode string, expr string) {
	fields := strings.Fields(strings.TrimSpace(query))
	if len(fields) == 0 {
		return "empty", ""
	}
	parts := make([]string, 0, len(fields))
	for _, tok := range fields {
		if !fulltextTokenRe.MatchString(tok) {
			return "like", "%" + strings.TrimSpace(query) + "%"
		}
		parts = append(parts, "+"+tok+"*")
	}
	return "fulltext", strings.Join(parts, " ")
}

func SanitizeSort(sortBy, sortDir string) (string, string) {
	col := "f.name"
	switch strings.ToLower(sortBy) {
	case "modified":
		col = "f.modified_time"
	case "size":
		col = "f.size"
	}
	dir := "ASC"
	if strings.EqualFold(sortDir, "desc") {
		dir = "DESC"
	}
	return col, dir
}

func (d *DB) ListFiles(ctx context.Context, p ListFilesParams) ([]model.FileRecord, error) {
	if p.Limit <= 0 || p.Limit > 2000 {
		p.Limit = 500
	}
	if p.Offset < 0 {
		p.Offset = 0
	}
	col, dir := SanitizeSort(p.SortBy, p.SortDir)

	var (
		where []string
		args  []any
		join  string
		order string
	)
	where = append(where, "f.account_id = ?")
	args = append(args, p.AccountID)

	if p.TagID > 0 {
		join = "INNER JOIN file_tags ft ON ft.account_id = f.account_id AND ft.file_id = f.id AND ft.tag_id = ?"
		args = append([]any{p.TagID}, args...)
		where = append(where, "f.trashed = 0")
		order = fmt.Sprintf("ORDER BY f.is_folder DESC, %s %s", col, dir)
	} else {
		switch p.Section {
		case "recent":
			where = append(where, "f.trashed = 0", "f.is_folder = 0")
			order = "ORDER BY f.modified_time DESC"
			if p.Limit > 100 {
				p.Limit = 100
			}
		case "starred":
			where = append(where, "f.trashed = 0", "f.starred = 1")
			order = fmt.Sprintf("ORDER BY f.is_folder DESC, %s %s", col, dir)
		case "trash":
			where = append(where, "f.trashed = 1")
			order = "ORDER BY f.modified_time DESC"
		default:
			where = append(where, "f.trashed = 0")
			if p.FileType != "" && p.FileType != "all" {
				where = append(where, "f.file_type = ?")
				args = append(args, p.FileType)
			} else {
				parentID := p.ParentID
				if parentID == "" || parentID == "root" {
					parentID = p.RootID
				}
				where = append(where, "f.parent_id = ?")
				args = append(args, parentID)
			}
			order = fmt.Sprintf("ORDER BY f.is_folder DESC, %s %s", col, dir)
		}
	}

	if p.FileType != "" && p.FileType != "all" && (p.Section != "" && p.Section != "drive" || p.TagID > 0) {
		where = append(where, "f.file_type = ?")
		args = append(args, p.FileType)
	}

	query := fmt.Sprintf(`
		SELECT %s
		FROM files f
		%s
		LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
		WHERE %s
		%s
		LIMIT ? OFFSET ?
	`, fileSelectCols, join, strings.Join(where, " AND "), order)
	args = append(args, p.Limit, p.Offset)

	rows, err := d.sql.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items, err := scanFiles(rows)
	if err != nil {
		return nil, err
	}
	if err := d.AttachTags(ctx, p.AccountID, items); err != nil {
		return nil, err
	}
	return items, nil
}

func (d *DB) SearchFiles(ctx context.Context, accountID int64, rawQuery, fileType string, limit int) ([]model.FileRecord, string, error) {
	mode, expr := SearchStrategy(rawQuery)
	if mode == "empty" {
		return []model.FileRecord{}, mode, nil
	}
	if limit <= 0 || limit > 200 {
		limit = 60
	}

	where := []string{"f.account_id = ?", "f.trashed = 0"}
	args := []any{accountID}

	if mode == "fulltext" {
		where = append(where, "MATCH(f.name) AGAINST(? IN BOOLEAN MODE)")
		args = append(args, expr)
	} else {
		where = append(where, "f.name LIKE ?")
		args = append(args, expr)
	}

	if fileType != "" && fileType != "all" {
		where = append(where, "f.file_type = ?")
		args = append(args, fileType)
	}
	args = append(args, limit)

	query := fmt.Sprintf(`
		SELECT %s
		FROM files f
		LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
		WHERE %s
		ORDER BY f.is_folder DESC, f.modified_time DESC
		LIMIT ?
	`, fileSelectCols, strings.Join(where, " AND "))

	rows, err := d.sql.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, mode, err
	}
	defer rows.Close()

	items, err := scanFiles(rows)
	if err != nil {
		return nil, mode, err
	}
	if err := d.AttachTags(ctx, accountID, items); err != nil {
		return nil, mode, err
	}
	return items, mode, nil
}

func (d *DB) GetFile(ctx context.Context, accountID int64, fileID string) (*model.FileRecord, error) {
	row := d.sql.QueryRowContext(ctx, fmt.Sprintf(`
		SELECT %s
		FROM files f
		LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
		WHERE f.account_id = ? AND f.id = ?
	`, fileSelectCols), accountID, fileID)

	f, err := scanFile(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	tags, err := d.GetTagsForFile(ctx, accountID, f.ID)
	if err == nil {
		f.Tags = tags
	}
	return &f, nil
}

func (d *DB) GetBreadcrumbs(ctx context.Context, accountID int64, rootID, folderID string) ([]model.Breadcrumb, error) {
	result := []model.Breadcrumb{{ID: rootID, Name: "My Drive"}}
	if folderID == "" || folderID == "root" || folderID == rootID {
		return result, nil
	}

	rows, err := d.sql.QueryContext(ctx, `
		WITH RECURSIVE trail AS (
			SELECT id, name, parent_id, 0 AS depth
			FROM files
			WHERE account_id = ? AND id = ?
			UNION ALL
			SELECT f.id, f.name, f.parent_id, t.depth + 1
			FROM files f
			INNER JOIN trail t ON f.id = t.parent_id AND f.account_id = ?
			WHERE t.depth < 32 AND t.parent_id <> '' AND t.parent_id <> ?
		)
		SELECT id, name FROM trail ORDER BY depth DESC
	`, accountID, folderID, accountID, rootID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var b model.Breadcrumb
		if err := rows.Scan(&b.ID, &b.Name); err != nil {
			return nil, err
		}
		if b.ID != rootID {
			result = append(result, b)
		}
	}
	return result, rows.Err()
}

func (d *DB) ListFolders(ctx context.Context, accountID int64) ([]model.FileRecord, error) {
	rows, err := d.sql.QueryContext(ctx, fmt.Sprintf(`
		SELECT %s
		FROM files f
		LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
		WHERE f.account_id = ? AND f.trashed = 0 AND f.is_folder = 1
		ORDER BY f.name ASC
		LIMIT 1000
	`, fileSelectCols), accountID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanFiles(rows)
}

func (d *DB) GetFolderCounts(ctx context.Context, accountID int64) (model.FolderCounts, error) {
	var c model.FolderCounts
	err := d.sql.QueryRowContext(ctx, `
		SELECT
			COALESCE(SUM(CASE WHEN trashed = 0 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN trashed = 0 AND is_folder = 0 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN trashed = 0 AND starred = 1 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN trashed = 1 THEN 1 ELSE 0 END), 0)
		FROM files WHERE account_id = ?
	`, accountID).Scan(&c.All, &c.Recent, &c.Starred, &c.Trash)
	if err != nil {
		return c, err
	}
	_ = d.sql.QueryRowContext(ctx, `SELECT COUNT(*) FROM share_links WHERE account_id = ?`, accountID).Scan(&c.Shares)
	return c, nil
}

func (d *DB) UpsertFile(ctx context.Context, f model.FileRecord) error {
	return d.UpsertFilesBatch(ctx, []model.FileRecord{f})
}

func (d *DB) UpsertFilesBatch(ctx context.Context, items []model.FileRecord) error {
	if len(items) == 0 {
		return nil
	}
	const chunkSize = 250
	tx, err := d.sql.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	for start := 0; start < len(items); start += chunkSize {
		end := start + chunkSize
		if end > len(items) {
			end = len(items)
		}
		chunk := items[start:end]

		var sb strings.Builder
		sb.WriteString(`INSERT INTO files (
			account_id, id, name, mime_type, file_type, is_folder, parent_id, size,
			starred, trashed, shared, owned_by_me, can_rename, can_move, can_trash, can_delete,
			modified_time, created_time, web_view_link, thumbnail_link, md5_checksum
		) VALUES `)

		args := make([]any, 0, len(chunk)*21)
		for i, f := range chunk {
			if i > 0 {
				sb.WriteString(",")
			}
			sb.WriteString("(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
			if f.FileType == "" {
				f.FileType = ClassifyFileType(f.MimeType, f.Name)
			}
			args = append(args,
				f.AccountID, f.ID, f.Name, f.MimeType, f.FileType, f.IsFolder, f.ParentID, f.Size,
				f.Starred, f.Trashed, f.Shared, f.OwnedByMe, f.CanRename, f.CanMove, f.CanTrash, f.CanDelete,
				f.ModifiedTime, f.CreatedTime, f.WebViewLink, f.ThumbnailLink, f.MD5Checksum,
			)
		}

		sb.WriteString(` ON DUPLICATE KEY UPDATE
			name = VALUES(name),
			mime_type = VALUES(mime_type),
			file_type = VALUES(file_type),
			is_folder = VALUES(is_folder),
			parent_id = VALUES(parent_id),
			size = VALUES(size),
			starred = VALUES(starred),
			trashed = VALUES(trashed),
			shared = VALUES(shared),
			owned_by_me = VALUES(owned_by_me),
			can_rename = VALUES(can_rename),
			can_move = VALUES(can_move),
			can_trash = VALUES(can_trash),
			can_delete = VALUES(can_delete),
			modified_time = VALUES(modified_time),
			created_time = VALUES(created_time),
			web_view_link = VALUES(web_view_link),
			thumbnail_link = VALUES(thumbnail_link),
			md5_checksum = VALUES(md5_checksum)`)

		if _, err := tx.ExecContext(ctx, sb.String(), args...); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (d *DB) DeleteFile(ctx context.Context, accountID int64, fileID string) error {
	_, err := d.sql.ExecContext(ctx, `DELETE FROM files WHERE account_id = ? AND id = ?`, accountID, fileID)
	return err
}

func (d *DB) ClearAccountFiles(ctx context.Context, accountID int64) error {
	_, err := d.sql.ExecContext(ctx, `DELETE FROM files WHERE account_id = ?`, accountID)
	return err
}

func scanFile(s scanner) (model.FileRecord, error) {
	var (
		f         model.FileRecord
		modTime   sql.NullTime
		crtTime   sql.NullTime
		isFolder  int
		starred   int
		trashed   int
		shared    int
		ownedByMe int
		canRename int
		canMove   int
		canTrash  int
		canDelete int
	)
	err := s.Scan(
		&f.ID, &f.AccountID, &f.Name, &f.MimeType, &f.FileType, &isFolder, &f.ParentID, &f.ParentName,
		&f.Size, &starred, &trashed, &shared,
		&ownedByMe, &canRename, &canMove, &canTrash, &canDelete,
		&modTime, &crtTime, &f.WebViewLink, &f.ThumbnailLink, &f.MD5Checksum,
	)
	if err != nil {
		return f, err
	}
	f.IsFolder = isFolder == 1
	f.Starred = starred == 1
	f.Trashed = trashed == 1
	f.Shared = shared == 1
	f.OwnedByMe = ownedByMe == 1
	f.CanRename = canRename == 1
	f.CanMove = canMove == 1
	f.CanTrash = canTrash == 1
	f.CanDelete = canDelete == 1
	if modTime.Valid {
		t := modTime.Time.UTC()
		f.ModifiedTime = &t
	}
	if crtTime.Valid {
		t := crtTime.Time.UTC()
		f.CreatedTime = &t
	}
	return f, nil
}

func scanFiles(rows *sql.Rows) ([]model.FileRecord, error) {
	items := make([]model.FileRecord, 0, 64)
	for rows.Next() {
		f, err := scanFile(rows)
		if err != nil {
			return nil, err
		}
		items = append(items, f)
	}
	return items, rows.Err()
}
