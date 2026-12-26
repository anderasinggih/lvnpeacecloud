package semantic

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"lvnpeace/backend/internal/config"
	"lvnpeace/backend/internal/crypto"
	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/model"
	"lvnpeace/backend/internal/storage"
)

const (
	defaultGeminiBase   = "https://generativelanguage.googleapis.com/v1beta"
	defaultGeminiEmbed  = "gemini-embedding-001"
	defaultOpenAIEmbed  = "text-embedding-3-small"
	vectorMatchMinScore = 0.34
)

type StatusReport struct {
	Configured    bool   `json:"configured"`
	Indexing      bool   `json:"indexing"`
	TotalFiles    int    `json:"totalFiles"`
	IndexedFiles  int    `json:"indexedFiles"`
	VisualIndexed int    `json:"visualIndexed"`
	StatusMessage string `json:"statusMessage,omitempty"`
	LastError     string `json:"lastError,omitempty"`
}

var retryInRe = regexp.MustCompile(`(?i)retry in\s+([0-9]+(?:\.[0-9]+)?)s`)

type apiHTTPError struct {
	StatusCode int
	Message    string
	RetryAfter time.Duration
	DailyQuota bool
}

func (e *apiHTTPError) Error() string {
	return e.Message
}

func parseRetrySeconds(s string) time.Duration {
	s = strings.TrimSpace(strings.TrimSuffix(strings.ToLower(s), "s"))
	if s == "" {
		return 0
	}
	if sec, err := strconv.ParseFloat(s, 64); err == nil && sec > 0 {
		return time.Duration(sec*1000) * time.Millisecond
	}
	return 0
}

func parseAPIError(statusCode int, raw []byte, retryHeader string) *apiHTTPError {
	rawText := strings.TrimSpace(string(raw))
	lowerRaw := strings.ToLower(rawText)
	out := &apiHTTPError{
		StatusCode: statusCode,
		RetryAfter: parseRetrySeconds(retryHeader),
		DailyQuota: strings.Contains(lowerRaw, "perday") ||
			strings.Contains(lowerRaw, "per_day") ||
			strings.Contains(lowerRaw, "requests_per_day") ||
			strings.Contains(lowerRaw, "daily limit"),
	}

	var parsed struct {
		Error struct {
			Message string `json:"message"`
			Details []struct {
				RetryDelay string `json:"retryDelay"`
			} `json:"details"`
		} `json:"error"`
	}
	if json.Unmarshal(raw, &parsed) == nil {
		for _, d := range parsed.Error.Details {
			if dur := parseRetrySeconds(d.RetryDelay); dur > out.RetryAfter {
				out.RetryAfter = dur
			}
		}
		if out.RetryAfter == 0 {
			if m := retryInRe.FindStringSubmatch(parsed.Error.Message); len(m) == 2 {
				out.RetryAfter = parseRetrySeconds(m[1])
			}
		}
	}
	if out.RetryAfter == 0 {
		if m := retryInRe.FindStringSubmatch(rawText); len(m) == 2 {
			out.RetryAfter = parseRetrySeconds(m[1])
		}
	}

	switch {
	case statusCode == http.StatusTooManyRequests && out.DailyQuota:
		out.Message = "Daily API quota reached. Progress saved — resume tomorrow."
	case statusCode == http.StatusTooManyRequests:
		out.Message = "API rate limit reached. Progress saved — tap Update Index in a minute."
	case statusCode == http.StatusUnauthorized || statusCode == http.StatusForbidden:
		out.Message = "API key rejected or lacks permission. Check Settings."
	case parsed.Error.Message != "":
		msg := strings.TrimSpace(strings.Split(parsed.Error.Message, "\n")[0])
		if len(msg) > 140 {
			msg = msg[:137] + "..."
		}
		out.Message = msg
	default:
		out.Message = fmt.Sprintf("Embedding request failed (HTTP %d).", statusCode)
	}
	return out
}

type SearchRequest struct {
	AccountID        int64
	Query            string
	FileType         string
	Limit            int
	IncludeProtected bool
	ScopeRootID      string
}

type cachedQueryVec struct {
	vec       []float64
	expiresAt time.Time
}

type Service struct {
	db       *db.DB
	provider storage.Provider
	encKey   []byte
	http     *http.Client

	mu        sync.Mutex
	indexing  map[int64]bool
	statusMsg map[int64]string
	lastErr   map[int64]string
	qCache    map[string]cachedQueryVec
}

