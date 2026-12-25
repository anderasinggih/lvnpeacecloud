package gdrive

import (
	"context"
	"fmt"
	"log"
	"sync"
	"sync/atomic"
	"time"

	"google.golang.org/api/drive/v3"
	"lvnpeace/backend/internal/config"
	"lvnpeace/backend/internal/crypto"
	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/model"
	"lvnpeace/backend/internal/realtime"
)

func (p *Provider) FullSync(ctx context.Context, accountID int64) error {
	mu := p.lockFor(accountID)
	if !mu.TryLock() {
		return nil
	}
	defer mu.Unlock()

	if err := p.db.SetAccountSyncRunning(ctx, accountID); err != nil {
		return err
	}
	p.broker.Publish(realtime.Event{Type: "sync_status", AccountID: accountID, Detail: "syncing"})

	srv, err := p.oauth.DriveService(ctx, accountID)
	if err != nil {
		_ = p.db.SetAccountSyncError(ctx, accountID, err.Error())
		return err
	}

	about, err := srv.About.Get().Fields("storageQuota").Context(ctx).Do()
	if err != nil {
		_ = p.db.SetAccountSyncError(ctx, accountID, err.Error())
		return err
	}
	var used, limit int64
	if about.StorageQuota != nil {
		used = about.StorageQuota.Usage
		limit = about.StorageQuota.Limit
	}

	rootFile, err := srv.Files.Get("root").Fields("id").Context(ctx).Do()
	if err != nil {
		_ = p.db.SetAccountSyncError(ctx, accountID, err.Error())
		return err
	}

	tokResp, err := srv.Changes.GetStartPageToken().Context(ctx).Do()
	if err != nil {
		_ = p.db.SetAccountSyncError(ctx, accountID, err.Error())
		return err
	}

	total := 0
	seenIDs := make(map[string]struct{}, 2048)
	pageToken := ""
	for {
		call := srv.Files.List().
			PageSize(1000).
			Spaces("drive").
			Q("'me' in owners").
			Fields("nextPageToken, files(" + fileFields + ")").
			Context(ctx)
		if pageToken != "" {
			call = call.PageToken(pageToken)
		}

		res, err := call.Do()
		if err != nil {
			_ = p.db.SetAccountSyncError(ctx, accountID, err.Error())
			return err
		}

		batch := make([]model.FileRecord, 0, len(res.Files))
		for _, df := range res.Files {
			seenIDs[df.Id] = struct{}{}
			batch = append(batch, mapDriveFile(accountID, df))
		}
		if err := p.db.UpsertFilesBatch(ctx, batch); err != nil {
			_ = p.db.SetAccountSyncError(ctx, accountID, err.Error())
			return err
		}
		total += len(batch)
		_ = p.db.UpdateAccountSyncProgress(ctx, accountID, rootFile.Id, total, used, limit)
		p.broker.Publish(realtime.Event{Type: "sync_status", AccountID: accountID, Detail: "progress"})

		if res.NextPageToken == "" {
			break
		}
		pageToken = res.NextPageToken
	}

	_ = p.db.DeleteStaleAccountFiles(ctx, accountID, seenIDs)
	if prunedCount, err := p.db.PruneNonMyDriveFiles(ctx, accountID, rootFile.Id); err == nil {
		total = prunedCount
	}

	if err := p.db.CompleteAccountFullSync(ctx, accountID, rootFile.Id, tokResp.StartPageToken, total, used, limit); err != nil {
		return err
	}
	p.broker.Publish(realtime.Event{Type: "files_updated", AccountID: accountID, Detail: "full_sync"})

	if p.cfg.SyncMode == config.SyncModeWebhook {
		if err := p.EnsureWebhook(ctx, accountID); err != nil {
			log.Printf("[gdrive] webhook registration failed for account %d: %v", accountID, err)
		}
	}
	return nil
}

