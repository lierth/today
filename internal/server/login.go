package server

import (
	"html"
	"net/http"
	"strings"

	"today/internal/i18n"
)

// The login page is the one page the React app cannot serve: it has to work
// before there is a session, and it has to work when the frontend bundle was
// never built (a `go run .` straight from a checkout). So it is a string with
// its styles inline — no template, no static file, nothing to forget to ship.
const loginPageHeadBody = `
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<title>Today</title>
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#e7e9ee" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#101217" media="(prefers-color-scheme: dark)">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Today">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/favicon-light.png" type="image/png" sizes="32x32" media="(prefers-color-scheme: light)">
<link rel="icon" href="/favicon-dark.png" type="image/png" sizes="32x32" media="(prefers-color-scheme: dark)">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="apple-touch-startup-image" href="/splash/dark-1320x2868.png" media="(prefers-color-scheme: dark) and (device-width: 440px) and (device-height: 956px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/dark-1290x2796.png" media="(prefers-color-scheme: dark) and (device-width: 430px) and (device-height: 932px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/dark-1284x2778.png" media="(prefers-color-scheme: dark) and (device-width: 428px) and (device-height: 926px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/dark-1260x2736.png" media="(prefers-color-scheme: dark) and (device-width: 420px) and (device-height: 912px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/dark-1242x2688.png" media="(prefers-color-scheme: dark) and (device-width: 414px) and (device-height: 896px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/dark-1206x2622.png" media="(prefers-color-scheme: dark) and (device-width: 402px) and (device-height: 874px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/dark-1179x2556.png" media="(prefers-color-scheme: dark) and (device-width: 393px) and (device-height: 852px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/dark-1170x2532.png" media="(prefers-color-scheme: dark) and (device-width: 390px) and (device-height: 844px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/dark-1125x2436.png" media="(prefers-color-scheme: dark) and (device-width: 375px) and (device-height: 812px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/dark-960x2079.png" media="(prefers-color-scheme: dark) and (device-width: 320px) and (device-height: 693px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/dark-828x1792.png" media="(prefers-color-scheme: dark) and (device-width: 414px) and (device-height: 896px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/dark-750x1334.png" media="(prefers-color-scheme: dark) and (device-width: 375px) and (device-height: 667px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/dark-2064x2752.png" media="(prefers-color-scheme: dark) and (device-width: 1032px) and (device-height: 1376px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/dark-2048x2732.png" media="(prefers-color-scheme: dark) and (device-width: 1024px) and (device-height: 1366px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/dark-1668x2420.png" media="(prefers-color-scheme: dark) and (device-width: 834px) and (device-height: 1210px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/dark-1668x2388.png" media="(prefers-color-scheme: dark) and (device-width: 834px) and (device-height: 1194px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/dark-1640x2360.png" media="(prefers-color-scheme: dark) and (device-width: 820px) and (device-height: 1180px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/dark-1488x2266.png" media="(prefers-color-scheme: dark) and (device-width: 744px) and (device-height: 1133px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/light-1320x2868.png" media="(device-width: 440px) and (device-height: 956px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/light-1290x2796.png" media="(device-width: 430px) and (device-height: 932px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/light-1284x2778.png" media="(device-width: 428px) and (device-height: 926px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/light-1260x2736.png" media="(device-width: 420px) and (device-height: 912px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/light-1242x2688.png" media="(device-width: 414px) and (device-height: 896px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/light-1206x2622.png" media="(device-width: 402px) and (device-height: 874px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/light-1179x2556.png" media="(device-width: 393px) and (device-height: 852px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/light-1170x2532.png" media="(device-width: 390px) and (device-height: 844px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/light-1125x2436.png" media="(device-width: 375px) and (device-height: 812px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/light-960x2079.png" media="(device-width: 320px) and (device-height: 693px) and (-webkit-device-pixel-ratio: 3) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/light-828x1792.png" media="(device-width: 414px) and (device-height: 896px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/light-750x1334.png" media="(device-width: 375px) and (device-height: 667px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/light-2064x2752.png" media="(device-width: 1032px) and (device-height: 1376px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/light-2048x2732.png" media="(device-width: 1024px) and (device-height: 1366px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/light-1668x2420.png" media="(device-width: 834px) and (device-height: 1210px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/light-1668x2388.png" media="(device-width: 834px) and (device-height: 1194px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/light-1640x2360.png" media="(device-width: 820px) and (device-height: 1180px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)">
<link rel="apple-touch-startup-image" href="/splash/light-1488x2266.png" media="(device-width: 744px) and (device-height: 1133px) and (-webkit-device-pixel-ratio: 2) and (orientation: portrait)">
<style>
  :root { color-scheme:light; --bg:#e7e9ee; --card:#f7f8fa; --line:#c5cbd8; --fg:#14161c; --ctl-fg:#3b404e;
          --muted:#52596b; --accent:#3250d2; --accent-fg:#ffffff; --accent-soft:rgba(50,80,210,.12);
          --error:#c92a2a; --error-soft:#fdecec;
          --shadow:0 12px 32px rgba(20,22,28,.06), 0 1px 3px rgba(20,22,28,.05); }
  @media (prefers-color-scheme: dark) {
    :root { color-scheme:dark; --bg:#101217; --card:#181c24; --line:#2a2f3d; --fg:#eceef4; --ctl-fg:#a1a6b5;
            --muted:#8e96ac; --accent:#7da8ff; --accent-fg:#101217; --accent-soft:rgba(125,168,255,.2);
            --error:#f87171; --error-soft:rgba(248,113,113,.16);
            --shadow:0 14px 36px rgba(0,0,0,.44), 0 1px 3px rgba(0,0,0,.32); }
  }
  * { box-sizing:border-box; }
  body { margin:0; min-height:100vh; min-height:100dvh; display:grid; place-items:center; padding:16px;
         background:var(--bg); color:var(--fg); -webkit-font-smoothing:antialiased;
         font:14px/1.45 -apple-system, "SF Pro Text", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif; }
  form { width:100%; max-width:360px; padding:28px 24px 22px; border:1px solid var(--line);
         border-radius:16px; background:var(--card); box-shadow:var(--shadow); }
  .mark { display:block; width:28px; height:28px; flex:0 0 auto; }
  h1 { display:flex; gap:10px; align-items:center; margin:0 0 20px; font-size:18px;
       font-weight:700; letter-spacing:-.02em; user-select:none; }
  .error { margin:0 0 14px; background:var(--error-soft); color:var(--error); padding:9px 11px; border-radius:8px;
           font-size:12.5px; line-height:1.4; overflow-wrap:anywhere; }
  .error::before { content:"×"; font-weight:700; margin-right:6px; }
  label { display:block; margin-bottom:6px; color:var(--ctl-fg); font-size:12.5px; font-weight:500; user-select:none; }
  .group { margin-bottom:13px; }
  .field { position:relative; display:flex; align-items:center; }
  input { width:100%; height:38px; padding:0 12px; color:inherit; background:var(--card);
          border:1px solid var(--line); border-radius:9px; font:inherit; transition:border-color .15s, box-shadow .15s;
          -webkit-user-select:text; user-select:text; caret-color:var(--accent); }
  input::selection { background:var(--accent-soft); color:var(--fg); }
  .field input { padding-right:40px; }
  input:focus { border-color:var(--accent); box-shadow:0 0 0 3px var(--accent-soft); outline:none; }
  .toggle { position:absolute; right:4px; top:50%; transform:translateY(-50%); width:30px; height:30px;
            display:grid; place-items:center; padding:0; margin:0; border:0; border-radius:7px;
            background:transparent; color:var(--ctl-fg); cursor:pointer; }
  .toggle:hover { color:var(--fg); background:rgba(127,127,127,.12); }
  .toggle:focus-visible { outline:2px solid var(--accent); outline-offset:1px; }
  .toggle svg { width:16px; height:16px; }
  .submit { width:100%; height:38px; margin-top:14px; border:0; border-radius:9px; font:inherit;
            font-weight:600; color:var(--accent-fg); background:var(--accent); cursor:pointer;
            user-select:none; transition:filter .15s, transform .08s; }
  .submit:hover { filter:brightness(1.06); }
  .submit:active { transform:scale(.985); }
  .submit:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
  .hint { margin:14px 0 0; color:var(--muted); font-size:12px; line-height:1.5; text-align:center; }
  .hint a { color:var(--accent); text-decoration:none; font-weight:500; }
  .hint a:hover { text-decoration:underline; }
  .mac-titlebar-drag { position:fixed; top:0; left:0; right:0; height:var(--mygo-titlebar-height, 0px);
                       --app-region:drag; -webkit-app-region:drag; z-index:50; }
  .lang-switch { position:fixed; top:max(14px, env(safe-area-inset-top)); right:16px; display:flex; align-items:center; gap:6px;
                 font-size:12px; color:var(--muted); user-select:none; z-index:60; -webkit-app-region:no-drag; }
  .lang-switch a { color:var(--muted); text-decoration:none; padding:2px 4px; border-radius:5px; transition:color .15s, background .15s; }
  .lang-switch a:hover { color:var(--fg); background:rgba(127,127,127,.10); }
  .lang-switch a.active { color:var(--fg); font-weight:600; }
  @media (pointer:coarse), (max-width:767px) {
    input, .submit { height:42px; }
    input { font-size:14px; }
  }
</style>
</head>
<body>
`

