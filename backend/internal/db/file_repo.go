package db

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"lvnpeace/backend/internal/model"
)

type ListFilesParams struct {
	AccountID        int64
	ParentID         string
	RootID           string
	ScopeRootID      string
	Section          string
	FileType         string
	TagID            int64
	SortBy           string
	SortDir          string
	Limit            int
	Offset           int
	IncludeProtected bool
}

const fileSelectCols = `
		f.id, f.account_id, f.name, f.mime_type, f.file_type, f.is_folder, f.parent_id,
		COALESCE(p.name, '') AS parent_name,
		f.size, f.starred, f.trashed, f.shared,
		f.owned_by_me, f.can_rename, f.can_move, f.can_trash, f.can_delete,
		IF(pf.folder_id IS NOT NULL, 1, 0) AS is_protected,
		f.modified_time, f.created_time, f.latitude, f.longitude, f.place_name,
		f.web_view_link, f.thumbnail_link, f.md5_checksum`

const protectedSubtreeCTE = `
	WITH RECURSIVE hidden_protected AS (
		SELECT folder_id AS id, 0 AS depth
		FROM protected_folders
		WHERE account_id = ?
		UNION ALL
		SELECT f.id, h.depth + 1
		FROM files f
		INNER JOIN hidden_protected h ON f.parent_id = h.id
		WHERE f.account_id = ? AND h.depth < 32
	)`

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
	if strings.HasPrefix(m, "video/") ||
		ext == ".mp4" || ext == ".mov" || ext == ".mkv" || ext == ".webm" ||
		ext == ".m4v" || ext == ".avi" || ext == ".3gp" {
		return "video"
	}
	if strings.HasPrefix(m, "audio/") ||
		ext == ".mp3" || ext == ".wav" || ext == ".m4a" || ext == ".ogg" ||
		ext == ".flac" || ext == ".aac" || ext == ".opus" {
		return "audio"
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
	case "created":
		col = "f.created_time"
	case "size":
		col = "f.size"
	case "kind":
		col = "f.file_type"
	case "starred":
		col = "f.starred"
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
		where     []string
		args      []any
		join      string
		order     string
		ctePrefix string
	)

	isCrossFolderView := p.TagID > 0 || (p.Section != "" && p.Section != "drive") || (p.FileType != "" && p.FileType != "all")
	excludeProtected := !p.IncludeProtected && isCrossFolderView && p.Section != "trash"
	hasScope := p.ScopeRootID != "" && isCrossFolderView
	if excludeProtected || hasScope {
		var cteParts []string
		if excludeProtected {
			cteParts = append(cteParts, `hidden_protected AS (
				SELECT folder_id AS id, 0 AS depth
				FROM protected_folders
				WHERE account_id = ?
				UNION ALL
				SELECT f.id, h.depth + 1
				FROM files f
				INNER JOIN hidden_protected h ON f.parent_id = h.id
				WHERE f.account_id = ? AND h.depth < 32
			)`)
			args = append(args, p.AccountID, p.AccountID)
		}
		if hasScope {
			cteParts = append(cteParts, `scoped_tree AS (
				SELECT id, 0 AS depth
				FROM files
				WHERE account_id = ? AND id = ?
				UNION ALL
				SELECT f.id, s.depth + 1
				FROM files f
				INNER JOIN scoped_tree s ON f.parent_id = s.id
				WHERE f.account_id = ? AND s.depth < 32
			)`)
			args = append(args, p.AccountID, p.ScopeRootID, p.AccountID)
		}
		ctePrefix = "WITH RECURSIVE " + strings.Join(cteParts, ", ")
	}

	secondaryOrder := ""
	if col != "f.name" {
		secondaryOrder = ", f.name ASC"
	}

	where = append(where, "f.account_id = ?", "f.owned_by_me = 1")
	if p.TagID > 0 {
		join = "INNER JOIN file_tags ft ON ft.account_id = f.account_id AND ft.file_id = f.id AND ft.tag_id = ?"
		args = append(args, p.TagID, p.AccountID)
		where = append(where, "f.trashed = 0")
		order = fmt.Sprintf("ORDER BY f.is_folder DESC, %s %s%s", col, dir, secondaryOrder)
	} else {
		args = append(args, p.AccountID)
		switch p.Section {
		case "photos":
			where = append(where, "f.trashed = 0", "f.is_folder = 0", "f.file_type IN ('image', 'video')")
			order = "ORDER BY COALESCE(f.created_time, f.modified_time) DESC"
			if p.Limit < 2000 {
				p.Limit = 2000
			}
		case "recent":
			where = append(where, "f.trashed = 0", "f.is_folder = 0")
			order = "ORDER BY f.modified_time DESC"
			if p.Limit > 100 {
				p.Limit = 100
			}
		case "starred":
			where = append(where, "f.trashed = 0", "f.starred = 1")
			order = fmt.Sprintf("ORDER BY f.is_folder DESC, %s %s%s", col, dir, secondaryOrder)
		case "trash":
			where = append(where, "f.trashed = 1")
			order = fmt.Sprintf("ORDER BY f.is_folder DESC, %s %s%s", col, dir, secondaryOrder)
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
			order = fmt.Sprintf("ORDER BY f.is_folder DESC, %s %s%s", col, dir, secondaryOrder)
		}
	}

	if p.FileType != "" && p.FileType != "all" && (p.Section != "" && p.Section != "drive" || p.TagID > 0) {
		where = append(where, "f.file_type = ?")
		args = append(args, p.FileType)
	}
	if excludeProtected {
		where = append(where, "f.id NOT IN (SELECT id FROM hidden_protected)")
	}
	if hasScope {
		where = append(where, "f.id IN (SELECT id FROM scoped_tree)", "f.id <> ?")
		args = append(args, p.ScopeRootID)
	}

	query := fmt.Sprintf(`
		%s
		SELECT %s
		FROM files f
		%s
		LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
		LEFT JOIN protected_folders pf ON pf.account_id = f.account_id AND pf.folder_id = f.id
		WHERE %s
		%s
		LIMIT ? OFFSET ?
	`, ctePrefix, fileSelectCols, join, strings.Join(where, " AND "), order)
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
	if err := d.AttachFolderSizes(ctx, p.AccountID, items, p.Section == "trash"); err != nil {
		return nil, err
	}

	if strings.EqualFold(p.SortBy, "size") {
		desc := strings.EqualFold(p.SortDir, "desc")
		sort.SliceStable(items, func(i, j int) bool {
			if items[i].IsFolder != items[j].IsFolder {
				return items[i].IsFolder
			}
			if !items[i].IsFolder {
				return false
			}
			if desc {
				return items[i].Size > items[j].Size
			}
			return items[i].Size < items[j].Size
		})
	}
	return items, nil
}

