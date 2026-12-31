package host

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

const remoteTokenFileName = "remote.token"

func remoteTokenPath(dataDir string) string {
	return filepath.Join(dataDir, remoteTokenFileName)
}

// saveRemoteToken persists the remote Bearer token to <dataDir>/remote.token
// with owner-only permissions (0600 inside a 0700 directory), never config.json.
func saveRemoteToken(dataDir, token string) error {
	token = strings.TrimSpace(token)
	if token == "" {
		return errors.New("远程访问令牌为空")
	}
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return fmt.Errorf("无法创建数据目录：%w", err)
	}
	tmp, err := os.CreateTemp(dataDir, ".remote-token-*")
	if err != nil {
		return fmt.Errorf("无法写入远程访问令牌：%w", err)
	}
	name := tmp.Name()
	defer func() { _ = os.Remove(name) }()
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("无法设置令牌文件权限：%w", err)
	}
	if _, err := tmp.WriteString(token + "\n"); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("无法写入远程访问令牌：%w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("无法保存远程访问令牌：%w", err)
	}
	if err := os.Rename(name, remoteTokenPath(dataDir)); err != nil {
		return fmt.Errorf("无法保存远程访问令牌：%w", err)
	}
	return nil
}

func loadRemoteToken(dataDir string) (string, error) {
	if strings.TrimSpace(dataDir) == "" {
		return "", fs.ErrNotExist
	}
	b, err := os.ReadFile(remoteTokenPath(dataDir))
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(b)), nil
}