func (p *Provider) DeltaSync(ctx context.Context, accountID int64) error {
	mu := p.lockFor(accountID)
	if !mu.TryLock() {
		return nil
	}
	locked := true
	defer func() {
		if locked {
			mu.Unlock()
		}
	}()

	acc, err := p.db.GetAccount(ctx, accountID)
	if err != nil {
		return err
	}
	if acc.StartPageToken == "" {
		locked = false
		mu.Unlock()
		return p.FullSync(ctx, accountID)
	}

	srv, err := p.oauth.DriveService(ctx, accountID)
	if err != nil {
		_ = p.db.SetAccountSyncError(ctx, accountID, err.Error())
		return err
	}

	pageToken := acc.StartPageToken
	newStartToken := acc.StartPageToken
	changed := 0

	for {
		res, err := srv.Changes.List(pageToken).
			PageSize(1000).
			IncludeRemoved(true).
			Fields("nextPageToken, newStartPageToken, changes(fileId, removed, file(" + fileFields + "))").
			Context(ctx).Do()
		if err != nil {
			_ = p.db.SetAccountSyncError(ctx, accountID, err.Error())
			return err
		}

		upserts := make([]model.FileRecord, 0, len(res.Changes))
		for _, ch := range res.Changes {
			changed++
			if ch.Removed || ch.File == nil || !ch.File.OwnedByMe {
				_ = p.db.DeleteFile(ctx, accountID, ch.FileId)
				continue
			}
			upserts = append(upserts, mapDriveFile(accountID, ch.File))
		}
		if len(upserts) > 0 {
			if err := p.db.UpsertFilesBatch(ctx, upserts); err != nil {
				_ = p.db.SetAccountSyncError(ctx, accountID, err.Error())
				return err
			}
			if _, err := p.db.PruneNonMyDriveFiles(ctx, accountID, acc.RootFolderID); err != nil {
				_ = p.db.SetAccountSyncError(ctx, accountID, err.Error())
				return err
			}
		}

		if res.NewStartPageToken != "" {
			newStartToken = res.NewStartPageToken
		}
		if res.NextPageToken == "" {
			break
		}
		pageToken = res.NextPageToken
	}

	var used, limit int64
	if about, err := srv.About.Get().Fields("storageQuota").Context(ctx).Do(); err == nil && about.StorageQuota != nil {
		used = about.StorageQuota.Usage
		limit = about.StorageQuota.Limit
	}

	if err := p.db.CompleteAccountDeltaSync(ctx, accountID, newStartToken, used, limit); err != nil {
		return err
	}
	if changed > 0 || (used > 0 && used != acc.StorageUsed) {
		p.broker.Publish(realtime.Event{Type: "files_updated", AccountID: accountID, Detail: "delta_sync"})
	}
	return nil
}

func (p *Provider) RefreshQuotaAsync(accountID int64, force bool) {
	nowUnix := time.Now().Unix()
	if !force {
		if prev, ok := p.lastQuotaUnix.Load(accountID); ok && nowUnix-prev.(int64) < 30 {
			return
		}
	}
	p.lastQuotaUnix.Store(accountID, nowUnix)

	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		srv, err := p.oauth.DriveService(ctx, accountID)
		if err != nil {
			return
		}
		about, err := srv.About.Get().Fields("storageQuota").Context(ctx).Do()
		if err != nil || about.StorageQuota == nil {
			return
		}
		if err := p.db.UpdateAccountQuota(ctx, accountID, about.StorageQuota.Usage, about.StorageQuota.Limit); err == nil {
			p.broker.Publish(realtime.Event{Type: "files_updated", AccountID: accountID, Detail: "quota"})
		}
	}()
}

