package server

import (
	"context"
	"net/http"
	"testing"
	"today/internal/store"
)

func TestCategoryAndTrashAPI(t *testing.T) {
	e := newTestEnv(t)
	response := e.apiCall("GET", "/api/v2/categories", nil)
	response.Body.Close()
	if response.StatusCode != http.StatusUnauthorized {
		t.Fatal("category list bypasses authentication")
	}
	e.login(e.password())
	var category store.Category
	e.apiJSON("POST", "/api/v2/categories", map[string]string{"name": "学习"}, &category)
	var item store.Item
	e.apiJSON("POST", "/api/v2/items", map[string]string{"title": "阅读", "category_id": category.ID}, &item)
	if item.CategoryID != category.ID {
		t.Fatal("create lost category")
	}
	e.apiJSON("DELETE", "/api/v2/items/"+item.ID, nil, nil)
	var trash []store.Item
	e.apiJSON("GET", "/api/v2/trash", nil, &trash)
	if len(trash) != 1 {
		t.Fatal("deleted item missing from trash")
	}
	e.apiJSON("POST", "/api/v2/items/"+item.ID+"/restore", nil, &item)
	if _, err := e.st.Item(context.Background(), item.ID); err != nil {
		t.Fatal(err)
	}
	e.apiJSON("DELETE", "/api/v2/categories/"+category.ID, nil, nil)
	live, err := e.st.Item(context.Background(), item.ID)
	if err != nil || live.CategoryID != "" {
		t.Fatal("deleting category damaged item", err)
	}
}

func TestSearchFilters(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())
	var category store.Category
	e.apiJSON("POST", "/api/v2/categories", map[string]string{"name": "学习"}, &category)
	var item store.Item
	e.apiJSON("POST", "/api/v2/items", map[string]string{"title": "阅读", "category_id": category.ID, "description": "chapter 5"}, &item)
	e.apiJSON("PATCH", "/api/v2/items/"+item.ID, map[string]string{"status": "done"}, nil)
	e.apiJSON("POST", "/api/v2/items", map[string]string{"title": "chapter 4"}, nil)
	for query, want := range map[string]string{
		"category=" + category.ID:                            "阅读",
		"category=" + category.ID + "&status=done&q=chapter": "阅读",
		"category=" + category.ID + "&status=open":           "",
		"category=none":                                      "chapter 4",
		"status=open&q=chapter":                              "chapter 4",
		"status=done&offset=1":                               "",
	} {
		var response struct{ Groups []Group }
		e.apiJSON("GET", "/api/v2/search?"+query, nil, &response)
		if want == "" && len(response.Groups) == 0 {
			continue
		}
		if len(response.Groups) != 1 || len(response.Groups[0].Items) != 1 || response.Groups[0].Items[0].Title != want {
			t.Errorf("search %s: got %+v, want %q", query, response.Groups, want)
		}
	}
}

func TestSearchPages(t *testing.T) {
	e := newTestEnv(t)
	e.login(e.password())
	for range 101 {
		if _, err := e.st.CreateItem(context.Background(), store.Item{Title: "读书"}, nil); err != nil {
			t.Fatal(err)
		}
	}
	var page struct {
		Groups []Group
		More   bool
	}
	e.apiJSON("GET", "/api/v2/search?status=open", nil, &page)
	if !page.More || len(page.Groups) != 1 || len(page.Groups[0].Items) != 100 {
		t.Fatal("expected 100 results and another page")
	}
	seen := make(map[string]bool)
	for _, row := range page.Groups[0].Items {
		seen[row.ID] = true
	}
	e.apiJSON("GET", "/api/v2/search?status=open&offset=100", nil, &page)
	if page.More || len(page.Groups) != 1 || len(page.Groups[0].Items) != 1 || seen[page.Groups[0].Items[0].ID] {
		t.Fatal("expected one new result on the last page")
	}
}