func NewService(cfg config.Config, database *db.DB, provider storage.Provider) *Service {
	return &Service{
		db:        database,
		provider:  provider,
		encKey:    crypto.DeriveKey(cfg.TokenEncryptionKey),
		http:      &http.Client{Timeout: 45 * time.Second},
		indexing:  make(map[int64]bool),
		statusMsg: make(map[int64]string),
		lastErr:   make(map[int64]string),
		qCache:    make(map[string]cachedQueryVec),
	}
}

func (s *Service) setStatusMsg(accountID int64, msg string) {
	s.mu.Lock()
	s.statusMsg[accountID] = msg
	s.mu.Unlock()
}

func (s *Service) loadAICredentials(ctx context.Context) (apiKey, endpoint, chatModel string, ok bool) {
	cfg, err := s.db.GetOrganizerConfig(ctx)
	if err != nil || len(cfg.EncryptedAPIKey) == 0 {
		return "", "", "", false
	}
	raw, err := crypto.Decrypt(s.encKey, cfg.EncryptedAPIKey)
	if err != nil || strings.TrimSpace(string(raw)) == "" {
		return "", "", "", false
	}
	return strings.TrimSpace(string(raw)), strings.TrimRight(strings.TrimSpace(cfg.Endpoint), "/"), strings.TrimSpace(cfg.Model), true
}

func isGeminiEndpoint(endpoint string) bool {
	return endpoint == "" || strings.Contains(endpoint, "generativelanguage.googleapis.com")
}

func (s *Service) Status(ctx context.Context, accountID int64) (StatusReport, error) {
	_, _, _, configured := s.loadAICredentials(ctx)
	stats, err := s.db.GetSemanticIndexStats(ctx, accountID)
	if err != nil {
		return StatusReport{}, err
	}
	s.mu.Lock()
	running := s.indexing[accountID]
	statusMsg := s.statusMsg[accountID]
	lastErr := s.lastErr[accountID]
	s.mu.Unlock()
	return StatusReport{
		Configured:    configured,
		Indexing:      running,
		TotalFiles:    stats.TotalFiles,
		IndexedFiles:  stats.IndexedFiles,
		VisualIndexed: stats.VisualIndexed,
		StatusMessage: statusMsg,
		LastError:     lastErr,
	}, nil
}

func (s *Service) Clear(ctx context.Context, accountID int64) error {
	return s.db.ClearSemanticIndex(ctx, accountID)
}

func (s *Service) Search(ctx context.Context, req SearchRequest) ([]model.FileRecord, string, error) {
	trimmed := strings.TrimSpace(req.Query)
	if trimmed == "" {
		return []model.FileRecord{}, "empty", nil
	}
	limit := req.Limit
	if limit <= 0 || limit > 200 {
		limit = 80
	}

	intent := ParseQueryIntent(trimmed, time.Now().UTC())
	effectiveType := req.FileType
	if (effectiveType == "" || effectiveType == "all") && intent.FileType != "" {
		effectiveType = intent.FileType
	}

	params := db.SmartSearchParams{
		AccountID:        req.AccountID,
		Keywords:         intent.Keywords,
		FileType:         effectiveType,
		StarredOnly:      intent.StarredOnly,
		ScreenshotOnly:   intent.ScreenshotOnly,
		DateFrom:         intent.DateFrom,
		DateTo:           intent.DateTo,
		Limit:            limit,
		IncludeProtected: req.IncludeProtected,
		ScopeRootID:      req.ScopeRootID,
	}

	lexical, err := s.db.SmartSearchFiles(ctx, params)
	if err != nil {
		return nil, "smart", err
	}

	apiKey, endpoint, _, configured := s.loadAICredentials(ctx)
	if !configured || len(trimmed) < 2 {
		return lexical, "smart", nil
	}

	vecRows, err := s.db.LoadSemanticVectors(ctx, params)
	if err != nil || len(vecRows) == 0 {
		return lexical, "smart", nil
	}

	qVec, err := s.embedQueryCached(ctx, endpoint, apiKey, trimmed)
	if err != nil || len(qVec) == 0 {
		return lexical, "smart", nil
	}

	type scored struct {
		id    string
		score float64
	}
	hits := make([]scored, 0, 64)
	for _, row := range vecRows {
		if row.EmbedDim != len(qVec) {
			continue
		}
		sc := CosineInt8(qVec, row.Embedding, row.EmbedScale)
		if sc >= vectorMatchMinScore {
			hits = append(hits, scored{id: row.FileID, score: sc})
		}
	}
	if len(hits) == 0 {
		return lexical, "smart", nil
	}
	sort.Slice(hits, func(i, j int) bool {
		return hits[i].score > hits[j].score
	})
	if len(hits) > limit {
		hits = hits[:limit]
	}

	lexIDs := make([]string, len(lexical))
	byID := make(map[string]model.FileRecord, len(lexical))
	for i, f := range lexical {
		lexIDs[i] = f.ID
		byID[f.ID] = f
	}
	vecIDs := make([]string, len(hits))
	missing := make([]string, 0)
	for i, h := range hits {
		vecIDs[i] = h.id
		if _, ok := byID[h.id]; !ok {
			missing = append(missing, h.id)
		}
	}

	fusedIDs := FuseRRF(lexIDs, vecIDs, 60, limit)
	if len(missing) > 0 {
		extra, err := s.db.GetFilesByIDs(ctx, req.AccountID, missing)
		if err == nil {
			for _, f := range extra {
				byID[f.ID] = f
			}
		}
	}

	out := make([]model.FileRecord, 0, len(fusedIDs))
	for _, id := range fusedIDs {
		if f, ok := byID[id]; ok {
			out = append(out, f)
		}
	}
	return out, "semantic", nil
}