func (p *Provider) EnsureWebhook(ctx context.Context, accountID int64) error {
	if p.cfg.SyncMode != config.SyncModeWebhook {
		return nil
	}
	acc, err := p.db.GetAccount(ctx, accountID)
	if err != nil {
		return err
	}
	if acc.StartPageToken == "" {
		return nil
	}

	if acc.WebhookChannelID != "" && acc.WebhookExpiresAt != nil && time.Until(*acc.WebhookExpiresAt) > 24*time.Hour {
		return nil
	}

	srv, err := p.oauth.DriveService(ctx, accountID)
	if err != nil {
		return err
	}
	if acc.WebhookChannelID != "" && acc.WebhookResource != "" {
		_ = srv.Channels.Stop(&drive.Channel{Id: acc.WebhookChannelID, ResourceId: acc.WebhookResource}).Context(ctx).Do()
	}

	channelID, err := crypto.RandomHex(16)
	if err != nil {
		return err
	}
	exp := time.Now().UTC().Add(6 * 24 * time.Hour)
	ch, err := srv.Changes.Watch(acc.StartPageToken, &drive.Channel{
		Id:         channelID,
		Type:       "web_hook",
		Address:    fmt.Sprintf("%s/api/webhook/gdrive", p.cfg.BaseURL),
		Token:      p.cfg.WebhookSecret,
		Expiration: exp.UnixMilli(),
	}).Context(ctx).Do()
	if err != nil {
		return err
	}
	return p.db.UpdateAccountWebhook(ctx, accountID, ch.Id, ch.ResourceId, &exp)
}

func (p *Provider) StopWebhook(ctx context.Context, accountID int64) error {
	acc, err := p.db.GetAccount(ctx, accountID)
	if err != nil || acc.WebhookChannelID == "" || acc.WebhookResource == "" {
		return nil
	}
	srv, err := p.oauth.DriveService(ctx, accountID)
	if err != nil {
		return err
	}
	_ = srv.Channels.Stop(&drive.Channel{Id: acc.WebhookChannelID, ResourceId: acc.WebhookResource}).Context(ctx).Do()
	return p.db.UpdateAccountWebhook(ctx, accountID, "", "", nil)
}

func (p *Provider) StartScheduler(ctx context.Context) {
	go p.runMediaDateBackfillLoop(ctx)
	go p.runAutoCleanTrashLoop(ctx)

	if p.cfg.SyncMode == config.SyncModeWebhook {
		log.Printf("[sync] mode=webhook (endpoint: %s/api/webhook/gdrive)", p.cfg.BaseURL)
		go p.runWebhookRenewalLoop(ctx)
		return
	}

	interval := time.Duration(p.cfg.SyncIntervalSeconds) * time.Second
	log.Printf("[sync] mode=poll (interval: %s)", interval)
	go func() {
		runPass := func() {
			accounts, err := p.db.ListAccounts(ctx)
			if err != nil {
				return
			}
			for _, acc := range accounts {
				if acc.Provider != "gdrive" {
					continue
				}
				if acc.StartPageToken == "" {
					if err := p.FullSync(ctx, acc.ID); err != nil {
						log.Printf("[sync] full sync error (account %d): %v", acc.ID, err)
					}
					continue
				}
				if err := p.DeltaSync(ctx, acc.ID); err != nil {
					log.Printf("[sync] poll delta error (account %d): %v", acc.ID, err)
				}
			}
		}
		runPass()
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				runPass()
			}
		}
	}()
}

func (p *Provider) runWebhookRenewalLoop(ctx context.Context) {
	renewAll := func() {
		accounts, err := p.db.ListAccounts(ctx)
		if err != nil {
			return
		}
		for _, acc := range accounts {
			if acc.Provider == "gdrive" && acc.StartPageToken != "" {
				if err := p.EnsureWebhook(ctx, acc.ID); err != nil {
					log.Printf("[sync] webhook ensure error (account %d): %v", acc.ID, err)
				}
			}
		}
	}
	renewAll()
	ticker := time.NewTicker(6 * time.Hour)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			renewAll()
		}
	}
}

