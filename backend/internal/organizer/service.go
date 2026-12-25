package organizer

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"

	"lvnpeace/backend/internal/config"
	"lvnpeace/backend/internal/crypto"
	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/model"
	"lvnpeace/backend/internal/realtime"
	"lvnpeace/backend/internal/storage"
)

const (
	defaultGeminiBase = "https://generativelanguage.googleapis.com/v1beta"
	maxItemsToScan    = 250
)

type PublicConfig struct {
	Configured bool   `json:"configured"`
	Model      string `json:"model"`
	Endpoint   string `json:"endpoint"`
}

type PlannedMove struct {
	FileID       string `json:"fileId"`
	FileName     string `json:"fileName"`
	FileType     string `json:"fileType"`
	TargetFolder string `json:"targetFolder"`
	Reason       string `json:"reason,omitempty"`
}

type PlanResult struct {
	FolderID      string        `json:"folderId"`
	FolderName    string        `json:"folderName"`
	TotalScanned  int           `json:"totalScanned"`
	CreateFolders []string      `json:"createFolders"`
	Moves         []PlannedMove `json:"moves"`
}

type ApplyMove struct {
	FileID       string `json:"fileId"`
	TargetFolder string `json:"targetFolder"`
}

type ApplyResult struct {
	CreatedFolders int    `json:"createdFolders"`
	Moved          int    `json:"moved"`
	Failed         int    `json:"failed"`
	LastError      string `json:"lastError,omitempty"`
}

type Service struct {
	db       *db.DB
	provider storage.Provider
	broker   *realtime.Broker
	encKey   []byte
	http     *http.Client
}

func NewService(cfg config.Config, database *db.DB, provider storage.Provider, broker *realtime.Broker) *Service {
	return &Service{
		db:       database,
		provider: provider,
		broker:   broker,
		encKey:   crypto.DeriveKey(cfg.TokenEncryptionKey),
		http:     &http.Client{Timeout: 60 * time.Second},
	}
}

func (s *Service) GetConfig(ctx context.Context) (PublicConfig, error) {
	c, err := s.db.GetOrganizerConfig(ctx)
	if errors.Is(err, db.ErrNotFound) {
		return PublicConfig{Configured: false}, nil
	}
	if err != nil {
		return PublicConfig{}, err
	}
	return PublicConfig{
		Configured: len(c.EncryptedAPIKey) > 0 && strings.TrimSpace(c.Model) != "",
		Model:      c.Model,
		Endpoint:   c.Endpoint,
	}, nil
}

func (s *Service) SaveConfig(ctx context.Context, apiKey, modelName, endpoint string) (PublicConfig, error) {
	modelName = strings.TrimSpace(modelName)
	endpoint = strings.TrimRight(strings.TrimSpace(endpoint), "/")
	apiKey = strings.TrimSpace(apiKey)

	if modelName == "" {
		return PublicConfig{}, errors.New("model name is required")
	}
	if endpoint != "" {
		u, err := url.Parse(endpoint)
		if err != nil || u.Scheme != "https" || u.Host == "" {
			return PublicConfig{}, errors.New("endpoint must be a valid https URL")
		}
		h := strings.ToLower(u.Hostname())
		if h == "localhost" || strings.HasSuffix(h, ".local") || strings.HasSuffix(h, ".internal") {
			return PublicConfig{}, errors.New("endpoint cannot target a local or private host")
		}
		if ip := net.ParseIP(h); ip != nil {
			if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() {
				return PublicConfig{}, errors.New("endpoint cannot target a private IP address")
			}
		}
	}

	var encKey []byte
	if apiKey != "" {
		var err error
		encKey, err = crypto.Encrypt(s.encKey, []byte(apiKey))
		if err != nil {
			return PublicConfig{}, err
		}
	} else {
		existing, err := s.db.GetOrganizerConfig(ctx)
		if err != nil || len(existing.EncryptedAPIKey) == 0 {
			return PublicConfig{}, errors.New("API key is required")
		}
		encKey = existing.EncryptedAPIKey
	}

	if err := s.db.UpsertOrganizerConfig(ctx, encKey, modelName, endpoint); err != nil {
		return PublicConfig{}, err
	}
	return PublicConfig{Configured: true, Model: modelName, Endpoint: endpoint}, nil
}

