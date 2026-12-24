package realtime

import (
	"testing"
	"time"
)

func TestBrokerPubSub(t *testing.T) {
	b := NewBroker()
	ch, cancel := b.Subscribe()
	defer cancel()

	b.Publish(Event{Type: "files_updated", AccountID: 1, Detail: "upload"})

	select {
	case msg := <-ch:
		if len(msg) == 0 {
			t.Fatal("expected non-empty event payload")
		}
	case <-time.After(time.Second):
		t.Fatal("timed out waiting for SSE broker event")
	}
}
