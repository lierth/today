package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"today/internal/release"
	"today/internal/server"
)

// builtinPublicKey can be stamped at build time via -ldflags to verify
// SHA256SUMS.sig during `todayd update`.
var builtinPublicKey = ""

func runUpdate(args []string) error {
	fs := flag.NewFlagSet("update", flag.ContinueOnError)
	checkOnly := fs.Bool("check", false, "only check for updates without downloading")
	feed := fs.String("feed", "", "override update feed URL")
	if err := fs.Parse(args); err != nil {
		return err
	}
	targetFeed := strings.TrimSpace(*feed)
	if targetFeed == "" {
		targetFeed = release.DefaultUpdateFeed
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	client := &http.Client{Timeout: 30 * time.Second}
	rel, err := release.FetchLatestRelease(ctx, client, targetFeed)
	if err != nil {
		return fmt.Errorf("%s", release.ExplainUpdateError(err))
	}

	fmt.Printf("当前版本：%s\n最新版本：%s\n", server.BuildVersion, rel.Version)
	hasUpdate := release.IsNewer(rel.Version, server.BuildVersion, false)
	if !hasUpdate {
		fmt.Println("已是最新版本。")
		return nil
	}
	fmt.Printf("发现新版本 %s（%s）\n", rel.Version, rel.PageURL)
	if *checkOnly {
		return nil
	}

	assetName, assetURL := pickTodaydAsset(rel, runtime.GOOS, runtime.GOARCH)
	if assetURL == "" {
		return fmt.Errorf("当前发布未包含适用于 %s/%s 的 todayd 二进制资产", runtime.GOOS, runtime.GOARCH)
	}

	sums, err := fetchUpdateSums(ctx, client, rel.AssetsBase)
	if err != nil {
		return fmt.Errorf("校验清单下载失败：%s", release.ExplainUpdateError(err))
	}

	exe, err := os.Executable()
	if err != nil {
		return fmt.Errorf("无法定位当前可执行文件：%w", err)
	}
	exe, _ = filepath.EvalSymlinks(exe)
	stageDir, err := os.MkdirTemp(filepath.Dir(exe), ".todayd-update-*")
	if err != nil {
		return fmt.Errorf("无法创建临时更新目录：%w", err)
	}
	defer os.RemoveAll(stageDir)
	downloadPath := filepath.Join(stageDir, assetName)
	bakPath := exe + ".bak"

	fmt.Printf("正在下载 %s ...\n", assetName)
	if _, err := release.Download(ctx, client, assetURL, downloadPath, nil); err != nil {
		return fmt.Errorf("下载失败：%s", release.ExplainUpdateError(err))
	}
	if err := release.VerifyArchive(downloadPath, sums); err != nil {
		return fmt.Errorf("校验失败：%w", err)
	}
	if err := os.Chmod(downloadPath, 0o755); err != nil {
		return err
	}

	_ = os.Remove(bakPath)
	if err := os.Rename(exe, bakPath); err != nil {
		return fmt.Errorf("备份当前程序失败：%w", err)
	}
	if err := os.Rename(downloadPath, exe); err != nil {
		_ = os.Rename(bakPath, exe)
		return fmt.Errorf("替换程序失败，已自动回滚：%w", err)
	}
	_ = os.Remove(bakPath)
	fmt.Printf("已更新至 %s，请通过 systemd / launchd 重启 todayd 服务生效。\n", rel.Version)
	return nil
}

func pickTodaydAsset(rel *release.LatestRelease, goos, goarch string) (string, string) {
	if rel == nil {
		return "", ""
	}
	want := fmt.Sprintf("todayd-%s-%s", goos, goarch)
	for _, a := range rel.Assets {
		if a.Name == want {
			return a.Name, a.URL
		}
	}
	if rel.AssetsBase != "" {
		return want, rel.AssetsBase + "/" + want
	}
	return "", ""
}

func fetchUpdateSums(ctx context.Context, client *http.Client, baseURL string) (release.Sums, error) {
	if baseURL == "" {
		return nil, fmt.Errorf("missing release assets base")
	}
	if strings.TrimSpace(builtinPublicKey) != "" {
		pub, err := release.LoadPublicKey(strings.TrimSpace(builtinPublicKey))
		if err != nil {
			return nil, err
		}
		return release.FetchSignedSums(ctx, client, baseURL, pub)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, baseURL+"/SHA256SUMS", nil)
	if err != nil {
		return nil, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, &release.HTTPError{StatusCode: resp.StatusCode}
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	return release.ParseSums(data)
}