const loginPageTail = `</body>
</html>
`

const loginBrandMarkSVG = `<svg class="mark" viewBox="0 0 44 44" fill="none" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" clip-rule="evenodd" d="M8.5 20.75A13.5 13.5 0 0 1 35.5 20.75Z M7.5 24.25H36.5A2.5 2.5 0 0 1 36.5 29.25H7.5A2.5 2.5 0 0 1 7.5 24.25Z M13.5 32.25H30.5A2.25 2.25 0 0 1 30.5 36.75H13.5A2.25 2.25 0 0 1 13.5 32.25Z"/></svg>`

func loginPageHeadFor(lang string) string {
	htmlLang := "zh-CN"
	if lang == i18n.LangEN {
		htmlLang = "en"
	}
	return `<!doctype html>` + "\n" + `<html lang="` + htmlLang + `">` + loginPageHeadBody + `<div class="mac-titlebar-drag" aria-hidden="true"></div>` + "\n"
}

func langSwitchHTML(path, lang string) string {
	zhCls, enCls := ` class="active"`, ""
	if lang == i18n.LangEN {
		zhCls, enCls = "", ` class="active"`
	}
	return `<nav class="lang-switch" aria-label="Language"><a href="` + path + `?lang=zh"` + zhCls + `>中</a><span>/</span><a href="` + path + `?lang=en"` + enCls + `>EN</a></nav>` + "\n"
}

