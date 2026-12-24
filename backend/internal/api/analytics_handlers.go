package api

import "net/http"

func (s *Server) handleAnalytics(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	vaultUnlocked := s.auth.Sessions().VerifyVaultUnlock(r)
	report, err := s.db.GetAnalytics(r.Context(), accountID, vaultUnlocked)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, report)
}