func (s *Service) StartReindex(accountID int64, includeVisual bool) bool {
	s.mu.Lock()
	if s.indexing[accountID] {
		s.mu.Unlock()
		return false
	}
	s.indexing[accountID] = true
	s.statusMsg[accountID] = ""
	s.lastErr[accountID] = ""
	s.mu.Unlock()

	go func() {
		defer func() {
			s.mu.Lock()
			s.indexing[accountID] = false
			s.statusMsg[accountID] = ""
			s.mu.Unlock()
		}()
		ctx, cancel := context.WithTimeout(context.Background(), 90*time.Minute)
		defer cancel()
		if err := s.runReindex(ctx, accountID, includeVisual); err != nil {
			log.Printf("[semantic] index error (account %d): %v", accountID, err)
			s.mu.Lock()
			s.lastErr[accountID] = err.Error()
			s.mu.Unlock()
		}
	}()
	return true
}

func buildMetadataDocument(c db.SemanticCandidate) string {
	var parts []string
	parts = append(parts, c.File.Name)
	if c.File.ParentName != "" {
		parts = append(parts, "folder: "+c.File.ParentName)
	}
	parts = append(parts, "type: "+c.File.FileType)
	ts := c.File.CreatedTime
	if ts == nil {
		ts = c.File.ModifiedTime
	}
	if ts != nil {
		parts = append(parts, "date: "+ts.Format("2006-01-02 January"))
	}
	if c.File.PlaceName != "" {
		parts = append(parts, "place: "+c.File.PlaceName)
	}
	if c.TagNames != "" {
		parts = append(parts, "tags: "+c.TagNames)
	}
	if c.PersonNames != "" {
		parts = append(parts, "people: "+c.PersonNames)
	}
	if c.OCRSnippet != "" {
		parts = append(parts, "text: "+c.OCRSnippet)
	}
	return strings.Join(parts, " | ")
}

func hashText(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:12])
}