func (s *Service) ClearConfig(ctx context.Context) error {
	return s.db.DeleteOrganizerConfig(ctx)
}

func sanitizeFolderName(name string) string {
	s := strings.TrimSpace(name)
	s = strings.ReplaceAll(s, "\\", "-")
	s = strings.ReplaceAll(s, "/", "-")
	s = strings.Trim(s, ". ")
	if len(s) > 64 {
		s = strings.TrimSpace(s[:64])
	}
	return s
}

func (s *Service) resolveFolder(ctx context.Context, accountID int64, folderID string) (string, string, error) {
	acc, err := s.db.GetAccount(ctx, accountID)
	if err != nil {
		return "", "", err
	}
	if folderID == "" || folderID == "root" || folderID == acc.RootFolderID {
		return acc.RootFolderID, "My Drive", nil
	}
	f, err := s.db.GetFile(ctx, accountID, folderID)
	if err != nil {
		return "", "", err
	}
	if !f.IsFolder {
		return "", "", errors.New("target must be a folder")
	}
	return f.ID, f.Name, nil
}

func (s *Service) Plan(ctx context.Context, accountID int64, folderID, instruction string) (*PlanResult, error) {
	cfg, err := s.db.GetOrganizerConfig(ctx)
	if errors.Is(err, db.ErrNotFound) || len(cfg.EncryptedAPIKey) == 0 || strings.TrimSpace(cfg.Model) == "" {
		return nil, errors.New("organize is not configured in Settings")
	}
	if err != nil {
		return nil, err
	}
	apiKeyBytes, err := crypto.Decrypt(s.encKey, cfg.EncryptedAPIKey)
	if err != nil {
		return nil, errors.New("failed to decrypt API key")
	}
	apiKey := string(apiKeyBytes)

	resolvedID, folderName, err := s.resolveFolder(ctx, accountID, folderID)
	if err != nil {
		return nil, err
	}

	acc, err := s.db.GetAccount(ctx, accountID)
	if err != nil {
		return nil, err
	}
	children, err := s.db.ListFiles(ctx, db.ListFilesParams{
		AccountID:        accountID,
		ParentID:         resolvedID,
		RootID:           acc.RootFolderID,
		Section:          "drive",
		Limit:            maxItemsToScan,
		IncludeProtected: false,
	})
	if err != nil {
		return nil, err
	}

	existingFolders := make(map[string]string)
	movableByID := make(map[string]model.FileRecord)

	type itemMeta struct {
		ID       string `json:"id"`
		Name     string `json:"name"`
		Type     string `json:"type"`
		Size     int64  `json:"size"`
		Modified string `json:"modified,omitempty"`
	}
	itemsForModel := make([]itemMeta, 0)
	folderNames := make([]string, 0)

	for _, f := range children {
		if f.Protected || f.Trashed || !f.OwnedByMe {
			continue
		}
		if f.IsFolder {
			existingFolders[strings.ToLower(f.Name)] = f.Name
			folderNames = append(folderNames, f.Name)
			continue
		}
		if !f.CanMove {
			continue
		}
		movableByID[f.ID] = f
		mod := ""
		if f.ModifiedTime != nil {
			mod = f.ModifiedTime.Format("2006-01-02")
		}
		itemsForModel = append(itemsForModel, itemMeta{
			ID:       f.ID,
			Name:     f.Name,
			Type:     f.FileType,
			Size:     f.Size,
			Modified: mod,
		})
	}

	if len(itemsForModel) == 0 {
		return &PlanResult{
			FolderID:      resolvedID,
			FolderName:    folderName,
			TotalScanned:  0,
			CreateFolders: []string{},
			Moves:         []PlannedMove{},
		}, nil
	}

	payloadJSON, _ := json.Marshal(map[string]any{
		"folder":          folderName,
		"existingFolders": folderNames,
		"files":           itemsForModel,
		"instruction":     strings.TrimSpace(instruction),
	})

	systemPrompt := `You organize loose files inside a single cloud folder into clean subfolders.
Rules:
1. Prefer reusing names from "existingFolders" whenever a file clearly fits one.
2. Create concise, clean top-level subfolder names (1-3 words, no slashes) when needed.
3. ONLY return moves for files that clearly belong in a subfolder. Leave files out if they should stay in place.
4. NEVER suggest deleting, renaming, or modifying files.
5. Respond ONLY with valid JSON matching: {"moves":[{"fileId":"...","targetFolder":"...","reason":"short reason"}]}`

	rawText, err := s.callModel(ctx, cfg.Endpoint, cfg.Model, apiKey, systemPrompt, string(payloadJSON))
	if err != nil {
		return nil, err
	}

	rawMoves, err := parseModelMoves(rawText)
	if err != nil {
		return nil, fmt.Errorf("invalid model response: %w", err)
	}

	seenFile := make(map[string]bool)
	newFolderSet := make(map[string]string)
	validMoves := make([]PlannedMove, 0, len(rawMoves))

	for _, m := range rawMoves {
		rec, ok := movableByID[m.FileID]
		if !ok || seenFile[m.FileID] {
			continue
		}
		target := sanitizeFolderName(m.TargetFolder)
		if target == "" {
			continue
		}
		lower := strings.ToLower(target)
		if canonical, exists := existingFolders[lower]; exists {
			target = canonical
		} else if canonical, planned := newFolderSet[lower]; planned {
			target = canonical
		} else {
			newFolderSet[lower] = target
		}

		seenFile[m.FileID] = true
		reason := strings.TrimSpace(m.Reason)
		if len(reason) > 80 {
			reason = reason[:80]
		}
		validMoves = append(validMoves, PlannedMove{
			FileID:       rec.ID,
			FileName:     rec.Name,
			FileType:     rec.FileType,
			TargetFolder: target,
			Reason:       reason,
		})
	}

	createFolders := make([]string, 0, len(newFolderSet))
	for _, name := range newFolderSet {
		createFolders = append(createFolders, name)
	}
	sort.Strings(createFolders)

	return &PlanResult{
		FolderID:      resolvedID,
		FolderName:    folderName,
		TotalScanned:  len(itemsForModel),
		CreateFolders: createFolders,
		Moves:         validMoves,
	}, nil
}

