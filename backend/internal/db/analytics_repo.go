package db

import (
	"context"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"time"

	"lvnpeace/backend/internal/model"
)

var copySuffixRe = regexp.MustCompile(`(?i)(\s*\(\d+\)|\s+\d+|\s+copy(\s+\d+)?)(\.[^.]+)?$`)

func duplicateKeepScore(f model.FileRecord) int {
	if copySuffixRe.MatchString(f.Name) {
		return 1
	}
	return 0
}

func sortDuplicateGroupFiles(files []model.FileRecord) {
	sort.SliceStable(files, func(i, j int) bool {
		si, sj := duplicateKeepScore(files[i]), duplicateKeepScore(files[j])
		if si != sj {
			return si < sj
		}
		if len(files[i].Name) != len(files[j].Name) {
			return len(files[i].Name) < len(files[j].Name)
		}
		ti, tj := files[i].CreatedTime, files[j].CreatedTime
		if ti == nil {
			ti = files[i].ModifiedTime
		}
		if tj == nil {
			tj = files[j].ModifiedTime
		}
		if ti != nil && tj != nil && !ti.Equal(*tj) {
			return ti.Before(*tj)
		}
		return files[i].ID < files[j].ID
	})
}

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

type BurstGroup struct {
	Key         string             `json:"key"`
	StartTime   string             `json:"startTime"`
	Count       int                `json:"count"`
	TotalBytes  int64              `json:"totalBytes"`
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
	DuplicateExtraCount   int   `json:"duplicateExtraCount"`
	BurstGroupsCount      int   `json:"burstGroupsCount"`
	BurstExtraCount       int   `json:"burstExtraCount"`
	BurstWastedBytes      int64 `json:"burstWastedBytes"`
	OldScreenshotsCount   int   `json:"oldScreenshotsCount"`
	OldScreenshotsBytes   int64 `json:"oldScreenshotsBytes"`
	AutoCleanTrashDays    int   `json:"autoCleanTrashDays"`
}

