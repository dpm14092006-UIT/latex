package service

import (
	"container/list"
	"sync"
)

type cacheEntry struct {
	layout string
	key    string
	data   []byte
}

type pdfCache struct {
	mu    sync.Mutex
	items map[string]*list.Element
	order *list.List
	bytes int
	hits  int
}

func newPDFCache() *pdfCache {
	return &pdfCache{items: make(map[string]*list.Element), order: list.New()}
}

func (c *pdfCache) get(key string) []byte { return c.getLayout(key, nil) }
func (c *pdfCache) getLayout(key string, out *string) []byte {
	c.mu.Lock()
	defer c.mu.Unlock()
	element := c.items[key]
	if element == nil {
		return nil
	}
	c.order.MoveToBack(element)
	if out != nil {
		*out = element.Value.(*cacheEntry).layout
	}
	return element.Value.(*cacheEntry).data
}

func (c *pdfCache) hit() {
	c.mu.Lock()
	c.hits++
	c.mu.Unlock()
}

func (c *pdfCache) put(key string, data []byte) { c.putLayout(key, data, "") }
func (c *pdfCache) putLayout(key string, data []byte, layout string) {
	if len(data) > maxCacheBytes {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if previous := c.items[key]; previous != nil {
		c.bytes -= len(previous.Value.(*cacheEntry).data)
		c.order.Remove(previous)
		delete(c.items, key)
	}
	for c.bytes+len(data) > maxCacheBytes || c.order.Len() >= maxCacheEntries {
		oldest := c.order.Front()
		if oldest == nil {
			break
		}
		entry := oldest.Value.(*cacheEntry)
		c.bytes -= len(entry.data)
		delete(c.items, entry.key)
		c.order.Remove(oldest)
	}
	copyOfData := append([]byte(nil), data...)
	element := c.order.PushBack(&cacheEntry{key: key, layout: layout, data: copyOfData})
	c.items[key] = element
	c.bytes += len(copyOfData)
}

func (c *pdfCache) stats() (int, int, int) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.bytes, c.order.Len(), c.hits
}
