package i18n

import "testing"

func TestNormalize(t *testing.T) {
	cases := map[string]string{
		"":       LangSystem,
		"system": LangSystem,
		"fr-FR":  LangSystem,
		"zh":     LangZH,
		"zh-CN":  LangZH,
		"zh_TW":  LangZH,
		"EN":     LangEN,
		"en-US":  LangEN,
		"en_GB":  LangEN,
	}
	for in, want := range cases {
		if got := Normalize(in); got != want {
			t.Errorf("Normalize(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestResolveAndPick(t *testing.T) {
	if got := Resolve("en", "zh-CN,zh;q=0.9"); got != LangEN {
		t.Fatalf("explicit en overridden: %q", got)
	}
	if got := Resolve("zh", "en-US,en;q=0.9"); got != LangZH {
		t.Fatalf("explicit zh overridden: %q", got)
	}
	if got := Resolve("system", "en-US,en;q=0.9,zh-CN;q=0.5"); got != LangEN {
		t.Fatalf("accept-lang en-US = %q, want en", got)
	}
	if got := Resolve("system", "zh-CN,en-US;q=0.8"); got != LangZH {
		t.Fatalf("accept-lang zh-CN = %q, want zh", got)
	}
	if got := Resolve("", ""); got != LangZH {
		t.Fatalf("empty default = %q, want zh", got)
	}
	if Pick("en", "你好", "Hello") != "Hello" || Pick("zh", "你好", "Hello") != "你好" {
		t.Fatal("Pick returned wrong branch")
	}
}
