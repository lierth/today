package server

import (
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"today/internal/store"
)

func (s *Server) registerAdminAPI(m *http.ServeMux) {
	m.HandleFunc("GET /api/v2/admin/users", s.requireAdmin(s.apiAdminUsersList))
	m.HandleFunc("PATCH /api/v2/admin/users/{id}", s.requireAdmin(s.apiAdminUserPatch))
	m.HandleFunc("DELETE /api/v2/admin/users/{id}", s.requireAdmin(s.apiAdminUserDelete))

	m.HandleFunc("GET /api/v2/admin/invites", s.requireAdmin(s.apiAdminInvitesList))
	m.HandleFunc("POST /api/v2/admin/invites", s.requireAdmin(s.apiAdminInviteCreate))
	m.HandleFunc("DELETE /api/v2/admin/invites/{id}", s.requireAdmin(s.apiAdminInviteRevoke))

	m.HandleFunc("GET /api/v2/admin/logs", s.requireAdmin(s.apiAdminLogs))
	m.HandleFunc("GET /api/v2/admin/logs/download", s.requireAdmin(s.apiAdminLogsDownload))
}

func (s *Server) apiAdminUsersList(w http.ResponseWriter, r *http.Request) {
	users, err := s.st.ListUsers(r.Context())
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "用户列表读取失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"users": users})
}

func (s *Server) apiAdminUserPatch(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeAPIError(w, http.StatusBadRequest, "缺少用户编号")
		return
	}
	var body struct {
		Username      *string `json:"username"`
		DisplayName   *string `json:"display_name"`
		Role          *string `json:"role"`
		Disabled      *bool   `json:"disabled"`
		ResetPassword bool    `json:"reset_password"`
		NewPassword   string  `json:"new_password"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	actor := s.tenantFor(r).user
	if actor.ID == id && body.Disabled != nil && *body.Disabled {
		writeAPIError(w, http.StatusBadRequest, "不能禁用当前登录账号")
		return
	}

	patch := store.UserPatch{
		Username:    body.Username,
		DisplayName: body.DisplayName,
		Disabled:    body.Disabled,
	}
	if body.Role != nil {
		role := store.UserRole(strings.TrimSpace(*body.Role))
		patch.Role = &role
	}

	var tempPassword string
	if body.ResetPassword || strings.TrimSpace(body.NewPassword) != "" {
		pw := strings.TrimSpace(body.NewPassword)
		if pw == "" {
			pw = randomPassword(12)
		} else if len([]rune(pw)) < MinPasswordLength {
			writeAPIError(w, http.StatusBadRequest, "密码至少 8 位")
			return
		}
		h, err := hashPassword(pw)
		if err != nil {
			writeAPIError(w, http.StatusInternalServerError, "密码重置失败")
			return
		}
		patch.PasswordHash = &h
		tempPassword = pw
	}

	updated, err := s.st.UpdateUser(r.Context(), id, patch)
	if errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "用户不存在")
		return
	}
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "更新用户失败"))
		return
	}
	s.invalidateUserCache(id)

	// Keep legacy owner password hash & macOS Keychain hook synced.
	if id == store.OwnerUserID && tempPassword != "" {
		_ = s.st.PutSettings(r.Context(), map[string]string{"auth_password_hash": updated.PasswordHash})
		if hook := s.passwordHook(); hook != nil {
			hook(tempPassword)
		}
	}
	if updated.Disabled {
		s.closeTenant(updated.ID)
	}

	resp := map[string]any{"user": updated}
	if tempPassword != "" {
		resp["password"] = tempPassword
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) apiAdminUserDelete(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeAPIError(w, http.StatusBadRequest, "缺少用户编号")
		return
	}
	if id == s.tenantFor(r).user.ID || id == store.OwnerUserID {
		writeAPIError(w, http.StatusBadRequest, "主管理员或当前账号不可删除")
		return
	}
	s.closeTenant(id)
	if err := s.st.DeleteUser(r.Context(), id); errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "用户不存在")
		return
	} else if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "删除用户失败"))
		return
	}
	s.invalidateUserCache(id)
	// Clean up isolated per-user SQLite DB, media, and backup directories.
	_ = os.RemoveAll(filepath.Join(s.usersRootDir(), id))
	if bdir := s.backupDir(); bdir != "" {
		_ = os.RemoveAll(filepath.Join(bdir, "users", id))
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) publicOrigin(r *http.Request) string {
	if o := strings.TrimSpace(s.cfg.Origin); o != "" {
		return strings.TrimRight(o, "/")
	}
	if r == nil || strings.TrimSpace(r.Host) == "" {
		return ""
	}
	scheme := "http"
	if r.TLS != nil || strings.EqualFold(strings.TrimSpace(strings.Split(r.Header.Get("X-Forwarded-Proto"), ",")[0]), "https") {
		scheme = "https"
	}
	return scheme + "://" + strings.TrimSpace(r.Host)
}

func (s *Server) registerURLFor(r *http.Request, code string) string {
	origin := s.publicOrigin(r)
	if origin == "" {
		return "/register?code=" + code
	}
	return strings.TrimRight(origin, "/") + "/register?code=" + code
}

func (s *Server) apiAdminInvitesList(w http.ResponseWriter, r *http.Request) {
	invites, err := s.st.ListInvites(r.Context())
	if err != nil {
		writeAPIError(w, http.StatusInternalServerError, "邀请码列表读取失败")
		return
	}
	now := s.clock().UTC()
	type inviteView struct {
		store.Invite
		Active      bool   `json:"active"`
		RegisterURL string `json:"register_url"`
	}
	out := make([]inviteView, 0, len(invites))
	for _, inv := range invites {
		out = append(out, inviteView{
			Invite:      inv,
			Active:      inv.Active(now),
			RegisterURL: s.registerURLFor(r, inv.Code),
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"invites": out})
}

func (s *Server) apiAdminInviteCreate(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Note          string `json:"note"`
		MaxUses       *int   `json:"max_uses"`
		ExpiresInDays *int   `json:"expires_in_days"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	maxUses := 1
	if body.MaxUses != nil {
		maxUses = *body.MaxUses
	}
	expDays := 7
	if body.ExpiresInDays != nil {
		expDays = *body.ExpiresInDays
	}
	actor := s.tenantFor(r).user
	inv, err := s.st.CreateInvite(r.Context(), actor.ID, body.Note, maxUses, expDays)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, s.explain(err, "创建邀请码失败"))
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"invite": map[string]any{
			"id":           inv.ID,
			"code":         inv.Code,
			"note":         inv.Note,
			"created_by":   inv.CreatedBy,
			"max_uses":     inv.MaxUses,
			"used_count":   inv.UsedCount,
			"expires_at":   inv.ExpiresAt,
			"revoked_at":   inv.RevokedAt,
			"last_used_by": inv.LastUsedBy,
			"created_at":   inv.CreatedAt,
			"active":       true,
			"register_url": s.registerURLFor(r, inv.Code),
		},
	})
}

func (s *Server) apiAdminInviteRevoke(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeAPIError(w, http.StatusBadRequest, "缺少邀请码编号")
		return
	}
	if err := s.st.RevokeInvite(r.Context(), id); errors.Is(err, store.ErrNotFound) {
		writeAPIError(w, http.StatusNotFound, "邀请码不存在")
		return
	} else if err != nil {
		writeAPIError(w, http.StatusInternalServerError, s.explain(err, "撤销失败"))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