func (d *DB) SearchFiles(ctx context.Context, accountID int64, rawQuery, fileType string, limit int, includeProtected bool) ([]model.FileRecord, string, error) {
	mode, expr := SearchStrategy(rawQuery)
	if mode == "empty" {
		return []model.FileRecord{}, mode, nil
	}
	if limit <= 0 || limit > 200 {
		limit = 60
	}

	var (
		ctePrefix string
		args      []any
	)
	if !includeProtected {
		ctePrefix = protectedSubtreeCTE
		args = append(args, accountID, accountID)
	}

	where := []string{"f.account_id = ?", "f.owned_by_me = 1", "f.trashed = 0"}
	args = append(args, accountID)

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
	if !includeProtected {
		where = append(where, "f.id NOT IN (SELECT id FROM hidden_protected)")
	}
	args = append(args, limit)

	query := fmt.Sprintf(`
		%s
		SELECT %s
		FROM files f
		LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
		LEFT JOIN protected_folders pf ON pf.account_id = f.account_id AND pf.folder_id = f.id
		WHERE %s
		ORDER BY f.is_folder DESC, f.modified_time DESC
		LIMIT ?
	`, ctePrefix, fileSelectCols, strings.Join(where, " AND "))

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
	if err := d.AttachFolderSizes(ctx, accountID, items, false); err != nil {
		return nil, mode, err
	}
	return items, mode, nil
}