func (s *Service) runReindex(ctx context.Context, accountID int64, includeVisual bool) error {
	apiKey, endpoint, chatModel, ok := s.loadAICredentials(ctx)
	if !ok {
		return errors.New("API key is not configured in Settings")
	}
	candidates, err := s.db.ListSemanticCandidates(ctx, accountID)
	if err != nil {
		return err
	}

	type workItem struct {
		cand       db.SemanticCandidate
		baseDoc    string
		sourceHash string
		needVisual bool
	}
	pending := make([]workItem, 0)
	for _, c := range candidates {
		baseDoc := buildMetadataDocument(c)
		h := hashText(baseDoc)
		needVisual := includeVisual && c.File.FileType == "image" && !c.VisualDone
		if c.SourceHash == h && !needVisual {
			continue
		}
		pending = append(pending, workItem{
			cand:       c,
			baseDoc:    baseDoc,
			sourceHash: h,
			needVisual: needVisual,
		})
	}
	if len(pending) == 0 {
		return nil
	}

	const batchSize = 25
	paced := false
	for start := 0; start < len(pending); start += batchSize {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		end := start + batchSize
		if end > len(pending) {
			end = len(pending)
		}
		chunk := pending[start:end]

		docs := make([]string, len(chunk))
		visualFlags := make([]bool, len(chunk))
		for i, item := range chunk {
			doc := item.baseDoc
			if item.needVisual {
				if caption := s.describeThumbnail(ctx, accountID, item.cand.File.ID, endpoint, chatModel, apiKey); caption != "" {
					doc = doc + " | visual: " + caption
					visualFlags[i] = true
				}
			}
			docs[i] = doc
		}

		vecs, err := s.embedBatchWithRetry(ctx, accountID, endpoint, apiKey, docs, &paced)
		if err != nil {
			return err
		}
		for i, item := range chunk {
			if i >= len(vecs) || len(vecs[i]) == 0 {
				continue
			}
			qBytes, scale := QuantizeInt8(vecs[i])
			if err := s.db.UpsertSemanticEntry(
				ctx,
				accountID,
				item.cand.File.ID,
				docs[i],
				qBytes,
				len(vecs[i]),
				scale,
				item.sourceHash,
				item.cand.VisualDone || visualFlags[i],
			); err != nil {
				return err
			}
		}

		if paced && end < len(pending) {
			s.setStatusMsg(accountID, "Pacing for API rate limit...")
			if !sleepCtx(ctx, 20*time.Second) {
				return ctx.Err()
			}
			s.setStatusMsg(accountID, "")
		}
	}
	return nil
}

