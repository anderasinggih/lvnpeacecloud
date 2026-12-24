package db

import (
	"context"
	"fmt"
	"strings"

	"lvnpeace/backend/internal/model"
)

type TypeBreakdown struct {
	FileType string `json:"fileType"`
	Count    int    `json:"count"`
	Bytes    int64  `json:"bytes"`
}

type FolderUsage struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	FileCount  int    `json:"fileCount"`
	TotalBytes int64  `json:"totalBytes"`
	Protected  bool   `json:"protected"`
}

type DuplicateGroup struct {
	MD5         string             `json:"md5"`
	Size        int64              `json:"size"`
	Count       int                `json:"count"`
	WastedBytes int64              `json:"wastedBytes"`
	Files       []model.FileRecord `json:"files"`
}

type MonthlyBucket struct {
	Month string `json:"month"` // YYYY-MM
	Count int    `json:"count"`
	Bytes int64  `json:"bytes"`
}

type AnalyticsOverview struct {
	StorageUsed           int64 `json:"storageUsed"`
	StorageLimit          int64 `json:"storageLimit"`
	IndexedBytes          int64 `json:"indexedBytes"`
	TotalFiles            int   `json:"totalFiles"`
	TotalFolders          int   `json:"totalFolders"`
	StarredCount          int   `json:"starredCount"`
	TrashCount            int   `json:"trashCount"`
	TrashBytes            int64 `json:"trashBytes"`
	ProtectedFoldersCount int   `json:"protectedFoldersCount"`
	ShareLinksCount       int   `json:"shareLinksCount"`
	TotalShareDownloads   int   `json:"totalShareDownloads"`
	DuplicateWastedBytes  int64 `json:"duplicateWastedBytes"`
	DuplicateGroupsCount  int   `json:"duplicateGroupsCount"`
}

type AnalyticsReport struct {
	Overview        AnalyticsOverview  `json:"overview"`
	ByType          []TypeBreakdown    `json:"byType"`
	LargestFiles    []model.FileRecord `json:"largestFiles"`
	TopFolders      []FolderUsage      `json:"topFolders"`
	Duplicates      []DuplicateGroup   `json:"duplicates"`
	MonthlyActivity []MonthlyBucket    `json:"monthlyActivity"`
	TopShares       []model.ShareLink  `json:"topShares"`
}

