export interface Asset {
  id: string;
  title: string;
  filename: string;
  filePath: string;
  seedUrl?: string | null;
  posterUrl?: string | null;
  notes: string;
  url: string;
  dimensions: string;
  size: string;
  sizeBytes: number;
  assetType: string;
  duration?: string | null;
  imported: string;
  rating: number;
  folder: string;
  collectionGroup: string;
  tags: string[];
  colors: string[];
  tone: string;
  height: number;
  bookmarked: boolean;
  trashed: boolean;
  sha256: string;
}

export interface Collection {
  id: string;
  name: string;
  parent?: string | null;
  icon: string;
  sortOrder: number;
}

export interface SyncInfo {
  vaultPath: string;
  isGoogleDrive: boolean;
  detectedDrivePath?: string | null;
  lastSyncedLabel: string;
  totalAssets: number;
}

export interface VaultState {
  assets: Asset[];
  collections: Collection[];
  sync: SyncInfo;
  theme: 'dark' | 'light';
}

export interface AssetUpdatePayload {
  id: string;
  title?: string;
  notes?: string;
  url?: string;
  rating?: number;
  folder?: string;
  collectionGroup?: string;
  bookmarked?: boolean;
  trashed?: boolean;
}