func sleepCtx(ctx context.Context, d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

func (s *Service) embedBatchWithRetry(ctx context.Context, accountID int64, endpoint, apiKey string, texts []string, paced *bool) ([][]float64, error) {
	const maxAttempts = 6
	var lastErr error
	for attempt := 0; attempt < maxAttempts; attempt++ {
		vecs, err := s.embedBatch(ctx, endpoint, apiKey, texts)
		if err == nil {
			s.setStatusMsg(accountID, "")
			return vecs, nil
		}
		lastErr = err
		var apiErr *apiHTTPError
		if !errors.As(err, &apiErr) || apiErr.DailyQuota || (apiErr.StatusCode != http.StatusTooManyRequests && apiErr.StatusCode != http.StatusServiceUnavailable) {
			return nil, err
		}
		if paced != nil {
			*paced = true
		}
		wait := apiErr.RetryAfter + 2*time.Second
		if apiErr.RetryAfter == 0 {
			wait = time.Duration(25*(attempt+1)) * time.Second
		}
		if wait < 15*time.Second {
			wait = 15 * time.Second
		}
		if wait > 95*time.Second {
			wait = 95 * time.Second
		}
		s.setStatusMsg(accountID, fmt.Sprintf("Rate limit — auto-resuming in %ds...", int(wait.Seconds())))
		if !sleepCtx(ctx, wait) {
			return nil, ctx.Err()
		}
		s.setStatusMsg(accountID, "")
	}
	return nil, lastErr
}

func (s *Service) embedQueryCached(ctx context.Context, endpoint, apiKey, query string) ([]float64, error) {
	key := endpoint + "|" + strings.ToLower(strings.TrimSpace(query))
	now := time.Now()
	s.mu.Lock()
	if hit, ok := s.qCache[key]; ok && now.Before(hit.expiresAt) {
		s.mu.Unlock()
		return hit.vec, nil
	}
	s.mu.Unlock()

	vecs, err := s.embedBatch(ctx, endpoint, apiKey, []string{query})
	if err != nil || len(vecs) == 0 || len(vecs[0]) == 0 {
		return nil, err
	}
	norm := NormalizeVector(vecs[0])

	s.mu.Lock()
	if len(s.qCache) > 128 {
		for k, v := range s.qCache {
			if now.After(v.expiresAt) {
				delete(s.qCache, k)
			}
		}
	}
	s.qCache[key] = cachedQueryVec{vec: norm, expiresAt: now.Add(10 * time.Minute)}
	s.mu.Unlock()
	return norm, nil
}

func (s *Service) embedBatch(ctx context.Context, endpoint, apiKey string, texts []string) ([][]float64, error) {
	if isGeminiEndpoint(endpoint) {
		return s.embedGemini(ctx, endpoint, apiKey, texts)
	}
	return s.embedOpenAICompat(ctx, endpoint, apiKey, texts)
}

func (s *Service) embedGemini(ctx context.Context, endpoint, apiKey string, texts []string) ([][]float64, error) {
	base := endpoint
	if base == "" {
		base = defaultGeminiBase
	}
	reqs := make([]map[string]any, len(texts))
	for i, t := range texts {
		reqs[i] = map[string]any{
			"model": "models/" + defaultGeminiEmbed,
			"content": map[string]any{
				"parts": []map[string]string{{"text": t}},
			},
			"outputDimensionality": 768,
		}
	}
	body, _ := json.Marshal(map[string]any{"requests": reqs})
	u := fmt.Sprintf("%s/models/%s:batchEmbedContents", strings.TrimRight(base, "/"), defaultGeminiEmbed)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-goog-api-key", apiKey)

	resp, err := s.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if resp.StatusCode >= 400 {
		return nil, parseAPIError(resp.StatusCode, raw, resp.Header.Get("Retry-After"))
	}
	var out struct {
		Embeddings []struct {
			Values []float64 `json:"values"`
		} `json:"embeddings"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	res := make([][]float64, len(out.Embeddings))
	for i, e := range out.Embeddings {
		res[i] = e.Values
	}
	return res, nil
}

func (s *Service) embedOpenAICompat(ctx context.Context, endpoint, apiKey string, texts []string) ([][]float64, error) {
	base := strings.TrimRight(endpoint, "/")
	base = strings.TrimSuffix(base, "/chat/completions")
	u := base + "/embeddings"

	body, _ := json.Marshal(map[string]any{
		"model": defaultOpenAIEmbed,
		"input": texts,
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+apiKey)

	resp, err := s.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if resp.StatusCode >= 400 {
		return nil, parseAPIError(resp.StatusCode, raw, resp.Header.Get("Retry-After"))
	}
	var out struct {
		Data []struct {
			Index     int       `json:"index"`
			Embedding []float64 `json:"embedding"`
		} `json:"data"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	res := make([][]float64, len(texts))
	for _, d := range out.Data {
		if d.Index >= 0 && d.Index < len(res) {
			res[d.Index] = d.Embedding
		}
	}
	return res, nil
}

func (s *Service) describeThumbnail(ctx context.Context, accountID int64, fileID, endpoint, chatModel, apiKey string) string {
	if !isGeminiEndpoint(endpoint) {
		return ""
	}
	thumbPath, ct, err := s.provider.FetchThumbnail(ctx, accountID, fileID, "sm")
	if err != nil || thumbPath == "" {
		return ""
	}
	imgBytes, err := os.ReadFile(thumbPath)
	if err != nil || len(imgBytes) == 0 || len(imgBytes) > 512*1024 {
		return ""
	}
	if ct == "" {
		ct = "image/jpeg"
	}
	modelName := chatModel
	if modelName == "" {
		modelName = "gemini-2.5-flash"
	}
	base := endpoint
	if base == "" {
		base = defaultGeminiBase
	}
	body, _ := json.Marshal(map[string]any{
		"contents": []map[string]any{
			{
				"role": "user",
				"parts": []any{
					map[string]string{
						"text": "Describe this photo in 10 to 18 concise searchable keywords in Indonesian and English (objects, scene, mood, text if receipt/document). Plain text only.",
					},
					map[string]any{
						"inlineData": map[string]string{
							"mimeType": ct,
							"data":     base64.StdEncoding.EncodeToString(imgBytes),
						},
					},
				},
			},
		},
		"generationConfig": map[string]any{
			"temperature":     0.1,
			"maxOutputTokens": 64,
		},
	})
	u := fmt.Sprintf("%s/models/%s:generateContent", strings.TrimRight(base, "/"), modelName)
	reqCtx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, u, bytes.NewReader(body))
	if err != nil {
		return ""
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-goog-api-key", apiKey)
	resp, err := s.http.Do(req)
	if err != nil {
		return ""
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return ""
	}
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 256*1024))
	var out struct {
		Candidates []struct {
			Content struct {
				Parts []struct {
					Text string `json:"text"`
				} `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
	}
	if err := json.Unmarshal(raw, &out); err != nil || len(out.Candidates) == 0 || len(out.Candidates[0].Content.Parts) == 0 {
		return ""
	}
	return strings.TrimSpace(strings.ReplaceAll(out.Candidates[0].Content.Parts[0].Text, "\n", " "))
}
