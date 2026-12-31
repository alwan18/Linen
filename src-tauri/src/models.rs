use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Asset {
    pub id: String,
    pub title: String,
    pub filename: String,
    pub file_path: String,
    pub seed_url: Option<String>,
    pub poster_url: Option<String>,
    pub notes: String,
    pub url: String,
    pub dimensions: String,
    pub size: String,
    pub size_bytes: u64,
    pub asset_type: String,
    pub duration: Option<String>,
    pub imported: String,
    pub rating: i32,
    pub folder: String,
    pub collection_group: String,
    pub tags: Vec<String>,
    pub colors: Vec<String>,
    pub tone: String,
    pub height: i32,
    pub bookmarked: bool,
    pub trashed: bool,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: String,
    pub name: String,
    pub parent: Option<String>,
    pub icon: String,
    pub sort_order: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncInfo {
    pub vault_path: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub vault_session: String,
    pub last_synced_label: String,
    pub total_assets: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultState {
    pub assets: Vec<Asset>,
    pub collections: Vec<Collection>,
    pub sync: SyncInfo,
    pub theme: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recovery_notice: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpConfigInfo {
    pub binary_path: String,
    pub vault_path: String,
    pub config_json: String,
    pub binary_built: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetUpdatePayload {
    pub id: String,
    pub title: Option<String>,
    pub notes: Option<String>,
    pub url: Option<String>,
    pub dimensions: Option<String>,
    pub duration: Option<String>,
    pub rating: Option<i32>,
    pub folder: Option<String>,
    pub collection_group: Option<String>,
    pub bookmarked: Option<bool>,
    pub trashed: Option<bool>,
}
