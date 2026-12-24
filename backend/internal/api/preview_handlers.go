package api

import "net/http"

func (s *Server) handleDocumentPreview(w http.ResponseWriter, r *http.Request) {
	accountID, err := s.resolveAccountID(r)
	if err != nil || accountID == 0 {
		writeError(w, http.StatusBadRequest, "account required")
		return
	}
	fileID := r.PathValue("id")
	if !s.requireVaultForItem(w, r, accountID, fileID) {
		return
	}
	doc, err := s.preview.PreviewDocument(r.Context(), accountID, fileID)
	if err != nil {
		writeError(w, http.StatusUnprocessableEntity, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, doc)
}