func (p *Provider) backfillLockFor(accountID int64) *sync.Mutex {
	val, _ := p.mediaBackfillLock.LoadOrStore(accountID, &sync.Mutex{})
	return val.(*sync.Mutex)
}

func (p *Provider) BackfillMediaDates(ctx context.Context, accountID int64) {
	mu := p.backfillLockFor(accountID)
	if !mu.TryLock() {
		return
	}
	defer mu.Unlock()

	acc, err := p.db.GetAccount(ctx, accountID)
	if err != nil || acc.Provider != "gdrive" || acc.StartPageToken == "" {
		return
	}

	if !acc.MediaDatesSynced {
		srv, err := p.oauth.DriveService(ctx, accountID)
		if err != nil {
			return
		}
		total := 0
		pageToken := ""
		failed := false
		for {
			call := srv.Files.List().
				PageSize(1000).
				Spaces("drive").
				Q("'me' in owners and trashed = false and (mimeType contains 'image/' or mimeType contains 'video/')").
				Fields("nextPageToken, files(id,name,mimeType,modifiedTime,createdTime,imageMediaMetadata(time))").
				Context(ctx)
			if pageToken != "" {
				call = call.PageToken(pageToken)
			}
			res, err := call.Do()
			if err != nil {
				log.Printf("[media-dates] Drive API refresh error (account %d): %v", accountID, err)
				failed = true
				break
			}
			batch := make([]model.FileRecord, 0, len(res.Files))
			for _, df := range res.Files {
				batch = append(batch, mapDriveFile(accountID, df))
			}
			if err := p.db.UpdateMediaDatesBatch(ctx, accountID, batch); err != nil {
				log.Printf("[media-dates] update error (account %d): %v", accountID, err)
				failed = true
				break
			}
			total += len(batch)
			if res.NextPageToken == "" {
				break
			}
			pageToken = res.NextPageToken
		}
		if !failed {
			_ = p.db.MarkAccountMediaDatesSynced(ctx, accountID)
			log.Printf("[media-dates] Drive API metadata refreshed (account %d, %d items)", accountID, total)
			p.broker.Publish(realtime.Event{Type: "files_updated", AccountID: accountID, Detail: "media_dates"})
		}
	}

	client, err := p.oauth.HTTPClientForAccount(ctx, accountID)
	if err != nil {
		return
	}

	var probedTotal, recoveredTotal atomic.Int64
	for {
		if ctx.Err() != nil {
			return
		}
		targets, err := p.db.ListUncheckedMediaFiles(ctx, accountID, 400)
		if err != nil || len(targets) == 0 {
			break
		}

		jobs := make(chan db.MediaProbeTarget, len(targets))
		for _, t := range targets {
			jobs <- t
		}
		close(jobs)

		var batchFailed atomic.Int64
		var wg sync.WaitGroup
		workers := 4
		if len(targets) < workers {
			workers = len(targets)
		}
		for i := 0; i < workers; i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for item := range jobs {
					if ctx.Err() != nil {
						return
					}
					reqCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
					capturedAt, err := ProbeDriveMediaDate(reqCtx, client, item.ID, item.MimeType, item.Name, item.Size)
					cancel()
					if err != nil {
						batchFailed.Add(1)
						continue
					}
					if err := p.db.UpdateMediaCaptureDate(ctx, accountID, item.ID, capturedAt); err != nil {
						batchFailed.Add(1)
						continue
					}
					n := probedTotal.Add(1)
					if capturedAt != nil {
						r := recoveredTotal.Add(1)
						if r%25 == 0 {
							p.broker.Publish(realtime.Event{Type: "files_updated", AccountID: accountID, Detail: "media_dates"})
						}
					}
					_ = n
				}
			}()
		}
		wg.Wait()

		if batchFailed.Load() == int64(len(targets)) {
			break
		}
	}

	if probedTotal.Load() > 0 {
		log.Printf("[media-dates] probed %d headers (account %d, %d original dates recovered)", probedTotal.Load(), accountID, recoveredTotal.Load())
		if recoveredTotal.Load() > 0 {
			p.broker.Publish(realtime.Event{Type: "files_updated", AccountID: accountID, Detail: "media_dates"})
		}
	}
}

