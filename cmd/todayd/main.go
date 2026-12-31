// Command todayd runs Today without the macOS shell: serve, render frames,
// decode captures, replay device ops and reset the password.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"sort"
	"strings"
	"syscall"
	"time"

	"today/internal/app"
	"today/internal/frame"
	"today/internal/release"
	"today/internal/server"
	"today/internal/store"
)

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}
	var err error
	switch os.Args[1] {
	case "serve":
		err = runServe(os.Args[2:])
	case "preview":
		err = runPreview(os.Args[2:])
	case "decode":
		err = runDecode(os.Args[2:])
	case "sim":
		err = runSim(os.Args[2:])
	case "passwd":
		err = runPasswd(os.Args[2:])
	case "release-keygen":
		err = runReleaseKeygen(os.Args[2:])
	case "release-sign":
		err = runReleaseSign(os.Args[2:])
	case "pbm2png":
		err = runPBM2PNG(os.Args[2:])
	case "release-verify":
		err = runReleaseVerify(os.Args[2:])
	case "update":
		err = runUpdate(os.Args[2:])
	case "help", "-h", "--help":
		usage()
	default:
		usage()
		err = fmt.Errorf("unknown command %q", os.Args[1])
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "todayd:", err)
		os.Exit(1)
	}
}

func usage() {
	fmt.Fprint(os.Stderr, `todayd — Today server and device tooling

  todayd serve   [--addr 18680] [--db path] [--data-dir path] [--tz zone] [--origin url] [--web-dist dir] [--dev]
                 (env: TODAY_ADDR, TODAY_DB, TODAY_DATA_DIR, TODAY_PASSWORD, TODAY_TZ, TODAY_ORIGIN, TODAY_WEB_DIST)
  todayd preview [--db path] [--device dev1] [--out frame.png] [--png] [--scale 3] [--demo]
  todayd decode  <frame.bin>
  todayd sim     [--db path] <ops.jsonl>
  todayd passwd  [--db path]        (new password on stdin)
  todayd pbm2png <in.pbm> <out.png>            (firmware host-test previews)
  todayd release-keygen [--out path]            (prints the public key; writes the private one 0600)
  todayd release-sign   [--key-file k] <dir>   (writes SHA256SUMS and its .sig)
  todayd release-verify <dir> [--public-key K]  (checks a release directory)
  todayd update  [--check] [--feed URL]         (check or self-update todayd binary)
`)
}

func openStore(path string) (*store.Store, error) {
	if path == "" {
		path = app.DefaultDBPath()
	}
	return store.Open(path)
}

