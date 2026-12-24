package crypto

import (
	"bytes"
	"strings"
	"testing"
	"time"
)

func TestEncryptDecryptRoundTrip(t *testing.T) {
	key := DeriveKey("my-strong-test-key-at-least-32-chars")
	plain := []byte(`{"access_token":"ya29.test","refresh_token":"1//test"}`)

	enc, err := Encrypt(key, plain)
	if err != nil {
		t.Fatalf("encrypt failed: %v", err)
	}
	if bytes.Equal(enc, plain) {
		t.Fatal("ciphertext must not equal plaintext")
	}

	dec, err := Decrypt(key, enc)
	if err != nil {
		t.Fatalf("decrypt failed: %v", err)
	}
	if !bytes.Equal(dec, plain) {
		t.Fatalf("round-trip mismatch: got %q", string(dec))
	}

	// Tamper detection
	enc[len(enc)-1] ^= 0xff
	if _, err := Decrypt(key, enc); err == nil {
		t.Fatal("expected tampered ciphertext to fail decryption")
	}
}

func TestArgon2idPassphrase(t *testing.T) {
	hash, err := HashArgon2id("my-personal-passphrase")
	if err != nil {
		t.Fatalf("hash failed: %v", err)
	}
	if !VerifyArgon2id(hash, "my-personal-passphrase") {
		t.Fatal("expected valid passphrase to verify")
	}
	if VerifyArgon2id(hash, "wrong-passphrase") {
		t.Fatal("expected wrong passphrase to fail")
	}
}

func TestSignVerifyToken(t *testing.T) {
	tok, err := SignToken("secret-key", "owner:you@gmail.com", time.Minute)
	if err != nil {
		t.Fatalf("sign failed: %v", err)
	}
	sub, ok := VerifyToken("secret-key", tok)
	if !ok || sub != "owner:you@gmail.com" {
		t.Fatalf("verify failed: ok=%v sub=%q", ok, sub)
	}
	if _, ok := VerifyToken("wrong-secret", tok); ok {
		t.Fatal("expected wrong secret to fail")
	}
}

func TestGenerateRecoveryPhrase(t *testing.T) {
	phrase, err := GenerateRecoveryPhrase()
	if err != nil {
		t.Fatalf("generate phrase failed: %v", err)
	}
	words := strings.Fields(phrase)
	if len(words) != 12 {
		t.Fatalf("expected 12 BIP-39 words, got %d (%q)", len(words), phrase)
	}
	if NormalizePhrase("  "+strings.ToUpper(phrase)+"  ") != phrase {
		t.Fatal("NormalizePhrase did not normalize case/whitespace")
	}
}