func (s *Service) Apply(ctx context.Context, accountID int64, folderID string, moves []ApplyMove) (*ApplyResult, error) {
	resolvedID, _, err := s.resolveFolder(ctx, accountID, folderID)
	if err != nil {
		return nil, err
	}
	acc, err := s.db.GetAccount(ctx, accountID)
	if err != nil {
		return nil, err
	}
	children, err := s.db.ListFiles(ctx, db.ListFilesParams{
		AccountID:        accountID,
		ParentID:         resolvedID,
		RootID:           acc.RootFolderID,
		Section:          "drive",
		Limit:            2000,
		IncludeProtected: false,
	})
	if err != nil {
		return nil, err
	}

	folderByLower := make(map[string]string)
	validFiles := make(map[string]bool)
	for _, f := range children {
		if f.Protected || f.Trashed || !f.OwnedByMe {
			continue
		}
		if f.IsFolder {
			folderByLower[strings.ToLower(f.Name)] = f.ID
		} else if f.CanMove {
			validFiles[f.ID] = true
		}
	}

	res := &ApplyResult{}
	for _, m := range moves {
		if !validFiles[m.FileID] {
			continue
		}
		targetName := sanitizeFolderName(m.TargetFolder)
		if targetName == "" {
			continue
		}
		lower := strings.ToLower(targetName)
		destFolderID, exists := folderByLower[lower]
		if !exists {
			created, err := s.provider.CreateFolder(ctx, accountID, resolvedID, targetName)
			if err != nil {
				res.Failed++
				res.LastError = err.Error()
				continue
			}
			destFolderID = created.ID
			folderByLower[lower] = destFolderID
			res.CreatedFolders++
		}

		if _, err := s.provider.UpdateFile(ctx, accountID, m.FileID, storage.UpdatePatch{ParentID: &destFolderID}); err != nil {
			res.Failed++
			res.LastError = err.Error()
			continue
		}
		res.Moved++
	}

	if res.CreatedFolders > 0 || res.Moved > 0 {
		s.broker.Publish(realtime.Event{Type: "files_updated", AccountID: accountID, Detail: "organize"})
	}
	return res, nil
}

