package host

import (
	"context"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/egoist/mygo"
)

// The clipboard wipe must never destroy something the person copied after us.
func TestClipboardClearDue(t *testing.T) {
	cases := []struct {
		name    string
		current string
		copied  string
		want    bool
	}{
		{"still ours", "abc123", "abc123", true},
		{"user copied something else", "https://example.com", "abc123", false},
		{"user cleared it", "", "abc123", false},
		{"we never copied", "abc123", "", false},
		{"both empty", "", "", false},
		{"prefix only", "abc12", "abc123", false},
	}
	for _, c := range cases {
		if got := clipboardClearDue(c.current, c.copied); got != c.want {
			t.Errorf("%s: got %v, want %v", c.name, got, c.want)
		}
	}
}

func TestMenuHasNoCopyPasswordItem(t *testing.T) {
	h, _, _ := newPanelEnv(t)
	menu := h.buildMenu()
	if item := menu.ItemByID("copy-password"); item != nil {
		t.Fatalf("tray menu must not expose copy-password item: %+v", item)
	}
	var labels []string
	for _, item := range menu.Items() {
		if item.Hidden || item.Type == mygo.MenuItemSeparator {
			continue
		}
		if item.Label == "偏好" {
			t.Fatal("redundant 偏好 submenu should be removed")
		}
		if strings.Contains(item.Label, "…") {
			t.Fatalf("menu item contains ellipsis: %q", item.Label)
		}
		if utf8.RuneCountInString(item.Label) > 16 || utf8.RuneCountInString(item.Subtitle) > 18 {
			t.Fatalf("top-level menu text is too long: %q / %q", item.Label, item.Subtitle)
		}
		labels = append(labels, item.Label)
	}
	for _, want := range []string{"添加事项", "今天", "四象限", "日历", "收集箱", "设备", "访问与连接", "设置", "服务状态", "退出 Today"} {
		found := false
		for _, got := range labels {
			if got == want {
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("missing menu item %q in %v", want, labels)
		}
	}
}

func TestSetLoginPasswordWithoutKeychain(t *testing.T) {
	h, panel, _ := newPanelEnv(t)
	ctx := context.Background()

	// Reject short password.
	if err := panel.SetLoginPassword(ctx, "short"); err == nil || !strings.Contains(err.Error(), "至少") {
		t.Fatalf("short password error = %v", err)
	}

	// SetLoginPassword updates DB hash directly without touching any keychain.
	if err := panel.SetLoginPassword(ctx, "my-strong-pass-123"); err != nil {
		t.Fatalf("SetLoginPassword: %v", err)
	}
	ok, err := h.srv.CheckPassword(ctx, "my-strong-pass-123")
	if err != nil || !ok {
		t.Fatalf("DB hash does not match new password: ok=%v err=%v", ok, err)
	}

	// Remote mode refuses local password changes with friendly Chinese message.
	rh := NewRemote("http://127.0.0.1:18680", t.TempDir(), true, nil)
	rp := NewPanel(rh)
	if err := rp.SetLoginPassword(ctx, "another-pass-123"); err == nil || !strings.Contains(err.Error(), "远程模式") {
		t.Fatalf("remote SetLoginPassword = %v", err)
	}
}