func (d *DB) GetAnalytics(ctx context.Context, accountID int64, includeProtected bool) (*AnalyticsReport, error) {
	acc, err := d.GetAccount(ctx, accountID)
	if err != nil {
		return nil, err
	}

	report := &AnalyticsReport{
		Overview: AnalyticsOverview{
			StorageUsed:  acc.StorageUsed,
			StorageLimit: acc.StorageLimit,
		},
		ByType:          []TypeBreakdown{},
		LargestFiles:    []model.FileRecord{},
		TopFolders:      []FolderUsage{},
		Duplicates:      []DuplicateGroup{},
		MonthlyActivity: []MonthlyBucket{},
		TopShares:       []model.ShareLink{},
	}

	var ctePrefix, excludeSQL string
	baseArgs := func(extra ...any) []any {
		if !includeProtected {
			out := make([]any, 0, 2+len(extra))
			out = append(out, accountID, accountID)
			out = append(out, extra...)
			return out
		}
		return extra
	}
	if !includeProtected {
		ctePrefix = protectedSubtreeCTE
		excludeSQL = " AND f.id NOT IN (SELECT id FROM hidden_protected)"
	}

	// 1. Overview totals
	_ = d.sql.QueryRowContext(ctx, fmt.Sprintf(`
		%s
		SELECT
			COALESCE(SUM(CASE WHEN f.trashed = 0 AND f.is_folder = 0 THEN f.size ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN f.trashed = 0 AND f.is_folder = 0 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN f.trashed = 0 AND f.is_folder = 1 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN f.trashed = 0 AND f.starred = 1 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN f.trashed = 1 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN f.trashed = 1 THEN f.size ELSE 0 END), 0)
		FROM files f
		WHERE f.account_id = ? AND f.owned_by_me = 1%s
	`, ctePrefix, excludeSQL), baseArgs(accountID)...).Scan(
		&report.Overview.IndexedBytes,
		&report.Overview.TotalFiles,
		&report.Overview.TotalFolders,
		&report.Overview.StarredCount,
		&report.Overview.TrashCount,
		&report.Overview.TrashBytes,
	)

	_ = d.sql.QueryRowContext(ctx, `SELECT COUNT(*) FROM protected_folders WHERE account_id = ?`, accountID).
		Scan(&report.Overview.ProtectedFoldersCount)
	_ = d.sql.QueryRowContext(ctx, `SELECT COUNT(*), COALESCE(SUM(download_count), 0) FROM share_links WHERE account_id = ?`, accountID).
		Scan(&report.Overview.ShareLinksCount, &report.Overview.TotalShareDownloads)

	// 2. Breakdown by file type
	rows, err := d.sql.QueryContext(ctx, fmt.Sprintf(`
		%s
		SELECT f.file_type, COUNT(*) AS cnt, COALESCE(SUM(f.size), 0) AS bytes
		FROM files f
		WHERE f.account_id = ? AND f.owned_by_me = 1 AND f.trashed = 0 AND f.is_folder = 0%s
		GROUP BY f.file_type
		ORDER BY bytes DESC, cnt DESC
	`, ctePrefix, excludeSQL), baseArgs(accountID)...)
	if err == nil {
		for rows.Next() {
			var tb TypeBreakdown
			if err := rows.Scan(&tb.FileType, &tb.Count, &tb.Bytes); err == nil {
				report.ByType = append(report.ByType, tb)
			}
		}
		rows.Close()
	}

	// 3. Top 10 largest files
	rows, err = d.sql.QueryContext(ctx, fmt.Sprintf(`
		%s
		SELECT %s
		FROM files f
		LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
		LEFT JOIN protected_folders pf ON pf.account_id = f.account_id AND pf.folder_id = f.id
		WHERE f.account_id = ? AND f.owned_by_me = 1 AND f.trashed = 0 AND f.is_folder = 0 AND f.size > 0%s
		ORDER BY f.size DESC
		LIMIT 10
	`, ctePrefix, fileSelectCols, excludeSQL), baseArgs(accountID)...)
	if err == nil {
		if items, err := scanFiles(rows); err == nil {
			report.LargestFiles = items
		}
		rows.Close()
	}

	// 4. Top 8 largest root/top-level folders (recursive size rollup)
	rows, err = d.sql.QueryContext(ctx, fmt.Sprintf(`
		WITH RECURSIVE
		%s
		folder_tree AS (
			SELECT f.id AS root_folder_id, f.id AS node_id, f.is_folder, f.size, 0 AS depth
			FROM files f
			WHERE f.account_id = ? AND f.owned_by_me = 1 AND f.trashed = 0 AND f.is_folder = 1 AND f.parent_id = ?%s
			UNION ALL
			SELECT ft.root_folder_id, c.id AS node_id, c.is_folder, c.size, ft.depth + 1
			FROM files c
			INNER JOIN folder_tree ft ON c.parent_id = ft.node_id
			WHERE c.account_id = ? AND c.owned_by_me = 1 AND c.trashed = 0 AND ft.depth < 32
		)
		SELECT f.id, f.name,
		       COALESCE(SUM(CASE WHEN ft.is_folder = 0 THEN 1 ELSE 0 END), 0) AS file_cnt,
		       COALESCE(SUM(CASE WHEN ft.is_folder = 0 THEN ft.size ELSE 0 END), 0) AS total_bytes,
		       IF(pf.folder_id IS NOT NULL, 1, 0) AS is_protected
		FROM folder_tree ft
		INNER JOIN files f ON f.account_id = ? AND f.id = ft.root_folder_id
		LEFT JOIN protected_folders pf ON pf.account_id = f.account_id AND pf.folder_id = f.id
		GROUP BY f.id, f.name, is_protected
		ORDER BY total_bytes DESC, file_cnt DESC
		LIMIT 8
	`, func() string {
		if !includeProtected {
			return `hidden_protected AS (
				SELECT folder_id AS id, 0 AS depth FROM protected_folders WHERE account_id = ?
				UNION ALL
				SELECT f.id, h.depth + 1 FROM files f INNER JOIN hidden_protected h ON f.parent_id = h.id WHERE f.account_id = ? AND h.depth < 32
			),`
		}
		return ""
	}(), excludeSQL), baseArgs(accountID, acc.RootFolderID, accountID, accountID)...)
	if err == nil {
		for rows.Next() {
			var (
				fu   FolderUsage
				prot int
			)
			if err := rows.Scan(&fu.ID, &fu.Name, &fu.FileCount, &fu.TotalBytes, &prot); err == nil {
				fu.Protected = prot == 1
				report.TopFolders = append(report.TopFolders, fu)
			}
		}
		rows.Close()
	}

	// 5. Exact duplicate detection via MD5 checksum
	rows, err = d.sql.QueryContext(ctx, fmt.Sprintf(`
		%s
		SELECT f.md5_checksum, MAX(f.size) AS sz, COUNT(*) AS cnt
		FROM files f
		WHERE f.account_id = ? AND f.owned_by_me = 1 AND f.trashed = 0 AND f.is_folder = 0
		  AND f.md5_checksum <> '' AND f.size > 0%s
		GROUP BY f.md5_checksum
		HAVING COUNT(*) > 1
		ORDER BY (MAX(f.size) * (COUNT(*) - 1)) DESC
		LIMIT 12
	`, ctePrefix, excludeSQL), baseArgs(accountID)...)
	if err == nil {
		type dupMeta struct {
			md5   string
			size  int64
			count int
		}
		var dupMetas []dupMeta
		for rows.Next() {
			var dm dupMeta
			if err := rows.Scan(&dm.md5, &dm.size, &dm.count); err == nil {
				dupMetas = append(dupMetas, dm)
			}
		}
		rows.Close()

		if len(dupMetas) > 0 {
			placeholders := strings.TrimSuffix(strings.Repeat("?,", len(dupMetas)), ",")
			inArgs := make([]any, 0, len(dupMetas)+3)
			if !includeProtected {
				inArgs = append(inArgs, accountID, accountID)
			}
			inArgs = append(inArgs, accountID)
			for _, dm := range dupMetas {
				inArgs = append(inArgs, dm.md5)
			}
			frows, err := d.sql.QueryContext(ctx, fmt.Sprintf(`
				%s
				SELECT %s
				FROM files f
				LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
				LEFT JOIN protected_folders pf ON pf.account_id = f.account_id AND pf.folder_id = f.id
				WHERE f.account_id = ? AND f.owned_by_me = 1 AND f.trashed = 0 AND f.is_folder = 0
				  AND f.md5_checksum IN (%s)%s
				ORDER BY f.modified_time DESC
			`, ctePrefix, fileSelectCols, placeholders, excludeSQL), inArgs...)
			byMD5 := make(map[string][]model.FileRecord)
			if err == nil {
				if items, err := scanFiles(frows); err == nil {
					for _, it := range items {
						byMD5[it.MD5Checksum] = append(byMD5[it.MD5Checksum], it)
					}
				}
				frows.Close()
			}
			for _, dm := range dupMetas {
				wasted := dm.size * int64(dm.count-1)
				report.Overview.DuplicateWastedBytes += wasted
				report.Overview.DuplicateGroupsCount++
				report.Duplicates = append(report.Duplicates, DuplicateGroup{
					MD5:         dm.md5,
					Size:        dm.size,
					Count:       dm.count,
					WastedBytes: wasted,
					Files:       byMD5[dm.md5],
				})
			}
		}
	}

	// 6. Monthly activity (last 6 months with activity)
	rows, err = d.sql.QueryContext(ctx, fmt.Sprintf(`
		%s
		SELECT DATE_FORMAT(f.modified_time, '%%Y-%%m') AS ym, COUNT(*) AS cnt, COALESCE(SUM(f.size), 0) AS bytes
		FROM files f
		WHERE f.account_id = ? AND f.owned_by_me = 1 AND f.trashed = 0 AND f.is_folder = 0 AND f.modified_time IS NOT NULL%s
		GROUP BY ym
		ORDER BY ym DESC
		LIMIT 6
	`, ctePrefix, excludeSQL), baseArgs(accountID)...)
	if err == nil {
		var desc []MonthlyBucket
		for rows.Next() {
			var mb MonthlyBucket
			if err := rows.Scan(&mb.Month, &mb.Count, &mb.Bytes); err == nil {
				desc = append(desc, mb)
			}
		}
		rows.Close()
		// Reverse to chronological order
		for i := len(desc) - 1; i >= 0; i-- {
			report.MonthlyActivity = append(report.MonthlyActivity, desc[i])
		}
	}

	// 7. Top active share links
	if shares, err := d.ListShares(ctx, accountID, ""); err == nil {
		if len(shares) > 5 {
			shares = shares[:5]
		}
		report.TopShares = shares
	}

	return report, nil
}