func (s *Service) callModel(ctx context.Context, endpoint, modelName, apiKey, systemPrompt, userPrompt string) (string, error) {
	if endpoint == "" || strings.Contains(endpoint, "generativelanguage.googleapis.com") {
		return s.callGemini(ctx, endpoint, modelName, apiKey, systemPrompt, userPrompt)
	}
	return s.callOpenAICompat(ctx, endpoint, modelName, apiKey, systemPrompt, userPrompt)
}

func (s *Service) callGemini(ctx context.Context, endpoint, modelName, apiKey, systemPrompt, userPrompt string) (string, error) {
	base := endpoint
	if base == "" {
		base = defaultGeminiBase
	}
	u := fmt.Sprintf("%s/models/%s:generateContent", strings.TrimRight(base, "/"), url.PathEscape(modelName))

	body, _ := json.Marshal(map[string]any{
		"systemInstruction": map[string]any{
			"parts": []map[string]string{{"text": systemPrompt}},
		},
		"contents": []map[string]any{
			{
				"role":  "user",
				"parts": []map[string]string{{"text": userPrompt}},
			},
		},
		"generationConfig": map[string]any{
			"temperature":      0.2,
			"responseMimeType": "application/json",
		},
	})

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u, bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-goog-api-key", apiKey)

	resp, err := s.http.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if resp.StatusCode >= 400 {
		return "", fmt.Errorf("model error (%d): %s", resp.StatusCode, extractAPIError(raw))
	}

	var out struct {
		Candidates []struct {
			Content struct {
				Parts []struct {
					Text string `json:"text"`
				} `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return "", err
	}
	if len(out.Candidates) == 0 || len(out.Candidates[0].Content.Parts) == 0 {
		return "", errors.New("empty model response")
	}
	return out.Candidates[0].Content.Parts[0].Text, nil
}

func (s *Service) callOpenAICompat(ctx context.Context, endpoint, modelName, apiKey, systemPrompt, userPrompt string) (string, error) {
	u := strings.TrimRight(endpoint, "/")
	if !strings.HasSuffix(u, "/chat/completions") {
		u += "/chat/completions"
	}

	body, _ := json.Marshal(map[string]any{
		"model":       modelName,
		"temperature": 0.2,
		"messages": []map[string]string{
			{"role": "system", "content": systemPrompt},
			{"role": "user", "content": userPrompt},
		},
		"response_format": map[string]string{"type": "json_object"},
	})

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u, bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+apiKey)

	resp, err := s.http.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if resp.StatusCode >= 400 {
		return "", fmt.Errorf("model error (%d): %s", resp.StatusCode, extractAPIError(raw))
	}

	var out struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return "", err
	}
	if len(out.Choices) == 0 {
		return "", errors.New("empty model response")
	}
	return out.Choices[0].Message.Content, nil
}

type rawModelMove struct {
	FileID       string `json:"fileId"`
	TargetFolder string `json:"targetFolder"`
	Reason       string `json:"reason"`
}

func parseModelMoves(raw string) ([]rawModelMove, error) {
	clean := strings.TrimSpace(raw)
	if strings.HasPrefix(clean, "```") {
		clean = strings.TrimPrefix(clean, "```json")
		clean = strings.TrimPrefix(clean, "```")
		if idx := strings.LastIndex(clean, "```"); idx >= 0 {
			clean = clean[:idx]
		}
		clean = strings.TrimSpace(clean)
	}
	if start := strings.IndexByte(clean, '{'); start > 0 {
		if end := strings.LastIndexByte(clean, '}'); end > start {
			clean = clean[start : end+1]
		}
	}
	var parsed struct {
		Moves []rawModelMove `json:"moves"`
	}
	if err := json.Unmarshal([]byte(clean), &parsed); err != nil {
		return nil, err
	}
	return parsed.Moves, nil
}

func extractAPIError(raw []byte) string {
	var parsed struct {
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if json.Unmarshal(raw, &parsed) == nil && parsed.Error.Message != "" {
		return parsed.Error.Message
	}
	s := strings.TrimSpace(string(raw))
	if len(s) > 160 {
		s = s[:160]
	}
	return s
}