func location(ctx context.Context, st *store.Store) *time.Location {
	if tz, err := st.Setting(ctx, "timezone"); err == nil && tz != "" {
		if loc, err := time.LoadLocation(tz); err == nil {
			return loc
		}
	}
	return time.Local
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

func runServe(args []string) error {
	fs := flag.NewFlagSet("serve", flag.ExitOnError)
	addr := fs.String("addr", "", "listen address (env: TODAY_ADDR; default: config.json, then "+app.DefaultAddr+")")
	db := fs.String("db", "", "database path (env: TODAY_DB)")
	dataDir := fs.String("data-dir", "", "data directory root (env: TODAY_DATA_DIR)")
	tz := fs.String("tz", "", "default timezone (env: TODAY_TZ)")
	origin := fs.String("origin", "", "public origin URL for Web Push and CSRF checks (env: TODAY_ORIGIN)")
	webDist := fs.String("web-dist", "", "built web bundle directory (env: TODAY_WEB_DIST)")
	dev := fs.Bool("dev", false, "development mode: insecure cookies allowed")
	if err := fs.Parse(args); err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	a, pw, err := app.Boot(ctx, app.Config{
		Addr:     firstNonEmpty(*addr, os.Getenv("TODAY_ADDR")),
		DBPath:   firstNonEmpty(*db, os.Getenv("TODAY_DB")),
		DataDir:  firstNonEmpty(*dataDir, os.Getenv("TODAY_DATA_DIR")),
		Password: os.Getenv("TODAY_PASSWORD"),
		Timezone: firstNonEmpty(*tz, os.Getenv("TODAY_TZ")),
		Origin:   firstNonEmpty(*origin, os.Getenv("TODAY_ORIGIN")),
		WebDist:  firstNonEmpty(*webDist, os.Getenv("TODAY_WEB_DIST")),
		Dev:      *dev,
	})
	if err != nil {
		return err
	}
	defer a.Close()
	if pw != "" {
		fmt.Printf("\n首次启动，已生成访问密码：%s\n打开 http://127.0.0.1%s/login 登录，随后可在设置页修改。\n\n",
			pw, portSuffix(a.Server.Addr()))
	}
	<-ctx.Done()
	return nil
}

// runReleaseKeygen makes an ed25519 key pair. The private key goes to a file
// with mode 0600 and is never printed: an operator pastes the file into the CI
// secret store, and the public key goes into -ldflags.
func runReleaseKeygen(args []string) error {
	fs := flag.NewFlagSet("release-keygen", flag.ExitOnError)
	out := fs.String("out", "", "private key file (default: "+release.DefaultKeyPath()+")")
	if err := fs.Parse(args); err != nil {
		return err
	}
	pub, priv, err := release.GenerateKey()
	if err != nil {
		return err
	}
	path := *out
	if path == "" {
		path = release.DefaultKeyPath()
	}
	if err := release.WriteKeyFile(path, priv); err != nil {
		return err
	}
	fmt.Printf("private key written to %s (mode 0600, do not commit)\n", path)
	fmt.Printf("public key (pass to -ldflags -X today/internal/release.PublicKey=%s):\n%s\n", pub, pub)
	fmt.Printf("\nCI secrets:\n  TODAY_RELEASE_KEY=<contents of %s>\n", path)
	return nil
}

// runReleaseSign makes SHA256SUMS and SHA256SUMS.sig for a directory of
// artifacts. The key comes from --key-env (the default is TODAY_RELEASE_KEY),
// so a CI secret is read without it landing in the process list.
func runReleaseSign(args []string) error {
	fs := flag.NewFlagSet("release-sign", flag.ExitOnError)
	keyEnv := fs.String("key-env", release.SigningKeyEnv, "environment variable holding the private key")
	keyFile := fs.String("key-file", "", "read the private key from this file instead")
	// A directory given before any flag ends flag parsing; keep it aside.
	dirArg := ""
	if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
		dirArg = args[0]
		args = args[1:]
	}
	if err := fs.Parse(args); err != nil {
		return err
	}
	args = fs.Args()
	if len(args) == 0 {
		// The directory may also have been the first argument, before the
		// flags: Go's flag package stops at the first non-flag, so a caller
		// that wrote `release-sign <dir> --key-file k` left it in os.Args.
		args = []string{dirArg}
	}
	if len(args) != 1 || args[0] == "" {
		return fmt.Errorf("usage: todayd release-sign [--key-file k] <dir>")
	}
	dir := args[0]
	key := *keyFile
	keyText := ""
	if key != "" {
		b, err := os.ReadFile(key)
		if err != nil {
			return err
		}
		keyText = string(b)
	} else {
		keyText = os.Getenv(*keyEnv)
		if keyText == "" {
			return fmt.Errorf("环境变量 %s 是空的（或用 --key-file 指定文件）", *keyEnv)
		}
	}
	sums, sig, err := release.SignDir(dir, keyText)
	if err != nil {
		return err
	}
	fmt.Printf("signed %d artifact(s) in %s\n%s\n", strings.Count(string(sums), "\n"),
		dir, strings.TrimSpace(sig))
	return nil
}

// runReleaseVerify checks a directory against a public key (the built-in one by
// default). CI runs it after signing; a person can run it before installing.
func runReleaseVerify(args []string) error {
	fs := flag.NewFlagSet("release-verify", flag.ExitOnError)
	pub := fs.String("public-key", "", "base64 public key (default: the built-in one)")
	// One directory argument, but flags may come after it: Go's flag package
	// stops at the first non-flag, so pull the argument out first.
	var dir string
	var rest []string
	for _, a := range args {
		if strings.HasPrefix(a, "-") || (len(rest) > 0 && rest[len(rest)-1] == "--public-key") {
			rest = append(rest, a)
			continue
		}
		if dir == "" {
			dir = a
			continue
		}
		rest = append(rest, a)
	}
	if err := fs.Parse(rest); err != nil {
		return err
	}
	args = rest
	if dir == "" && fs.NArg() == 1 {
		dir = fs.Arg(0)
	}
	if dir == "" {
		return fmt.Errorf("usage: todayd release-verify <dir> [--public-key K]")
	}
	if err := release.CheckDir(dir, *pub); err != nil {
		return err
	}
	fmt.Printf("verified %s\n", dir)
	return nil
}