func applyLangQueryCookie(w http.ResponseWriter, r *http.Request) string {
	if r != nil {
		q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("lang")))
		if q == i18n.LangZH || q == i18n.LangEN {
			http.SetCookie(w, &http.Cookie{
				Name:     "today_lang",
				Value:    q,
				Path:     "/",
				MaxAge:   365 * 24 * 3600,
				SameSite: http.SameSiteLaxMode,
			})
			return q
		}
	}
	return ""
}

func (s *Server) pageLang(w http.ResponseWriter, r *http.Request) string {
	if q := applyLangQueryCookie(w, r); q != "" {
		return q
	}
	return s.reqLang(r, nil)
}

// Render failed attempts on the same page so a redirect cannot lose the message.
func loginPage(username, message string, lang ...string) string {
	l := i18n.LangZH
	if len(lang) > 0 && lang[0] == i18n.LangEN {
		l = i18n.LangEN
	}
	note := ""
	if message != "" {
		note = `<p class="error" role="alert">` + html.EscapeString(message) + `</p>`
	}
	userLabel := i18n.Pick(l, "用户名", "Username")
	pwLabel := i18n.Pick(l, "登录密码", "Password")
	showLabel := i18n.Pick(l, "显示密码", "Show password")
	hideLabel := i18n.Pick(l, "隐藏密码", "Hide password")
	submitLabel := i18n.Pick(l, "登录", "Sign in")
	hintHTML := i18n.Pick(l,
		`有邀请码？<a href="/register">注册新账号</a>`,
		`Have an invite code? <a href="/register">Create account</a>`,
	)
	return loginPageHeadFor(l) + langSwitchHTML("/login", l) + `<form method="post" action="/login">
  <h1>` + loginBrandMarkSVG + `<span>Today</span></h1>
  ` + note + `<div class="group">
    <label for="username">` + userLabel + `</label>
    <input id="username" type="text" name="username" value="` + html.EscapeString(username) + `" autocomplete="username" autocapitalize="none" spellcheck="false">
  </div>
  <div class="group">
    <label for="password">` + pwLabel + `</label>
    <div class="field">
      <input id="password" type="password" name="password" required autocomplete="current-password">
      <button id="toggle-pw" class="toggle" type="button" aria-label="` + showLabel + `" aria-pressed="false">
        <svg id="eye-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/>
          <circle cx="12" cy="12" r="3"/>
        </svg>
      </button>
    </div>
  </div>
  <button class="submit" type="submit">` + submitLabel + `</button>
  <p class="hint">` + hintHTML + `</p>
</form>
<script>
(function(){
  var usr=document.getElementById('username'),inp=document.getElementById('password'),btn=document.getElementById('toggle-pw'),ico=document.getElementById('eye-icon');
  if(!inp||!btn||!ico)return;
  if(window.matchMedia&&window.matchMedia('(pointer:fine)').matches){(usr&&!usr.value?usr:inp).focus();}
  var eye='<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>';
  var off='<path d="M3 3l18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2"/><path d="M6.6 6.6A17.8 17.8 0 0 0 2 12s3.5 7 10 7a10.2 10.2 0 0 0 4.6-1.1"/>';
  btn.addEventListener('click',function(){
    var show=inp.type==='password';
    inp.type=show?'text':'password';
    btn.setAttribute('aria-pressed',show?'true':'false');
    btn.setAttribute('aria-label',show?'` + hideLabel + `':'` + showLabel + `');
    ico.innerHTML=show?off:eye;
    inp.focus();
  });
})();
</script>
` + loginPageTail
}

func (s *Server) renderLogin(w http.ResponseWriter, status int, username, message string, lang ...string) {
	l := i18n.LangZH
	if len(lang) > 0 {
		l = lang[0]
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_, _ = w.Write([]byte(loginPage(username, message, l)))
}