func (p *Provider) geoBackfillLockFor(accountID int64) *sync.Mutex {
	val, _ := p.geoBackfillLock.LoadOrStore(accountID, &sync.Mutex{})
	return val.(*sync.Mutex)
}

func (p *Provider) BackfillMediaPlaces(ctx context.Context, accountID int64) {
	mu := p.geoBackfillLockFor(accountID)
	if !mu.TryLock() {
		return
	}
	defer mu.Unlock()

	acc, err := p.db.GetAccount(ctx, accountID)
	if err != nil || acc.Provider != "gdrive" || acc.StartPageToken == "" {
		return
	}

	if !acc.MediaGeoSynced {
		srv, err := p.oauth.DriveService(ctx, accountID)
		if err != nil {
			return
		}
		total := 0
		located := 0
		pageToken := ""
		failed := false
		for {
			call := srv.Files.List().
				PageSize(1000).
				Spaces("drive").
				Q("'me' in owners and trashed = false and (mimeType contains 'image/' or mimeType contains 'video/')").
				Fields("nextPageToken, files(id,name,mimeType,imageMediaMetadata(location))").
				Context(ctx)
			if pageToken != "" {
				call = call.PageToken(pageToken)
			}
			res, err := call.Do()
			if err != nil {
				log.Printf("[media-geo] Drive API refresh error (account %d): %v", accountID, err)
				failed = true
				break
			}
			batch := make([]model.FileRecord, 0, len(res.Files))
			for _, df := range res.Files {
				rec := mapDriveFile(accountID, df)
				if rec.Latitude != nil && rec.Longitude != nil {
					located++
				} else if rec.FileType == "image" {
					rec.MediaGeoChecked = true
				}
				batch = append(batch, rec)
			}
			if err := p.db.UpdateMediaGeoBatch(ctx, accountID, batch); err != nil {
				log.Printf("[media-geo] update error (account %d): %v", accountID, err)
				failed = true
				break
			}
			total += len(batch)
			if res.NextPageToken == "" {
				break
			}
			pageToken = res.NextPageToken
		}
		if !failed {
			_ = p.db.MarkAccountMediaGeoSynced(ctx, accountID)
			log.Printf("[media-geo] Drive GPS refreshed (account %d, %d items, %d geotagged)", accountID, total, located)
			if located > 0 {
				p.broker.Publish(realtime.Event{Type: "files_updated", AccountID: accountID, Detail: "media_geo"})
			}
		}
	}

	client, err := p.oauth.HTTPClientForAccount(ctx, accountID)
	if err == nil {
		var probed, found atomic.Int64
		for {
			if ctx.Err() != nil {
				return
			}
			targets, err := p.db.ListUncheckedGeoMediaFiles(ctx, accountID, 200)
			if err != nil || len(targets) == 0 {
				break
			}
			jobs := make(chan db.MediaProbeTarget, len(targets))
			for _, t := range targets {
				jobs <- t
			}
			close(jobs)

			var batchFailed atomic.Int64
			var wg sync.WaitGroup
			workers := 4
			if len(targets) < workers {
				workers = len(targets)
			}
			for i := 0; i < workers; i++ {
				wg.Add(1)
				go func() {
					defer wg.Done()
					for item := range jobs {
						if ctx.Err() != nil {
							return
						}
						reqCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
						lat, lon, err := ProbeDriveMediaLocation(reqCtx, client, item.ID, item.MimeType, item.Name, item.Size)
						cancel()
						if err != nil {
							batchFailed.Add(1)
							continue
						}
						if err := p.db.UpdateMediaLocation(ctx, accountID, item.ID, lat, lon); err != nil {
							batchFailed.Add(1)
							continue
						}
						probed.Add(1)
						if lat != nil && lon != nil {
							found.Add(1)
						}
					}
				}()
			}
			wg.Wait()
			if batchFailed.Load() == int64(len(targets)) {
				break
			}
		}
		if found.Load() > 0 {
			log.Printf("[media-geo] probed %d headers (account %d, %d GPS found)", probed.Load(), accountID, found.Load())
			p.broker.Publish(realtime.Event{Type: "files_updated", AccountID: accountID, Detail: "media_geo"})
		}
	}

	buckets, err := p.db.ListUngeocodedBuckets(ctx, accountID, 80)
	if err != nil || len(buckets) == 0 {
		return
	}
	resolved := 0
	for _, b := range buckets {
		if ctx.Err() != nil {
			return
		}
		cacheKey := fmt.Sprintf("%.2f,%.2f", b.LatBucket, b.LonBucket)
		var label string
		if cached, ok := p.placeCache.Load(cacheKey); ok {
			label = cached.(string)
		} else {
			reqCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
			name, err := reverseGeocodeBucket(reqCtx, b.LatBucket, b.LonBucket)
			cancel()
			if err != nil {
				continue
			}
			if name == "" {
				name = fmt.Sprintf("%.2f, %.2f", b.LatBucket, b.LonBucket)
			}
			label = name
			p.placeCache.Store(cacheKey, label)
			select {
			case <-ctx.Done():
				return
			case <-time.After(1150 * time.Millisecond):
			}
		}
		if n, err := p.db.UpdatePlaceNameForBucket(ctx, accountID, b.LatBucket, b.LonBucket, label); err == nil && n > 0 {
			resolved += int(n)
		}
	}
	if resolved > 0 {
		log.Printf("[media-geo] resolved place names for %d items (account %d)", resolved, accountID)
		p.broker.Publish(realtime.Event{Type: "files_updated", AccountID: accountID, Detail: "media_places"})
	}
}