func portSuffix(addr string) string {
	if i := strings.LastIndex(addr, ":"); i >= 0 {
		return addr[i:]
	}
	return ""
}

func runPreview(args []string) error {
	fs := flag.NewFlagSet("preview", flag.ExitOnError)
	db := fs.String("db", "", "database path")
	device := fs.String("device", "dev1", "device id")
	out := fs.String("out", "frame.png", "output file")
	pngOut := fs.Bool("png", false, "write a scaled PNG instead of the raw frame")
	scale := fs.Int("scale", 3, "PNG scale")
	demo := fs.Bool("demo", false, "render sample rows instead of the database")
	if err := fs.Parse(args); err != nil {
		return err
	}
	st, err := openStore(*db)
	if err != nil {
		return err
	}
	defer st.Close()
	ctx := context.Background()
	if _, err := st.EnsureDevice(ctx, *device, *device); err != nil {
		return err
	}
	loc := location(ctx, st)
	now := time.Now().In(loc)
	var items []store.Item
	if *demo {
		items = demoItems(now)
	} else {
		items, err = st.ItemsOn(ctx, now.Format(store.DateLayout))
		if err != nil {
			return err
		}
	}
	items = displayOrder(items)
	in := frame.Input{Now: now, Items: frameItems(items), CursorRow: -1, CursorStyle: frame.CursorStyleInvert}
	if *demo {
		// Match the device: the cursor is a whole-row inversion, not a strike
		// (a strike means done).
		in.CursorRow, in.CursorStyle = 1, frame.CursorStyleInvert
	}
	f, err := frame.Build(in)
	if err != nil {
		return err
	}
	file, err := os.Create(*out)
	if err != nil {
		return err
	}
	defer file.Close()
	if *pngOut {
		if err := f.WritePNG(file, *scale); err != nil {
			return err
		}
	} else if _, err := file.Write(f.Encoded); err != nil {
		return err
	}
	fmt.Printf("%s: %dx%d rows=%d widgets=%d bitmap=%dB\n", *out, f.Width, f.Height, len(f.Rows), len(f.Widgets), len(f.Bitmap))
	return nil
}

// displayOrder mirrors the store's SQL ordering (pinned first, done last,
// then start time) so preview --demo matches a real frame.
func displayOrder(items []store.Item) []store.Item {
	out := append([]store.Item(nil), items...)
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.Pinned != b.Pinned {
			return a.Pinned
		}
		if ad, bd := a.Done(), b.Done(); ad != bd {
			return !ad
		}
		return a.SortKey < b.SortKey
	})
	return out
}

func frameItems(items []store.Item) []frame.Item {
	out := make([]frame.Item, 0, len(items))
	for _, it := range items {
		out = append(out, frame.Item{
			ID:       it.ID,
			Title:    it.Title,
			Done:     it.Done(),
			AllDay:   it.AllDay,
			Pinned:   it.Pinned,
			StartsAt: it.StartsAt,
		})
	}
	return out
}

func demoItems(now time.Time) []store.Item {
	at := func(h, m int) *time.Time {
		t := time.Date(now.Year(), now.Month(), now.Day(), h, m, 0, 0, now.Location())
		return &t
	}
	// Deliberately unsorted: the preview must apply the same order a frame
	// does (pinned, then open before done, then start time).
	return []store.Item{
		{ID: "4", Title: "一个特别特别长的标题，用来验证截断和省略号是否正常", Status: store.StatusDone, StartsAt: at(9, 0), SortKey: at(9, 0).Unix()},
		{ID: "5", Title: "晚饭后散步 30 分钟", StartsAt: at(19, 0), Status: store.StatusOpen, Pinned: true, SortKey: at(19, 0).Unix()},
		{ID: "1", Title: "晨会：同步本周排期", StartsAt: at(9, 30), AllDay: false, Status: store.StatusOpen, SortKey: at(9, 30).Unix()},
		{ID: "3", Title: "给服务端补上 ETag / 304 的逻辑", StartsAt: at(14, 30), Status: store.StatusOpen, SortKey: at(14, 30).Unix()},
		{ID: "2", Title: "写完墨水屏帧协议的文档和示例", StartsAt: at(10, 0), Status: store.StatusOpen, SortKey: at(10, 0).Unix()},
	}
}

