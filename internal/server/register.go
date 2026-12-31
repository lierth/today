package server

import (
	"html"
	"net/http"
	"strings"
	"time"

	"today/internal/i18n"
)

func registerPage(code, username, displayName, message string, lang ...string) string {
	l := i18n.LangZH
	if len(lang) > 0 && lang[0] == i18n.LangEN {
		l = i18n.LangEN
	}
	note := ""
	if message != "" {
		note = `<p class="error" role="alert">` + html.EscapeString(message) + `</p>`
	}
	showLabel := i18n.Pick(l, "显示密码", "Show password")
	hideLabel := i18n.Pick(l, "隐藏密码", "Hide password")
	return loginPageHeadFor(l) + langSwitchHTML("/register", l) + `<form method="post" action="/register">
  <h1>` + loginBrandMarkSVG + `<span>` + i18n.Pick(l, "注册 Today", "Sign up for Today") + `</span></h1>
  ` + note + `
  <div class="group">
    <label for="code">` + i18n.Pick(l, "邀请码", "Invite code") + `</label>
    <input id="code" type="text" name="code" value="` + html.EscapeString(code) + `" placeholder="` + i18n.Pick(l, "例如 XXXX-XXXX-XXXX", "e.g. XXXX-XXXX-XXXX") + `" required autocomplete="off" spellcheck="false">
  </div>
  <div class="group">
    <label for="username">` + i18n.Pick(l, "用户名", "Username") + `</label>
    <input id="username" type="text" name="username" value="` + html.EscapeString(username) + `" placeholder="` + i18n.Pick(l, "2~32 位字母或数字", "2-32 letters or digits") + `" required autocomplete="username" autocapitalize="none" spellcheck="false">
  </div>
  <div class="group">
    <label for="display_name">` + i18n.Pick(l, "昵称（可选）", "Display name (optional)") + `</label>
    <input id="display_name" type="text" name="display_name" value="` + html.EscapeString(displayName) + `" placeholder="` + i18n.Pick(l, "显示名称", "Name shown in app") + `" autocomplete="nickname">
  </div>
  <div class="group">
    <label for="password">` + i18n.Pick(l, "登录密码", "Password") + `</label>
    <div class="field">
      <input id="password" type="password" name="password" placeholder="` + i18n.Pick(l, "至少 8 位", "At least 8 characters") + `" required autocomplete="new-password">
      <button id="toggle-pw" class="toggle" type="button" aria-label="` + showLabel + `" aria-pressed="false">
        <svg id="eye-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/>
          <circle cx="12" cy="12" r="3"/>
        </svg>
      </button>
    </div>
  </div>
  <div class="group">
    <label for="password_confirm">` + i18n.Pick(l, "确认密码", "Confirm password") + `</label>
    <input id="password_confirm" type="password" name="password_confirm" placeholder="` + i18n.Pick(l, "再次输入密码", "Re-enter password") + `" required autocomplete="new-password">
  </div>
  <button class="submit" type="submit">` + i18n.Pick(l, "创建账号并登录", "Create account") + `</button>
  <p class="hint">` + i18n.Pick(l, `已有账号？<a href="/login">返回登录</a>`, `Already have an account? <a href="/login">Sign in</a>`) + `</p>
</form>
<script>
(function(){
  var inp=document.getElementById('password'),btn=document.getElementById('toggle-pw'),ico=document.getElementById('eye-icon');
  if(!inp||!btn||!ico)return;
  var eye='<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>';
  var eyeOff='<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-10-8-10-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 10 8 10 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>';
  btn.addEventListener('click',function(){
    var show=inp.type==='password';
    inp.type=show?'text':'password';
    btn.setAttribute('aria-pressed',show?'true':'false');
    btn.setAttribute('aria-label',show?'` + hideLabel + `':'` + showLabel + `');
    ico.innerHTML=show?eyeOff:eye;
  });
})();
</script>
` + loginPageTail
}

func (s *Server) renderRegister(w http.ResponseWriter, status int, code, username, displayName, message string, lang ...string) {
	l := i18n.LangZH
	if len(lang) > 0 {
		l = lang[0]
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_, _ = w.Write([]byte(registerPage(code, username, displayName, message, l)))
}

func (s *Server) handleRegisterPage(w http.ResponseWriter, r *http.Request) {
	if _, _, ok := s.authenticateSession(r); ok {
		http.Redirect(w, r, "/", http.StatusFound)
		return
	}
	lang := s.pageLang(w, r)
	code := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("code")))
	msg := ""
	if code != "" {
		inv, err := s.st.GetInviteByCode(r.Context(), code)
		if err != nil {
			msg = i18n.Pick(lang, "邀请码无效，请联系管理员确认。", "Invalid invite code.")
		} else if !inv.Active(s.clock().UTC()) {
			msg = i18n.Pick(lang, "该邀请码已失效或已用完。", "This invite code has expired or been used up.")
		}
	}
	s.renderRegister(w, http.StatusOK, code, "", "", msg, lang)
}

func (s *Server) handleRegisterPost(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	lang := s.reqLang(r, nil)
	ip := clientIP(r)
	now := time.Now()
	if !s.limiter.allow(ip, now) {
		s.renderRegister(w, http.StatusTooManyRequests, r.FormValue("code"), r.FormValue("username"), r.FormValue("display_name"), i18n.Pick(lang, "尝试太频繁，请稍后再试。", "Too many attempts. Please try again later."), lang)
		return
	}
	code := strings.ToUpper(strings.TrimSpace(r.FormValue("code")))
	username := strings.TrimSpace(r.FormValue("username"))
	displayName := strings.TrimSpace(r.FormValue("display_name"))
	pw := r.FormValue("password")
	confirm := r.FormValue("password_confirm")

	if len([]rune(strings.TrimSpace(pw))) < MinPasswordLength {
		s.renderRegister(w, http.StatusBadRequest, code, username, displayName, i18n.Pick(lang, "登录密码至少需要 8 位。", "Password must be at least 8 characters."), lang)
		return
	}
	if pw != confirm {
		s.renderRegister(w, http.StatusBadRequest, code, username, displayName, i18n.Pick(lang, "两次输入的密码不一致。", "Passwords do not match."), lang)
		return
	}
	hash, err := hashPassword(pw)
	if err != nil {
		s.renderRegister(w, http.StatusInternalServerError, code, username, displayName, i18n.Pick(lang, "注册失败，请稍后重试。", "Sign-up failed. Please try again later."), lang)
		return
	}
	user, err := s.st.RegisterWithInvite(ctx, code, username, displayName, hash)
	if err != nil {
		delay := s.limiter.fail(ip, now)
		if delay > 0 {
			s.sleep(delay)
		}
		s.renderRegister(w, http.StatusBadRequest, code, username, displayName, s.explain(err, i18n.Pick(lang, "注册失败，请检查邀请码和用户名。", "Sign-up failed. Check your invite code and username.")), lang)
		return
	}
	// Eagerly initialize the new user's isolated SQLite database.
	if _, err := s.tenantByUser(ctx, user); err != nil {
		s.log.Printf("server: init tenant %s: %v", user.ID, err)
	}
	s.limiter.success(ip)
	s.st.TouchUserLogin(ctx, user.ID)
	s.setSessionCookieForUser(w, r, user)
	http.Redirect(w, r, "/", http.StatusFound)
}