type AnalyticsReport struct {
	Overview        AnalyticsOverview  `json:"overview"`
	ByType          []TypeBreakdown    `json:"byType"`
	LargestFiles    []model.FileRecord `json:"largestFiles"`
	TopFolders      []FolderUsage      `json:"topFolders"`
	Duplicates      []DuplicateGroup   `json:"duplicates"`
	Bursts          []BurstGroup       `json:"bursts"`
	OldScreenshots  []model.FileRecord `json:"oldScreenshots"`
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
			StorageUsed:        acc.StorageUsed,
			StorageLimit:       acc.StorageLimit,
			AutoCleanTrashDays: acc.AutoCleanTrashDays,
		},
		ByType:          []TypeBreakdown{},
		LargestFiles:    []model.FileRecord{},
		TopFolders:      []FolderUsage{},
		Duplicates:      []DuplicateGroup{},
		Bursts:          []BurstGroup{},
		OldScreenshots:  []model.FileRecord{},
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

	_ = d.sql.QueryRowContext(ctx, fmt.Sprintf(`
		%s
		SELECT COUNT(*), COALESCE(SUM(cnt - 1), 0), COALESCE(SUM(sz * (cnt - 1)), 0)
		FROM (
			SELECT f.md5_checksum, MAX(f.size) AS sz, COUNT(*) AS cnt
			FROM files f
			WHERE f.account_id = ? AND f.owned_by_me = 1 AND f.trashed = 0 AND f.is_folder = 0
			  AND f.md5_checksum <> '' AND f.size > 0%s
			GROUP BY f.md5_checksum
			HAVING COUNT(*) > 1
		) d
	`, ctePrefix, excludeSQL), baseArgs(accountID)...).Scan(
		&report.Overview.DuplicateGroupsCount,
		&report.Overview.DuplicateExtraCount,
		&report.Overview.DuplicateWastedBytes,
	)

	rows, err = d.sql.QueryContext(ctx, fmt.Sprintf(`
		%s
		SELECT f.md5_checksum, MAX(f.size) AS sz, COUNT(*) AS cnt
		FROM files f
		WHERE f.account_id = ? AND f.owned_by_me = 1 AND f.trashed = 0 AND f.is_folder = 0
		  AND f.md5_checksum <> '' AND f.size > 0%s
		GROUP BY f.md5_checksum
		HAVING COUNT(*) > 1
		ORDER BY (MAX(f.size) * (COUNT(*) - 1)) DESC
		LIMIT 15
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
				grpFiles := byMD5[dm.md5]
				sortDuplicateGroupFiles(grpFiles)
				wasted := dm.size * int64(dm.count-1)
				report.Duplicates = append(report.Duplicates, DuplicateGroup{
					MD5:         dm.md5,
					Size:        dm.size,
					Count:       dm.count,
					WastedBytes: wasted,
					Files:       grpFiles,
				})
			}
		}
	}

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

		for i := len(desc) - 1; i >= 0; i-- {
			report.MonthlyActivity = append(report.MonthlyActivity, desc[i])
		}
	}

	if shares, err := d.ListShares(ctx, accountID, ""); err == nil {
		if len(shares) > 5 {
			shares = shares[:5]
		}
		report.TopShares = shares
	}

	if oldShots, err := d.ListOldScreenshots(ctx, accountID, includeProtected, 500); err == nil && len(oldShots) > 0 {
		var totalBytes int64
		for _, f := range oldShots {
			totalBytes += f.Size
		}
		report.Overview.OldScreenshotsCount = len(oldShots)
		report.Overview.OldScreenshotsBytes = totalBytes
		if len(oldShots) > 24 {
			report.OldScreenshots = oldShots[:24]
		} else {
			report.OldScreenshots = oldShots
		}
	}

	if bursts, err := d.ListBurstGroups(ctx, accountID, includeProtected); err == nil && len(bursts) > 0 {
		var totalExtra int
		var totalWasted int64
		for _, b := range bursts {
			totalExtra += b.Count - 1
			totalWasted += b.WastedBytes
		}
		report.Overview.BurstGroupsCount = len(bursts)
		report.Overview.BurstExtraCount = totalExtra
		report.Overview.BurstWastedBytes = totalWasted
		if len(bursts) > 25 {
			report.Bursts = bursts[:25]
		} else {
			report.Bursts = bursts
		}
	}

	return report, nil
}

func detectBurstGroups(files []model.FileRecord) []BurstGroup {
	if len(files) < 2 {
		return nil
	}
	byParent := make(map[string][]model.FileRecord)
	for _, f := range files {
		if f.CreatedTime == nil || f.Size <= 0 || !f.CanTrash {
			continue
		}
		byParent[f.ParentID] = append(byParent[f.ParentID], f)
	}

	groups := make([]BurstGroup, 0)
	for parentID, list := range byParent {
		if len(list) < 2 {
			continue
		}
		sort.SliceStable(list, func(i, j int) bool {
			ti, tj := *list[i].CreatedTime, *list[j].CreatedTime
			if !ti.Equal(tj) {
				return ti.Before(tj)
			}
			return list[i].Name < list[j].Name
		})

		flushCluster := func(cluster []model.FileRecord) {
			if len(cluster) < 2 || len(cluster) > 15 {
				return
			}
			seenMD5 := make(map[string]struct{}, len(cluster))
			unique := make([]model.FileRecord, 0, len(cluster))
			for _, f := range cluster {
				if f.MD5Checksum != "" {
					if _, dup := seenMD5[f.MD5Checksum]; dup {
						continue
					}
					seenMD5[f.MD5Checksum] = struct{}{}
				}
				unique = append(unique, f)
			}
			if len(unique) < 2 {
				return
			}
			startISO := unique[0].CreatedTime.UTC().Format(time.RFC3339)
			sort.SliceStable(unique, func(i, j int) bool {
				if unique[i].Size != unique[j].Size {
					return unique[i].Size > unique[j].Size
				}
				return unique[i].CreatedTime.Before(*unique[j].CreatedTime)
			})
			var total int64
			for _, f := range unique {
				total += f.Size
			}
			wasted := total - unique[0].Size
			if wasted <= 0 {
				return
			}
			groups = append(groups, BurstGroup{
				Key:         parentID + ":" + unique[0].ID,
				StartTime:   startISO,
				Count:       len(unique),
				TotalBytes:  total,
				WastedBytes: wasted,
				Files:       unique,
			})
		}

		cur := []model.FileRecord{list[0]}
		for i := 1; i < len(list); i++ {
			prev := cur[len(cur)-1]
			diff := list[i].CreatedTime.Sub(*prev.CreatedTime)
			if diff >= 0 && diff <= 8*time.Second {
				cur = append(cur, list[i])
			} else {
				flushCluster(cur)
				cur = []model.FileRecord{list[i]}
			}
		}
		flushCluster(cur)
	}

	sort.Slice(groups, func(i, j int) bool {
		if groups[i].WastedBytes != groups[j].WastedBytes {
			return groups[i].WastedBytes > groups[j].WastedBytes
		}
		return groups[i].Count > groups[j].Count
	})
	return groups
}

func (d *DB) ListBurstGroups(ctx context.Context, accountID int64, includeProtected bool) ([]BurstGroup, error) {
	ctePrefix := ""
	excludeSQL := ""
	var args []any
	if !includeProtected {
		ctePrefix = protectedSubtreeCTE
		excludeSQL = " AND f.id NOT IN (SELECT id FROM hidden_protected)"
		args = append(args, accountID, accountID)
	}
	args = append(args, accountID)

	rows, err := d.sql.QueryContext(ctx, fmt.Sprintf(`
		%s
		SELECT %s
		FROM files f
		LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
		LEFT JOIN protected_folders pf ON pf.account_id = f.account_id AND pf.folder_id = f.id
		WHERE f.account_id = ? AND f.owned_by_me = 1 AND f.trashed = 0 AND f.is_folder = 0
		  AND f.file_type = 'image' AND f.can_trash = 1 AND f.created_time IS NOT NULL AND f.size > 0
		  AND LOWER(f.name) NOT LIKE '%%screenshot%%'
		  AND LOWER(f.name) NOT LIKE '%%screen shot%%'
		  AND LOWER(f.name) NOT LIKE '%%tangkap%%'
		  AND LOWER(f.name) NOT LIKE 'ss_%%'
		  AND LOWER(f.name) NOT REGEXP '^img_[0-9]+\\.png$'%s
		ORDER BY f.parent_id ASC, f.created_time ASC
		LIMIT 4000
	`, ctePrefix, fileSelectCols, excludeSQL), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	imgs, err := scanFiles(rows)
	if err != nil {
		return nil, err
	}
	groups := detectBurstGroups(imgs)
	dismissed, err := d.ListDismissedBurstKeys(ctx, accountID)
	if err != nil || len(dismissed) == 0 {
		return groups, nil
	}
	filtered := make([]BurstGroup, 0, len(groups))
	for _, g := range groups {
		if !dismissed[g.Key] {
			filtered = append(filtered, g)
		}
	}
	return filtered, nil
}

func (d *DB) DismissBurstGroup(ctx context.Context, accountID int64, burstKey string) error {
	burstKey = strings.TrimSpace(burstKey)
	if burstKey == "" {
		return nil
	}
	_, err := d.sql.ExecContext(ctx, `
		INSERT IGNORE INTO dismissed_bursts (account_id, burst_key)
		VALUES (?, ?)
	`, accountID, burstKey)
	return err
}

func (d *DB) ListDismissedBurstKeys(ctx context.Context, accountID int64) (map[string]bool, error) {
	rows, err := d.sql.QueryContext(ctx, `SELECT burst_key FROM dismissed_bursts WHERE account_id = ?`, accountID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]bool)
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err == nil && key != "" {
			out[key] = true
		}
	}
	return out, rows.Err()
}

func (d *DB) ListOldScreenshots(ctx context.Context, accountID int64, includeProtected bool, limit int) ([]model.FileRecord, error) {
	if limit <= 0 || limit > 1000 {
		limit = 500
	}
	ctePrefix := ""
	excludeSQL := ""
	var args []any
	if !includeProtected {
		ctePrefix = protectedSubtreeCTE
		excludeSQL = " AND f.id NOT IN (SELECT id FROM hidden_protected)"
		args = append(args, accountID, accountID)
	}
	args = append(args, accountID, limit)

	rows, err := d.sql.QueryContext(ctx, fmt.Sprintf(`
		%s
		SELECT %s
		FROM files f
		LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
		LEFT JOIN protected_folders pf ON pf.account_id = f.account_id AND pf.folder_id = f.id
		WHERE f.account_id = ? AND f.owned_by_me = 1 AND f.trashed = 0 AND f.is_folder = 0
		  AND f.file_type = 'image' AND f.can_trash = 1
		  AND COALESCE(f.created_time, f.modified_time) < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 180 DAY)
		  AND (
			LOWER(f.name) LIKE '%%screenshot%%'
			OR LOWER(f.name) LIKE '%%screen shot%%'
			OR LOWER(f.name) LIKE '%%tangkap%%'
			OR LOWER(f.name) LIKE 'ss_%%'
			OR LOWER(f.name) REGEXP '^img_[0-9]+\\.png$'
		  )%s
		ORDER BY f.size DESC
		LIMIT ?
	`, ctePrefix, fileSelectCols, excludeSQL), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanFiles(rows)
}

func (d *DB) ListDuplicateExtraFiles(ctx context.Context, accountID int64, includeProtected bool) ([]model.FileRecord, error) {
	ctePrefix := ""
	excludeSQL := ""
	var args []any
	if !includeProtected {
		ctePrefix = protectedSubtreeCTE
		excludeSQL = " AND f.id NOT IN (SELECT id FROM hidden_protected)"
		args = append(args, accountID, accountID)
	}
	args = append(args, accountID, accountID)

	rows, err := d.sql.QueryContext(ctx, fmt.Sprintf(`
		%s
		SELECT %s
		FROM files f
		LEFT JOIN files p ON p.account_id = f.account_id AND p.id = f.parent_id
		LEFT JOIN protected_folders pf ON pf.account_id = f.account_id AND pf.folder_id = f.id
		WHERE f.account_id = ? AND f.owned_by_me = 1 AND f.trashed = 0 AND f.is_folder = 0
		  AND f.md5_checksum <> '' AND f.size > 0%s
		  AND f.md5_checksum IN (
			SELECT md5_checksum
			FROM files
			WHERE account_id = ? AND owned_by_me = 1 AND trashed = 0 AND is_folder = 0
			  AND md5_checksum <> '' AND size > 0
			GROUP BY md5_checksum
			HAVING COUNT(*) > 1
		  )
	`, ctePrefix, fileSelectCols, excludeSQL), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	all, err := scanFiles(rows)
	if err != nil {
		return nil, err
	}
	byMD5 := make(map[string][]model.FileRecord)
	for _, f := range all {
		byMD5[f.MD5Checksum] = append(byMD5[f.MD5Checksum], f)
	}

	extras := make([]model.FileRecord, 0)
	for _, grp := range byMD5 {
		if len(grp) <= 1 {
			continue
		}
		sortDuplicateGroupFiles(grp)
		for _, dup := range grp[1:] {
			if dup.CanTrash {
				extras = append(extras, dup)
			}
		}
	}
	return extras, nil
}
