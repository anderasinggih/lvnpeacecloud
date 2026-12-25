package api

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"

	"lvnpeace/backend/internal/auth"
	"lvnpeace/backend/internal/crypto"
	"lvnpeace/backend/internal/db"
	"lvnpeace/backend/internal/model"
)

func parseDeviceLabel(ua string) string {
	u := strings.ToLower(ua)
	var osName string
	switch {
	case strings.Contains(u, "iphone"):
		osName = "iPhone"
	case strings.Contains(u, "ipad"):
		osName = "iPad"
	case strings.Contains(u, "macintosh") || strings.Contains(u, "mac os x"):
		osName = "Mac"
	case strings.Contains(u, "android"):
		osName = "Android"
	case strings.Contains(u, "windows"):
		osName = "Windows"
	case strings.Contains(u, "linux"):
		osName = "Linux"
	default:
		osName = "Device"
	}

	var browser string
	switch {
	case strings.Contains(u, "edg/") || strings.Contains(u, "edgios"):
		browser = "Edge"
	case strings.Contains(u, "firefox") || strings.Contains(u, "fxios"):
		browser = "Firefox"
	case strings.Contains(u, "crios") || (strings.Contains(u, "chrome") && !strings.Contains(u, "edg")):
		browser = "Chrome"
	case strings.Contains(u, "safari"):
		browser = "Safari"
	default:
		browser = "Browser"
	}
	return osName + " · " + browser
}

func (s *Server) issueTrackedOwnerSession(w http.ResponseWriter, r *http.Request, email, method string) error {
	sid, err := crypto.RandomHex(16)
	if err != nil {
		return err
	}
	now := time.Now().UTC()
	ip := clientIP(r)
	device := parseDeviceLabel(r.UserAgent())
	if err := s.db.CreateActiveSession(r.Context(), db.ActiveSession{
		ID:          sid,
		Role:        "owner",
		ActorLabel:  "Owner",
		DeviceLabel: device,
		IPAddress:   ip,
		ExpiresAt:   now.Add(auth.SessionTTL),
	}); err != nil {
		return err
	}
	if err := s.auth.Sessions().SetOwnerSessionWithID(w, email, sid); err != nil {
		return err
	}
	s.logSecurityEvent(r, "Owner", "login", method+" · "+device)
	return nil
}

func (s *Server) issueTrackedMemberSession(w http.ResponseWriter, r *http.Request, m *model.Member, method string) error {
	sid, err := crypto.RandomHex(16)
	if err != nil {
		return err
	}
	now := time.Now().UTC()
	ip := clientIP(r)
	device := parseDeviceLabel(r.UserAgent())
	mid := m.ID
	actor := strings.TrimSpace(m.DisplayName)
	if actor == "" {
		actor = "Member"
	}
	if err := s.db.CreateActiveSession(r.Context(), db.ActiveSession{
		ID:          sid,
		Role:        "member",
		MemberID:    &mid,
		ActorLabel:  actor,
		DeviceLabel: device,
		IPAddress:   ip,
		ExpiresAt:   now.Add(auth.SessionTTL),
	}); err != nil {
		return err
	}
	if err := s.auth.Sessions().SetMemberSessionWithID(w, m.ID, sid); err != nil {
		return err
	}
	s.logSecurityEvent(r, actor, "login", method+" · "+device)
	return nil
}

func (s *Server) logSecurityEvent(r *http.Request, actor, action, target string) {
	if s.db == nil {
		return
	}
	ip := ""
	if r != nil {
		ip = clientIP(r)
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		s.db.AppendAuditLog(ctx, actor, action, target, ip)
	}()
}

func (s *Server) touchSessionThrottled(sid, ip string) {
	if sid == "" {
		return
	}
	now := time.Now().Unix()
	if prev, ok := s.sessionTouches.Load(sid); ok && now-prev.(int64) < 300 {
		return
	}
	s.sessionTouches.Store(sid, now)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		s.db.TouchActiveSession(ctx, sid, ip)
	}()
}

func (s *Server) handleListSessions(w http.ResponseWriter, r *http.Request) {
	list, err := s.db.ListActiveSessions(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	p := principalFromRequest(r)
	writeJSON(w, http.StatusOK, map[string]any{
		"sessions":         list,
		"currentSessionId": p.SessionID,
	})
}

func (s *Server) handleRevokeSession(w http.ResponseWriter, r *http.Request) {
	sid := strings.TrimSpace(r.PathValue("id"))
	if sid == "" {
		writeError(w, http.StatusBadRequest, "session id required")
		return
	}
	if err := s.db.RevokeActiveSession(r.Context(), sid); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.sessionTouches.Delete(sid)
	s.logSecurityEvent(r, "Owner", "session_revoked", sid[:min(8, len(sid))])
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleListAuditLogs(w http.ResponseWriter, r *http.Request) {
	logs, err := s.db.ListAuditLogs(r.Context(), 40)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"logs": logs})
}

func (s *Server) handleUpdateAutoCleanTrash(w http.ResponseWriter, r *http.Request) {
	accountID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || accountID <= 0 {
		writeError(w, http.StatusBadRequest, "invalid account id")
		return
	}
	var body struct {
		Days int `json:"days"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}
	if body.Days != 0 && body.Days != 30 {
		if body.Days < 0 {
			body.Days = 0
		} else if body.Days > 365 {
			body.Days = 365
		}
	}
	if err := s.db.UpdateAccountAutoCleanTrashDays(r.Context(), accountID, body.Days); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "autoCleanTrashDays": body.Days})
}