func runDecode(args []string) error {
	if len(args) != 1 {
		return fmt.Errorf("usage: todayd decode <frame.bin>")
	}
	raw, err := os.ReadFile(args[0])
	if err != nil {
		return err
	}
	f, err := frame.Decode(raw)
	if err != nil {
		return err
	}
	type widget struct {
		Kind string `json:"kind"`
		X    int    `json:"x"`
		Y    int    `json:"y"`
		W    int    `json:"w"`
		H    int    `json:"h"`
	}
	names := map[uint8]string{
		frame.WidgetClock: "clock", frame.WidgetWifi: "wifi",
		frame.WidgetClimate: "climate", frame.WidgetPower: "power",
	}
	out := struct {
		Width    int      `json:"width"`
		Height   int      `json:"height"`
		Flags    uint8    `json:"flags"`
		Cursor   int      `json:"cursor_row"`
		Style    int      `json:"cursor_style"`
		Rows     int      `json:"row_count"`
		Footer   int      `json:"footer_count"`
		Widgets  []widget `json:"widgets"`
		Bitmap   int      `json:"bitmap_bytes"`
		Checksum uint32   `json:"crc32"`
		RowIDs   []string `json:"row_ids"`
	}{
		Width: int(f.Width), Height: int(f.Height), Flags: f.Flags,
		Cursor: int(f.CursorRow), Style: int(f.CursorStyle),
		Rows: len(f.Rows), Footer: len(f.Footer),
		Bitmap: len(f.Bitmap), Checksum: f.EncodedChecksum,
	}
	for _, w := range f.Widgets {
		out.Widgets = append(out.Widgets, widget{
			Kind: names[w.Kind], X: int(w.X), Y: int(w.Y), W: int(w.W), H: int(w.H),
		})
	}
	for _, row := range f.Rows {
		out.RowIDs = append(out.RowIDs, shortID(row.UUID))
	}
	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	return enc.Encode(out)
}

func shortID(id [16]byte) string {
	return fmt.Sprintf("%x-%x-%x-%x-%x", id[0:4], id[4:6], id[6:8], id[8:10], id[10:16])
}

func runSim(args []string) error {
	fs := flag.NewFlagSet("sim", flag.ExitOnError)
	db := fs.String("db", "", "database path")
	path := fs.String("ops", "", "ops file (positional also accepted)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *path == "" && fs.NArg() == 1 {
		*path = fs.Arg(0)
	}
	if *path == "" {
		return fmt.Errorf("usage: todayd sim [--db path] <ops.jsonl>")
	}
	st, err := openStore(*db)
	if err != nil {
		return err
	}
	defer st.Close()
	f, err := os.Open(*path)
	if err != nil {
		return err
	}
	defer f.Close()
	var applied, dup, failed int
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 64*1024), 1<<20)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		var op struct {
			OpID   string `json:"op_id"`
			ItemID string `json:"item_id"`
			Status string `json:"status"`
		}
		if err := json.Unmarshal([]byte(line), &op); err != nil {
			failed++
			fmt.Fprintf(os.Stderr, "skip %q: %v\n", line, err)
			continue
		}
		result, err := st.ApplyOp(context.Background(), op.OpID, "sim", op.ItemID, op.Status)
		if err != nil {
			failed++
			fmt.Fprintf(os.Stderr, "apply %s: %v\n", op.ItemID, err)
			continue
		}
		switch result {
		case store.AckApplied:
			applied++
		case store.AckDuplicate:
			dup++
		default:
			failed++
			fmt.Fprintf(os.Stderr, "skip %s: no such open item\n", op.ItemID)
		}
	}
	if err := sc.Err(); err != nil {
		return err
	}
	fmt.Printf("applied=%d duplicates=%d failed=%d\n", applied, dup, failed)
	return nil
}

func runPasswd(args []string) error {
	fs := flag.NewFlagSet("passwd", flag.ExitOnError)
	db := fs.String("db", "", "database path")
	if err := fs.Parse(args); err != nil {
		return err
	}
	raw, err := io.ReadAll(bufio.NewReader(os.Stdin))
	if err != nil {
		return err
	}
	pw := strings.TrimSpace(string(raw))
	if pw == "" {
		return fmt.Errorf("empty password")
	}
	st, err := openStore(*db)
	if err != nil {
		return err
	}
	defer st.Close()
	srv, err := server.New(st, server.Config{})
	if err != nil {
		return err
	}
	if err := srv.SetPassword(context.Background(), pw); err != nil {
		return err
	}
	fmt.Println("password updated; every session was signed out")
	return nil
}