func (d *DB) GetFileMeta(ctx context.Context, accountID int64, fileID string) (*model.FileRecord, error) {
	row := d.sql.QueryRowContext(ctx, fmt.Sprintf(`
		SELECT %s
		FROM files f
		LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
		LEFT JOIN protected_folders pf ON pf.account_id = f.account_id AND pf.folder_id = f.id
		WHERE f.account_id = ? AND f.id = ?
	`, fileSelectCols), accountID, fileID)

	f, err := scanFile(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &f, nil
}

func (d *DB) GetFile(ctx context.Context, accountID int64, fileID string) (*model.FileRecord, error) {
	row := d.sql.QueryRowContext(ctx, fmt.Sprintf(`
		SELECT %s
		FROM files f
		LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
		LEFT JOIN protected_folders pf ON pf.account_id = f.account_id AND pf.folder_id = f.id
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
	if f.IsFolder {
		slice := []model.FileRecord{f}
		if err := d.AttachFolderSizes(ctx, accountID, slice, f.Trashed); err == nil {
			f.Size = slice[0].Size
			f.ItemCount = slice[0].ItemCount
		}
	}
	return &f, nil
}

func (d *DB) FindChildFolder(ctx context.Context, accountID int64, parentID, name string) (*model.FileRecord, error) {
	row := d.sql.QueryRowContext(ctx, fmt.Sprintf(`
		SELECT %s
		FROM files f
		LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
		LEFT JOIN protected_folders pf ON pf.account_id = f.account_id AND pf.folder_id = f.id
		WHERE f.account_id = ? AND f.parent_id = ? AND f.is_folder = 1 AND f.trashed = 0 AND f.owned_by_me = 1 AND f.name = ?
		ORDER BY f.modified_time DESC
		LIMIT 1
	`, fileSelectCols), accountID, parentID, strings.TrimSpace(name))

	f, err := scanFile(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &f, nil
}

func (d *DB) ListDirectChildrenFast(ctx context.Context, accountID int64, parentID string) ([]model.FileRecord, error) {
	rows, err := d.sql.QueryContext(ctx, fmt.Sprintf(`
		SELECT %s
		FROM files f
		LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
		LEFT JOIN protected_folders pf ON pf.account_id = f.account_id AND pf.folder_id = f.id
		WHERE f.account_id = ? AND f.parent_id = ? AND f.trashed = 0 AND f.owned_by_me = 1
		LIMIT 5000
	`, fileSelectCols), accountID, parentID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanFiles(rows)
}

func (d *DB) AttachFolderSizes(ctx context.Context, accountID int64, items []model.FileRecord, includeTrashed bool) error {
	folderIDs := make([]string, 0)
	for i := range items {
		if items[i].IsFolder {
			folderIDs = append(folderIDs, items[i].ID)
		}
	}
	if len(folderIDs) == 0 {
		return nil
	}

	placeholders := make([]string, len(folderIDs))
	args := make([]any, 0, len(folderIDs)+2)
	args = append(args, accountID)
	for i, id := range folderIDs {
		placeholders[i] = "?"
		args = append(args, id)
	}
	args = append(args, accountID)

	trashFilter := "AND f.trashed = 0"
	if includeTrashed {
		trashFilter = ""
	}

	query := fmt.Sprintf(`
		WITH RECURSIVE tree AS (
			SELECT id AS root_id, id, is_folder, size, 0 AS depth
			FROM files
			WHERE account_id = ? AND id IN (%s)
			UNION ALL
			SELECT t.root_id, f.id, f.is_folder, f.size, t.depth + 1
			FROM files f
			INNER JOIN tree t ON f.parent_id = t.id
			WHERE f.account_id = ? AND f.owned_by_me = 1 %s AND t.depth < 32
		)
		SELECT root_id,
		       COALESCE(SUM(CASE WHEN is_folder = 0 THEN size ELSE 0 END), 0) AS total_size,
		       SUM(CASE WHEN id <> root_id THEN 1 ELSE 0 END) AS item_count
		FROM tree
		GROUP BY root_id
	`, strings.Join(placeholders, ","), trashFilter)

	rows, err := d.sql.QueryContext(ctx, query, args...)
	if err != nil {
		return err
	}
	defer rows.Close()

	type stat struct {
		size  int64
		count int
	}
	stats := make(map[string]stat, len(folderIDs))
	for rows.Next() {
		var (
			rootID string
			s      stat
		)
		if err := rows.Scan(&rootID, &s.size, &s.count); err != nil {
			return err
		}
		stats[rootID] = s
	}
	if err := rows.Err(); err != nil {
		return err
	}

	for i := range items {
		if items[i].IsFolder {
			if s, ok := stats[items[i].ID]; ok {
				items[i].Size = s.size
				items[i].ItemCount = s.count
			}
		}
	}
	return nil
}

func (d *DB) GetBreadcrumbs(ctx context.Context, accountID int64, rootID, itemID string) ([]model.Breadcrumb, error) {
	result := []model.Breadcrumb{{ID: rootID, Name: "My Drive", IsFolder: true, FileType: "folder"}}
	if itemID == "" || itemID == "root" || itemID == rootID {
		return result, nil
	}

	rows, err := d.sql.QueryContext(ctx, `
		WITH RECURSIVE trail AS (
			SELECT id, name, parent_id, is_folder, file_type, 0 AS depth
			FROM files
			WHERE account_id = ? AND id = ?
			UNION ALL
			SELECT f.id, f.name, f.parent_id, f.is_folder, f.file_type, t.depth + 1
			FROM files f
			INNER JOIN trail t ON f.id = t.parent_id AND f.account_id = ?
			WHERE t.depth < 32 AND t.parent_id <> '' AND t.parent_id <> ?
		)
		SELECT id, name, is_folder, file_type FROM trail ORDER BY depth DESC
	`, accountID, itemID, accountID, rootID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var (
			b        model.Breadcrumb
			isFolder int
		)
		if err := rows.Scan(&b.ID, &b.Name, &isFolder, &b.FileType); err != nil {
			return nil, err
		}
		b.IsFolder = isFolder == 1
		if b.ID != rootID {
			result = append(result, b)
		}
	}
	return result, rows.Err()
}

func (d *DB) ListFolders(ctx context.Context, accountID int64, includeProtected bool) ([]model.FileRecord, error) {
	var (
		ctePrefix string
		extra     string
		args      []any
	)
	if !includeProtected {
		ctePrefix = protectedSubtreeCTE
		extra = " AND f.id NOT IN (SELECT id FROM hidden_protected)"
		args = append(args, accountID, accountID)
	}
	args = append(args, accountID)

	rows, err := d.sql.QueryContext(ctx, fmt.Sprintf(`
		%s
		SELECT %s
		FROM files f
		LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
		LEFT JOIN protected_folders pf ON pf.account_id = f.account_id AND pf.folder_id = f.id
		WHERE f.account_id = ? AND f.owned_by_me = 1 AND f.trashed = 0 AND f.is_folder = 1%s
		ORDER BY f.name ASC
		LIMIT 1000
	`, ctePrefix, fileSelectCols, extra), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanFiles(rows)
}

func (d *DB) SetFolderProtected(ctx context.Context, accountID int64, folderID string, protected bool) error {
	if protected {
		_, err := d.sql.ExecContext(ctx, `
			INSERT IGNORE INTO protected_folders (account_id, folder_id) VALUES (?, ?)
		`, accountID, folderID)
		return err
	}
	_, err := d.sql.ExecContext(ctx, `
		DELETE FROM protected_folders WHERE account_id = ? AND folder_id = ?
	`, accountID, folderID)
	return err
}

func (d *DB) IsPathProtected(ctx context.Context, accountID int64, itemID string) (bool, error) {
	if itemID == "" || itemID == "root" {
		return false, nil
	}
	var hit int
	err := d.sql.QueryRowContext(ctx, `
		WITH RECURSIVE trail AS (
			SELECT id, parent_id, 0 AS depth
			FROM files
			WHERE account_id = ? AND id = ?
			UNION ALL
			SELECT f.id, f.parent_id, t.depth + 1
			FROM files f
			INNER JOIN trail t ON f.id = t.parent_id AND f.account_id = ?
			WHERE t.depth < 32 AND t.parent_id <> ''
		)
		SELECT EXISTS(
			SELECT 1 FROM trail t
			INNER JOIN protected_folders pf
			  ON pf.account_id = ? AND pf.folder_id = t.id
		)
	`, accountID, itemID, accountID, accountID).Scan(&hit)
	if err != nil {
		return false, err
	}
	return hit == 1, nil
}

func (d *DB) IsDescendantOf(ctx context.Context, accountID int64, itemID, ancestorID string) (bool, error) {
	if itemID == "" || ancestorID == "" {
		return false, nil
	}
	if itemID == ancestorID {
		return true, nil
	}
	var hit int
	err := d.sql.QueryRowContext(ctx, `
		WITH RECURSIVE trail AS (
			SELECT id, parent_id, 0 AS depth
			FROM files
			WHERE account_id = ? AND id = ? AND owned_by_me = 1 AND trashed = 0
			UNION ALL
			SELECT f.id, f.parent_id, t.depth + 1
			FROM files f
			INNER JOIN trail t ON f.id = t.parent_id AND f.account_id = ?
			WHERE t.depth < 32 AND t.parent_id <> '' AND f.owned_by_me = 1 AND f.trashed = 0
		)
		SELECT EXISTS(SELECT 1 FROM trail WHERE id = ?)
	`, accountID, itemID, accountID, ancestorID).Scan(&hit)
	if err != nil {
		return false, err
	}
	return hit == 1, nil
}

func (d *DB) ListPublicFolderChildren(ctx context.Context, accountID int64, folderID string) ([]model.FileRecord, error) {
	rows, err := d.sql.QueryContext(ctx, fmt.Sprintf(`
		SELECT %s
		FROM files f
		LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
		LEFT JOIN protected_folders pf ON pf.account_id = f.account_id AND pf.folder_id = f.id
		WHERE f.account_id = ? AND f.owned_by_me = 1 AND f.trashed = 0 AND f.parent_id = ? AND pf.folder_id IS NULL
		ORDER BY f.is_folder DESC, f.name ASC
		LIMIT 1000
	`, fileSelectCols), accountID, folderID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanFiles(rows)
}

func (d *DB) GetScopedBreadcrumbs(ctx context.Context, accountID int64, rootFolderID, rootName, targetID string) ([]model.Breadcrumb, error) {
	result := []model.Breadcrumb{{ID: rootFolderID, Name: rootName, IsFolder: true, FileType: "folder"}}
	if targetID == "" || targetID == rootFolderID {
		return result, nil
	}
	rows, err := d.sql.QueryContext(ctx, `
		WITH RECURSIVE trail AS (
			SELECT id, name, parent_id, is_folder, file_type, 0 AS depth
			FROM files
			WHERE account_id = ? AND id = ? AND owned_by_me = 1 AND trashed = 0
			UNION ALL
			SELECT f.id, f.name, f.parent_id, f.is_folder, f.file_type, t.depth + 1
			FROM files f
			INNER JOIN trail t ON f.id = t.parent_id AND f.account_id = ?
			WHERE t.depth < 32 AND t.parent_id <> '' AND t.id <> ?
		)
		SELECT id, name, is_folder, file_type FROM trail WHERE id <> ? ORDER BY depth DESC
	`, accountID, targetID, accountID, rootFolderID, rootFolderID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var (
			b        model.Breadcrumb
			isFolder int
		)
		if err := rows.Scan(&b.ID, &b.Name, &isFolder, &b.FileType); err != nil {
			return nil, err
		}
		b.IsFolder = isFolder == 1
		result = append(result, b)
	}
	return result, rows.Err()
}

func (d *DB) ListSubtreeIDs(ctx context.Context, accountID int64, rootFolderID string) (map[string]struct{}, error) {
	out := make(map[string]struct{})
	if rootFolderID == "" {
		return out, nil
	}
	rows, err := d.sql.QueryContext(ctx, `
		WITH RECURSIVE sub AS (
			SELECT id, 0 AS depth FROM files WHERE account_id = ? AND id = ?
			UNION ALL
			SELECT f.id, s.depth + 1 FROM files f
			INNER JOIN sub s ON f.parent_id = s.id
			WHERE f.account_id = ? AND s.depth < 32
		)
		SELECT DISTINCT id FROM sub
	`, accountID, rootFolderID, accountID)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err == nil {
			out[id] = struct{}{}
		}
	}
	return out, rows.Err()
}

func (d *DB) GetScopedFolderCounts(ctx context.Context, accountID int64, scopeRootID string) (model.FolderCounts, error) {
	var c model.FolderCounts
	err := d.sql.QueryRowContext(ctx, `
		WITH RECURSIVE sub AS (
			SELECT id, 0 AS depth FROM files WHERE account_id = ? AND id = ?
			UNION ALL
			SELECT f.id, s.depth + 1 FROM files f
			INNER JOIN sub s ON f.parent_id = s.id
			WHERE f.account_id = ? AND s.depth < 32
		)
		SELECT
			COALESCE(SUM(CASE WHEN f.trashed = 0 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN f.trashed = 0 AND f.is_folder = 0 AND f.file_type IN ('image', 'video') THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN f.trashed = 0 AND f.is_folder = 0 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN f.trashed = 0 AND f.starred = 1 THEN 1 ELSE 0 END), 0)
		FROM files f
		INNER JOIN sub s ON s.id = f.id
		WHERE f.account_id = ? AND f.owned_by_me = 1 AND f.id <> ?
	`, accountID, scopeRootID, accountID, accountID, scopeRootID).Scan(&c.All, &c.Photos, &c.Recent, &c.Starred)
	return c, err
}

func (d *DB) GetFolderCounts(ctx context.Context, accountID int64) (model.FolderCounts, error) {
	var c model.FolderCounts
	err := d.sql.QueryRowContext(ctx, `
		SELECT
			COALESCE(SUM(CASE WHEN trashed = 0 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN trashed = 0 AND is_folder = 0 AND file_type IN ('image', 'video') THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN trashed = 0 AND is_folder = 0 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN trashed = 0 AND starred = 1 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN trashed = 1 THEN 1 ELSE 0 END), 0)
		FROM files WHERE account_id = ? AND owned_by_me = 1
	`, accountID).Scan(&c.All, &c.Photos, &c.Recent, &c.Starred, &c.Trash)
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
			modified_time, created_time, media_date_checked, latitude, longitude, place_name, media_geo_checked,
			web_view_link, thumbnail_link, md5_checksum
		) VALUES `)

		args := make([]any, 0, len(chunk)*26)
		for i, f := range chunk {
			if i > 0 {
				sb.WriteString(",")
			}
			sb.WriteString("(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
			if f.FileType == "" {
				f.FileType = ClassifyFileType(f.MimeType, f.Name)
			}
			args = append(args,
				f.AccountID, f.ID, f.Name, f.MimeType, f.FileType, f.IsFolder, f.ParentID, f.Size,
				f.Starred, f.Trashed, f.Shared, f.OwnedByMe, f.CanRename, f.CanMove, f.CanTrash, f.CanDelete,
				f.ModifiedTime, f.CreatedTime, f.MediaDateChecked, f.Latitude, f.Longitude, f.PlaceName, f.MediaGeoChecked,
				f.WebViewLink, f.ThumbnailLink, f.MD5Checksum,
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
			created_time = IF(
				media_date_checked = 1 AND created_time IS NOT NULL AND (VALUES(created_time) IS NULL OR created_time < VALUES(created_time)),
				created_time,
				VALUES(created_time)
			),
			media_date_checked = GREATEST(media_date_checked, VALUES(media_date_checked)),
			latitude = COALESCE(VALUES(latitude), latitude),
			longitude = COALESCE(VALUES(longitude), longitude),
			place_name = IF(VALUES(place_name) <> '', VALUES(place_name), place_name),
			media_geo_checked = GREATEST(media_geo_checked, VALUES(media_geo_checked)),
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

	rows, err := d.sql.QueryContext(ctx, `
		WITH RECURSIVE sub AS (
			SELECT id, 0 AS depth FROM files WHERE account_id = ? AND id = ?
			UNION ALL
			SELECT f.id, s.depth + 1 FROM files f INNER JOIN sub s ON f.parent_id = s.id
			WHERE f.account_id = ? AND s.depth < 32
		)
		SELECT DISTINCT id FROM sub
	`, accountID, fileID, accountID)
	if err != nil {
		_, err = d.sql.ExecContext(ctx, `DELETE FROM files WHERE account_id = ? AND id = ?`, accountID, fileID)
		return err
	}
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err == nil {
			ids = append(ids, id)
		}
	}
	rows.Close()
	if len(ids) == 0 {
		ids = []string{fileID}
	}
	placeholders := strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")
	args := make([]any, 0, len(ids)+1)
	args = append(args, accountID)
	for _, id := range ids {
		args = append(args, id)
	}
	_, err = d.sql.ExecContext(ctx, fmt.Sprintf(`DELETE FROM files WHERE account_id = ? AND id IN (%s)`, placeholders), args...)
	return err
}

func (d *DB) DeleteTrashedFiles(ctx context.Context, accountID int64) error {
	_, err := d.sql.ExecContext(ctx, `DELETE FROM files WHERE account_id = ? AND trashed = 1`, accountID)
	return err
}

type MediaProbeTarget struct {
	ID       string
	Name     string
	MimeType string
	Size     int64
}

func (d *DB) ListUncheckedMediaFiles(ctx context.Context, accountID int64, limit int) ([]MediaProbeTarget, error) {
	if limit <= 0 || limit > 2000 {
		limit = 500
	}
	rows, err := d.sql.QueryContext(ctx, `
		SELECT id, name, mime_type, size
		FROM files
		WHERE account_id = ? AND owned_by_me = 1 AND trashed = 0 AND is_folder = 0
		  AND file_type IN ('image', 'video') AND media_date_checked = 0 AND size > 0
		ORDER BY created_time DESC
		LIMIT ?
	`, accountID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]MediaProbeTarget, 0)
	for rows.Next() {
		var t MediaProbeTarget
		if err := rows.Scan(&t.ID, &t.Name, &t.MimeType, &t.Size); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

func (d *DB) UpdateMediaCaptureDate(ctx context.Context, accountID int64, fileID string, capturedAt *time.Time) error {
	if capturedAt != nil {
		u := capturedAt.UTC()
		_, err := d.sql.ExecContext(ctx, `
			UPDATE files
			SET created_time = ?, media_date_checked = 1
			WHERE account_id = ? AND id = ?
		`, u, accountID, fileID)
		return err
	}
	_, err := d.sql.ExecContext(ctx, `
		UPDATE files
		SET media_date_checked = 1
		WHERE account_id = ? AND id = ?
	`, accountID, fileID)
	return err
}

func (d *DB) UpdateMediaDatesBatch(ctx context.Context, accountID int64, items []model.FileRecord) error {
	if len(items) == 0 {
		return nil
	}
	tx, err := d.sql.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	stmt, err := tx.PrepareContext(ctx, `
		UPDATE files
		SET created_time = IF(
				media_date_checked = 1 AND created_time IS NOT NULL AND (? IS NULL OR created_time < ?),
				created_time,
				?
			),
		    media_date_checked = GREATEST(media_date_checked, ?)
		WHERE account_id = ? AND id = ?
	`)
	if err != nil {
		return err
	}
	defer stmt.Close()

	for _, f := range items {
		if _, err := stmt.ExecContext(ctx, f.CreatedTime, f.CreatedTime, f.CreatedTime, f.MediaDateChecked, accountID, f.ID); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (d *DB) UpdateMediaGeoBatch(ctx context.Context, accountID int64, items []model.FileRecord) error {
	if len(items) == 0 {
		return nil
	}
	tx, err := d.sql.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	stmt, err := tx.PrepareContext(ctx, `
		UPDATE files
		SET latitude = COALESCE(?, latitude),
		    longitude = COALESCE(?, longitude),
		    media_geo_checked = GREATEST(media_geo_checked, ?)
		WHERE account_id = ? AND id = ?
	`)
	if err != nil {
		return err
	}
	defer stmt.Close()

	for _, f := range items {
		if _, err := stmt.ExecContext(ctx, f.Latitude, f.Longitude, f.MediaGeoChecked, accountID, f.ID); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (d *DB) ListUncheckedGeoMediaFiles(ctx context.Context, accountID int64, limit int) ([]MediaProbeTarget, error) {
	if limit <= 0 || limit > 1000 {
		limit = 300
	}
	rows, err := d.sql.QueryContext(ctx, `
		SELECT id, name, mime_type, size
		FROM files
		WHERE account_id = ? AND owned_by_me = 1 AND trashed = 0 AND is_folder = 0
		  AND file_type IN ('image', 'video') AND media_geo_checked = 0 AND latitude IS NULL AND size > 0
		ORDER BY created_time DESC
		LIMIT ?
	`, accountID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]MediaProbeTarget, 0)
	for rows.Next() {
		var t MediaProbeTarget
		if err := rows.Scan(&t.ID, &t.Name, &t.MimeType, &t.Size); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

func (d *DB) UpdateMediaLocation(ctx context.Context, accountID int64, fileID string, lat, lon *float64) error {
	if lat != nil && lon != nil {
		_, err := d.sql.ExecContext(ctx, `
			UPDATE files
			SET latitude = ?, longitude = ?, media_geo_checked = 1
			WHERE account_id = ? AND id = ?
		`, *lat, *lon, accountID, fileID)
		return err
	}
	_, err := d.sql.ExecContext(ctx, `
		UPDATE files
		SET media_geo_checked = 1
		WHERE account_id = ? AND id = ?
	`, accountID, fileID)
	return err
}

type GeoBucket struct {
	LatBucket float64
	LonBucket float64
}

func (d *DB) ListUngeocodedBuckets(ctx context.Context, accountID int64, limit int) ([]GeoBucket, error) {
	if limit <= 0 || limit > 200 {
		limit = 60
	}
	rows, err := d.sql.QueryContext(ctx, `
		SELECT ROUND(latitude * 20) / 20 AS lat_b, ROUND(longitude * 20) / 20 AS lon_b
		FROM files
		WHERE account_id = ? AND owned_by_me = 1 AND trashed = 0
		  AND latitude IS NOT NULL AND longitude IS NOT NULL AND place_name = ''
		GROUP BY lat_b, lon_b
		LIMIT ?
	`, accountID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]GeoBucket, 0)
	for rows.Next() {
		var b GeoBucket
		if err := rows.Scan(&b.LatBucket, &b.LonBucket); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

func (d *DB) UpdatePlaceNameForBucket(ctx context.Context, accountID int64, latBucket, lonBucket float64, placeName string) (int64, error) {
	res, err := d.sql.ExecContext(ctx, `
		UPDATE files
		SET place_name = ?
		WHERE account_id = ? AND latitude IS NOT NULL AND longitude IS NOT NULL
		  AND place_name = ''
		  AND ABS((ROUND(latitude * 20) / 20) - ?) < 0.001
		  AND ABS((ROUND(longitude * 20) / 20) - ?) < 0.001
	`, placeName, accountID, latBucket, lonBucket)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (d *DB) ClearAccountFiles(ctx context.Context, accountID int64) error {
	_, err := d.sql.ExecContext(ctx, `DELETE FROM files WHERE account_id = ?`, accountID)
	return err
}

func (d *DB) DeleteStaleAccountFiles(ctx context.Context, accountID int64, seenIDs map[string]struct{}) error {
	rows, err := d.sql.QueryContext(ctx, `SELECT id FROM files WHERE account_id = ?`, accountID)
	if err != nil {
		return err
	}
	stale := make([]string, 0)
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		if _, ok := seenIDs[id]; !ok {
			stale = append(stale, id)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(stale) == 0 {
		return err
	}

	const chunkSize = 500
	tx, err := d.sql.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	for start := 0; start < len(stale); start += chunkSize {
		end := start + chunkSize
		if end > len(stale) {
			end = len(stale)
		}
		chunk := stale[start:end]
		placeholders := strings.TrimSuffix(strings.Repeat("?,", len(chunk)), ",")
		args := make([]any, 0, len(chunk)+1)
		args = append(args, accountID)
		for _, id := range chunk {
			args = append(args, id)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM files WHERE account_id = ? AND id IN (`+placeholders+`)`, args...); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (d *DB) PruneNonMyDriveFiles(ctx context.Context, accountID int64, rootID string) (int, error) {
	if rootID == "" {
		var count int
		err := d.sql.QueryRowContext(ctx, `SELECT COUNT(*) FROM files WHERE account_id = ?`, accountID).Scan(&count)
		return count, err
	}

	rows, err := d.sql.QueryContext(ctx, `
		WITH RECURSIVE my_tree AS (
			SELECT id, 0 AS depth
			FROM files
			WHERE account_id = ? AND parent_id = ?
			UNION ALL
			SELECT c.id, t.depth + 1
			FROM files c
			INNER JOIN my_tree t ON c.parent_id = t.id
			WHERE c.account_id = ? AND t.depth < 32
		)
		SELECT f.id
		FROM files f
		LEFT JOIN (SELECT DISTINCT id FROM my_tree) k ON k.id = f.id
		WHERE f.account_id = ? AND k.id IS NULL
	`, accountID, rootID, accountID, accountID)
	if err != nil {
		return 0, err
	}
	var orphans []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return 0, err
		}
		orphans = append(orphans, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}

	if len(orphans) > 0 {
		const chunkSize = 500
		tx, err := d.sql.BeginTx(ctx, nil)
		if err != nil {
			return 0, err
		}
		defer func() { _ = tx.Rollback() }()

		for start := 0; start < len(orphans); start += chunkSize {
			end := start + chunkSize
			if end > len(orphans) {
				end = len(orphans)
			}
			chunk := orphans[start:end]
			placeholders := strings.TrimSuffix(strings.Repeat("?,", len(chunk)), ",")
			args := make([]any, 0, len(chunk)+1)
			args = append(args, accountID)
			for _, id := range chunk {
				args = append(args, id)
			}
			if _, err := tx.ExecContext(ctx, fmt.Sprintf(`DELETE FROM files WHERE account_id = ? AND id IN (%s)`, placeholders), args...); err != nil {
				return 0, err
			}
		}
		if err := tx.Commit(); err != nil {
			return 0, err
		}
	}

	var remaining int
	err = d.sql.QueryRowContext(ctx, `SELECT COUNT(*) FROM files WHERE account_id = ?`, accountID).Scan(&remaining)
	return remaining, err
}

func (d *DB) UpdateFileThumbnailLink(ctx context.Context, accountID int64, fileID, thumbLink string) error {
	_, err := d.sql.ExecContext(ctx,
		`UPDATE files SET thumbnail_link = ? WHERE account_id = ? AND id = ?`,
		thumbLink, accountID, fileID,
	)
	return err
}

func (d *DB) UpdateFileOCRText(ctx context.Context, accountID int64, fileID, ocrText string) error {
	clean := strings.TrimSpace(ocrText)
	if len(clean) > 32768 {
		clean = clean[:32768]
	}
	_, err := d.sql.ExecContext(ctx,
		`UPDATE files SET ocr_text = ? WHERE account_id = ? AND id = ?`,
		clean, accountID, fileID,
	)
	return err
}

func scanFile(s scanner) (model.FileRecord, error) {
	var (
		f         model.FileRecord
		modTime   sql.NullTime
		crtTime   sql.NullTime
		lat       sql.NullFloat64
		lon       sql.NullFloat64
		isFolder  int
		starred   int
		trashed   int
		shared    int
		ownedByMe int
		canRename int
		canMove   int
		canTrash  int
		canDelete int
		protected int
	)
	err := s.Scan(
		&f.ID, &f.AccountID, &f.Name, &f.MimeType, &f.FileType, &isFolder, &f.ParentID, &f.ParentName,
		&f.Size, &starred, &trashed, &shared,
		&ownedByMe, &canRename, &canMove, &canTrash, &canDelete, &protected,
		&modTime, &crtTime, &lat, &lon, &f.PlaceName,
		&f.WebViewLink, &f.ThumbnailLink, &f.MD5Checksum,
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
	f.Protected = protected == 1
	if modTime.Valid {
		t := modTime.Time.UTC()
		f.ModifiedTime = &t
	}
	if crtTime.Valid {
		t := crtTime.Time.UTC()
		f.CreatedTime = &t
	}
	if lat.Valid && lon.Valid {
		vLat, vLon := lat.Float64, lon.Float64
		f.Latitude = &vLat
		f.Longitude = &vLon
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