func (p *Provider) runMediaDateBackfillLoop(ctx context.Context) {
	runAll := func() {
		accounts, err := p.db.ListAccounts(ctx)
		if err != nil {
			return
		}
		for _, acc := range accounts {
			if ctx.Err() != nil {
				return
			}
			if acc.Provider == "gdrive" && acc.StartPageToken != "" {
				p.BackfillMediaDates(ctx, acc.ID)
				p.BackfillMediaPlaces(ctx, acc.ID)
			}
		}
	}

	select {
	case <-ctx.Done():
		return
	case <-time.After(2 * time.Second):
	}
	runAll()

	ticker := time.NewTicker(2 * time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			runAll()
		}
	}
}

func (p *Provider) runAutoCleanTrashLoop(ctx context.Context) {
	cleanPass := func() {
		accounts, err := p.db.ListAccounts(ctx)
		if err != nil {
			return
		}
		for _, acc := range accounts {
			if ctx.Err() != nil {
				return
			}
			if acc.Provider != "gdrive" || acc.AutoCleanTrashDays <= 0 {
				continue
			}
			ids, err := p.db.ListOldTrashedFileIDs(ctx, acc.ID, acc.AutoCleanTrashDays, 100)
			if err != nil || len(ids) == 0 {
				continue
			}
			removed := 0
			for _, id := range ids {
				if ctx.Err() != nil {
					return
				}
				if err := p.DeleteFile(ctx, acc.ID, id); err == nil {
					removed++
				}
			}
			if removed > 0 {
				log.Printf("[auto-trash] permanently deleted %d items older than %d days (account %d)", removed, acc.AutoCleanTrashDays, acc.ID)
			}
		}
	}

	select {
	case <-ctx.Done():
		return
	case <-time.After(1 * time.Minute):
	}
	cleanPass()

	ticker := time.NewTicker(6 * time.Hour)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			cleanPass()
		}
	}
}
