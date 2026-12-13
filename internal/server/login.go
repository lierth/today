package server

import (
	"html"
	"net/http"
)

// The login page is the one page the React app cannot serve: it has to work
// before there is a session, and it has to work when the frontend bundle was
// never built (a `go run .` straight from a checkout). So it is a string with
// its styles inline — no template, no static file, nothing to forget to ship.
const loginPageHead = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>登录 · Today</title>
<meta name="color-scheme" content="light dark">
<link rel="icon" href="/favicon-light.png" media="(prefers-color-scheme: light)">
<link rel="icon" href="/favicon-dark.png" media="(prefers-color-scheme: dark)">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<style>
  :root { color-scheme:light; --bg:#f4f4f6; --card:#fff; --line:#e3e3e8; --fg:#1c1c21; --ctl-fg:#63636b;
          --accent:#4f46e5; --accent-fg:#fff; --accent-soft:#eeedfd; --error:#d64545; --error-soft:#fbe9e9; }
  @media (prefers-color-scheme: dark) {
    :root { color-scheme:dark; --bg:#1a1a1e; --card:#232327; --line:#333339; --fg:#ededf1; --ctl-fg:#a1a1aa;
            --accent:#a5b4fc; --accent-fg:#14142a; --accent-soft:#2b2c47; --error:#f28b82; --error-soft:#45272a; }
  }
  * { box-sizing:border-box; }
  body { margin:0; min-height:100vh; min-height:100dvh; display:grid; place-items:center; padding:16px;
         background:var(--bg); color:var(--fg); -webkit-font-smoothing:antialiased;
         font:13px/1.4 -apple-system, "SF Pro Text", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif; }
  form { width:100%; max-width:320px; padding:20px; border:1px solid var(--line);
         border-radius:12px; background:var(--card); }
  .mark { display:block; }
  h1 { display:flex; gap:6px; align-items:center; margin:0 0 16px; font-size:13px;
       font-weight:600; letter-spacing:.01em; user-select:none; }
  .error { margin:0 0 12px; background:var(--error-soft); padding:8px; border-radius:6px;
           font-size:12px; overflow-wrap:anywhere; }
  .error::before { content:"×"; color:var(--error); font-weight:600; margin-right:6px; }
  label { display:block; margin-bottom:6px; color:var(--ctl-fg); font-size:12.5px; user-select:none; }
  input, button { width:100%; height:28px; border-radius:6px; font:inherit; }
  input { padding:0 10px; color:inherit; background:var(--card); border:1px solid var(--line); }
  input:focus { border-color:var(--accent); box-shadow:0 0 0 2px var(--accent-soft); outline:none; }
  button { margin-top:12px; font-weight:500; color:var(--accent-fg); background:var(--accent); border:0;
           cursor:default; user-select:none; }
  button:hover { filter:brightness(1.08); }
  button:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
  @media (pointer:coarse), (max-width:767px) { input, button { height:40px; } input { font-size:16px; } }
</style>
</head>
<body>
`

const loginPageTail = `</body>
</html>
`

// Render failed attempts on the same page so a redirect cannot lose the message.
func loginPage(message string) string {
	note := ""
	if message != "" {
		note = `<p class="error" role="alert">` + html.EscapeString(message) + `</p>`
	}
	return loginPageHead + `<form method="post" action="/login">
  <h1><picture><source srcset="/favicon-dark.png" media="(prefers-color-scheme: dark)">
    <img class="mark" src="/favicon-light.png" width="24" height="24" alt=""></picture>
    today</h1>
  ` + note + `<label for="password">登录口令</label>
  <input id="password" type="password" name="password" autofocus required
         autocomplete="current-password">
  <button type="submit">登录</button>
</form>
` + loginPageTail
}

func (s *Server) renderLogin(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_, _ = w.Write([]byte(loginPage(message)))
}
