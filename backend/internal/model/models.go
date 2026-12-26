package model

import "time"

const FolderMimeType = "application/vnd.google-apps.folder"

type Owner struct {
	ID             int64     `json:"id"`
	UserHandle     []byte    `json:"-"`
	OwnerEmail     string    `json:"ownerEmail"`
	DisplayName    string    `json:"displayName"`
	AccentColor    string    `json:"accentColor"`
	PassphraseHash string    `json:"-"`
	CreatedAt      time.Time `json:"createdAt"`
}

type PasskeyRecord struct {
	ID             int64      `json:"id"`
	MemberID       *int64     `json:"memberId,omitempty"`
	CredentialID   []byte     `json:"-"`
	CredentialJSON []byte     `json:"-"`
	Name           string     `json:"name"`
	CreatedAt      time.Time  `json:"createdAt"`
	LastUsedAt     *time.Time `json:"lastUsedAt"`
}

type Account struct {
	ID               int64      `json:"id"`
	Provider         string     `json:"provider"` // "gdrive" (extensible for r2/s3/local)
	Email            string     `json:"email"`
	DisplayName      string     `json:"displayName"`
	AvatarURL        string     `json:"avatarUrl"`
	EncryptedToken   []byte     `json:"-"`
	RootFolderID     string     `json:"rootFolderId"`
	StartPageToken   string     `json:"-"`
	WebhookChannelID string     `json:"-"`
	WebhookResource  string     `json:"-"`
	WebhookExpiresAt *time.Time `json:"webhookExpiresAt,omitempty"`
	SyncStatus       string     `json:"syncStatus"` // idle | syncing | error
	LastSyncError    string     `json:"lastSyncError,omitempty"`
	IndexedCount     int        `json:"indexedCount"`
	StorageUsed      int64      `json:"storageUsed"`
	StorageLimit     int64      `json:"storageLimit"`
	LastFullSyncAt   *time.Time `json:"lastFullSyncAt"`
	LastDeltaSyncAt  *time.Time `json:"lastDeltaSyncAt"`
	MediaDatesSynced   bool       `json:"-"`
	MediaGeoSynced     bool       `json:"-"`
	AutoCleanTrashDays int        `json:"autoCleanTrashDays"`
	CreatedAt          time.Time  `json:"createdAt"`
}

type FileRecord struct {
	ID            string     `json:"id"`
	AccountID     int64      `json:"accountId"`
	Name          string     `json:"name"`
	MimeType      string     `json:"mimeType"`
	FileType      string     `json:"fileType"`
	IsFolder      bool       `json:"isFolder"`
	ParentID      string     `json:"parentId"`
	ParentName    string     `json:"parentName,omitempty"`
	Size          int64      `json:"size"`
	ItemCount     int        `json:"itemCount,omitempty"`
	Starred       bool       `json:"starred"`
	Trashed       bool       `json:"trashed"`
	Shared        bool       `json:"shared"`
	OwnedByMe     bool       `json:"ownedByMe"`
	CanRename     bool       `json:"canRename"`
	CanMove       bool       `json:"canMove"`
	CanTrash      bool       `json:"canTrash"`
	CanDelete     bool       `json:"canDelete"`
	Protected     bool       `json:"protected"`
	ModifiedTime     *time.Time `json:"modifiedTime"`
	CreatedTime      *time.Time `json:"createdTime"`
	MediaDateChecked bool       `json:"-"`
	Latitude         *float64   `json:"latitude,omitempty"`
	Longitude        *float64   `json:"longitude,omitempty"`
	PlaceName        string     `json:"placeName,omitempty"`
	MediaGeoChecked  bool       `json:"-"`
	WebViewLink      string     `json:"webViewLink"`
	ThumbnailLink string     `json:"thumbnailLink"`
	MD5Checksum   string     `json:"md5Checksum"`
	Tags          []Tag      `json:"tags,omitempty"`
}

type Breadcrumb struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	IsFolder bool   `json:"isFolder"`
	FileType string `json:"fileType,omitempty"`
}

type FolderCounts struct {
	All     int `json:"all"`
	Photos  int `json:"photos"`
	Recent  int `json:"recent"`
	Starred int `json:"starred"`
	Shares  int `json:"shares"`
	Trash   int `json:"trash"`
}

type FaceBox struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	W float64 `json:"w"`
	H float64 `json:"h"`
}

type PersonCluster struct {
	ID          int64    `json:"id"`
	Name        string   `json:"name"`
	CoverFileID string   `json:"coverFileId"`
	FaceBox     *FaceBox `json:"faceBox,omitempty"`
	PhotoCount  int      `json:"photoCount"`
	FileIDs     []string `json:"fileIds"`
}

type PersonPairSuggestion struct {
	ClusterA int64   `json:"clusterA"`
	ClusterB int64   `json:"clusterB"`
	Distance float64 `json:"distance"`
}

type PeopleSummary struct {
	People         []PersonCluster        `json:"people"`
	Suggestions    []PersonPairSuggestion `json:"suggestions"`
	ScannedFileIDs []string               `json:"scannedFileIds"`
}

type Member struct {
	ID                  int64      `json:"id"`
	AccountID           int64      `json:"accountId"`
	DisplayName         string     `json:"displayName"`
	AccentColor         string     `json:"accentColor"`
	HomeFolderID        string     `json:"homeFolderId"`
	HomeFolderName      string     `json:"homeFolderName,omitempty"`
	WritableFolderIDs   []string   `json:"writableFolderIds"`
	WritableFolderNames []string   `json:"writableFolderNames,omitempty"`
	AccessMode          string     `json:"accessMode"`
	CanTrashOwn         bool       `json:"canTrashOwn"`
	PassphraseHash      string     `json:"-"`
	Active              bool       `json:"active"`
	CreatedAt           time.Time  `json:"createdAt"`
	LastLoginAt         *time.Time `json:"lastLoginAt"`
}

func (m *Member) EffectiveWritableFolders() []string {
	seen := make(map[string]struct{})
	out := make([]string, 0, len(m.WritableFolderIDs)+1)
	if m.AccessMode == "sandbox" && m.HomeFolderID != "" {
		seen[m.HomeFolderID] = struct{}{}
		out = append(out, m.HomeFolderID)
	}
	for _, id := range m.WritableFolderIDs {
		if id == "" {
			continue
		}
		if _, dup := seen[id]; !dup {
			seen[id] = struct{}{}
			out = append(out, id)
		}
	}
	return out
}

type Tag struct {
	ID        int64  `json:"id"`
	AccountID int64  `json:"accountId"`
	Name      string `json:"name"`
	Color     string `json:"color"`
	FileCount int    `json:"fileCount,omitempty"`
}

type ShareLink struct {
	ID            int64      `json:"id"`
	AccountID     int64      `json:"accountId"`
	Slug          string     `json:"slug"`
	FileID        string     `json:"fileId"`
	FileName      string     `json:"fileName,omitempty"`
	FileMimeType  string     `json:"fileMimeType,omitempty"`
	FileSize      int64      `json:"fileSize,omitempty"`
	IsFolder      bool       `json:"isFolder"`
	HasPassword   bool       `json:"hasPassword"`
	PasswordHash  string     `json:"-"`
	ExpiresAt     *time.Time `json:"expiresAt"`
	DownloadCount int        `json:"downloadCount"`
	CreatedAt     time.Time  `json:"createdAt"`
}
