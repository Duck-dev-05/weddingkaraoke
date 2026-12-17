use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

pub const SEARCH_CACHE_TTL_SECS: u64 = 30 * 60;
pub const SEARCH_CACHE_MAX_ENTRIES: usize = 60;
const MAX_FAILOVER_ATTEMPTS: usize = 8;
const HTTP_TIMEOUT_SECS: u64 = 10;
const YT_API_BASE: &str = "https://www.googleapis.com/youtube/v3";

/// Credential passed from the operator frontend. API keys stay in Rust memory
/// and are never sent back to the guest page.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GuestYouTubeCredential {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub label: String,
    pub key: String,
    #[serde(rename = "quotaProjectId", alias = "quota_project_id", default)]
    pub quota_project_id: Option<String>,
    #[serde(default)]
    pub disabled: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct GuestSong {
    pub video_id: String,
    pub title: String,
    pub channel: String,
    pub thumbnail_url: String,
    pub duration_seconds: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SearchFailureKind {
    InvalidQuery,
    MissingCredentials,
    InvalidCredentials,
    QuotaExceeded,
    Network,
    ApiError,
}

impl SearchFailureKind {
    pub fn code(self) -> &'static str {
        match self {
            SearchFailureKind::InvalidQuery => "BAD_REQUEST",
            SearchFailureKind::MissingCredentials => "NOT_CONFIGURED",
            SearchFailureKind::InvalidCredentials => "INVALID_CREDENTIALS",
            SearchFailureKind::QuotaExceeded => "QUOTA_EXCEEDED",
            SearchFailureKind::Network => "NETWORK_ERROR",
            SearchFailureKind::ApiError => "API_ERROR",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GuestSearchFailure {
    pub kind: SearchFailureKind,
    pub message: String,
}

impl GuestSearchFailure {
    fn new(kind: SearchFailureKind, message: &str) -> Self {
        Self {
            kind,
            message: message.to_string(),
        }
    }
}

#[derive(Debug, Clone)]
pub struct HttpApiResponse {
    pub status: u16,
    pub body: String,
}

pub type HttpGet = Arc<dyn Fn(&str) -> Result<HttpApiResponse, String> + Send + Sync>;
type Clock = Arc<dyn Fn() -> u64 + Send + Sync>;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct GuestSearchAvailability {
    pub configured: bool,
    pub available: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CredentialState {
    Standby,
    Active,
    QuotaExhausted,
    Invalid,
    Error,
}

struct CredentialRuntime {
    credential: GuestYouTubeCredential,
    state: CredentialState,
    changed_at: u64,
}

struct CacheEntry {
    query_key: String,
    created_at: u64,
    expires_at: u64,
    songs: Vec<GuestSong>,
}

struct InFlight {
    result: Mutex<Option<Result<Vec<GuestSong>, GuestSearchFailure>>>,
    ready: Condvar,
}

pub struct GuestYouTubeSearch {
    credentials: Mutex<Vec<CredentialRuntime>>,
    configured_count: Mutex<usize>,
    cache: Mutex<Vec<CacheEntry>>,
    in_flight: Mutex<HashMap<String, Arc<InFlight>>>,
    http_get: HttpGet,
    clock: Clock,
}

impl GuestYouTubeSearch {
    pub fn new(credentials: Vec<GuestYouTubeCredential>) -> Self {
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(5))
            .timeout(Duration::from_secs(HTTP_TIMEOUT_SECS))
            .build();
        let http_get: HttpGet = Arc::new(move |url: &str| match agent.get(url).call() {
            Ok(response) => Ok(HttpApiResponse {
                status: response.status(),
                body: response.into_string().unwrap_or_default(),
            }),
            Err(ureq::Error::Status(status, response)) => Ok(HttpApiResponse {
                status,
                body: response.into_string().unwrap_or_default(),
            }),
            Err(error) => Err(error.to_string()),
        });
        Self::with_transport(
            credentials,
            http_get,
            Arc::new(|| {
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0)
            }),
        )
    }

    pub fn with_transport(
        credentials: Vec<GuestYouTubeCredential>,
        http_get: HttpGet,
        clock: Clock,
    ) -> Self {
        let runtime = build_credentials(credentials);
        let configured_count = runtime.len();
        Self {
            credentials: Mutex::new(runtime),
            configured_count: Mutex::new(configured_count),
            cache: Mutex::new(Vec::new()),
            in_flight: Mutex::new(HashMap::new()),
            http_get,
            clock,
        }
    }

    pub fn replace_credentials(&self, credentials: Vec<GuestYouTubeCredential>) {
        let runtime = build_credentials(credentials);
        let count = runtime.len();
        *self.credentials.lock().unwrap() = runtime;
        *self.configured_count.lock().unwrap() = count;
    }

    pub fn availability(&self) -> GuestSearchAvailability {
        let configured = *self.configured_count.lock().unwrap() > 0;
        let now = (self.clock)();
        let mut credentials = self.credentials.lock().unwrap();
        recover_quota_states(&mut credentials, now);
        let available = credentials
            .iter()
            .any(|entry| matches!(entry.state, CredentialState::Standby | CredentialState::Active | CredentialState::Error));
        GuestSearchAvailability {
            configured,
            available,
        }
    }

    pub fn search(&self, query: &str) -> Result<Vec<GuestSong>, GuestSearchFailure> {
        let query = query.trim();
        if query.is_empty() {
            return Err(GuestSearchFailure::new(
                SearchFailureKind::InvalidQuery,
                "Query is required",
            ));
        }
        if *self.configured_count.lock().unwrap() == 0 {
            return Err(GuestSearchFailure::new(
                SearchFailureKind::MissingCredentials,
                "YouTube search is not configured.",
            ));
        }

        let cache_key = normalize_query_key(query);
        let now = (self.clock)();
        if let Some(songs) = self.cache_get(&cache_key, now) {
            return Ok(songs);
        }

        let (existing, is_owner) = {
            let mut map = self.in_flight.lock().unwrap();
            if let Some(existing) = map.get(&cache_key) {
                (Some(existing.clone()), false)
            } else {
                let entry = Arc::new(InFlight {
                    result: Mutex::new(None),
                    ready: Condvar::new(),
                });
                map.insert(cache_key.clone(), entry.clone());
                (Some(entry), true)
            }
        };

        if !is_owner {
            let entry = existing.unwrap();
            let mut guard = entry.result.lock().unwrap();
            loop {
                if let Some(result) = guard.clone() {
                    return result;
                }
                guard = entry.ready.wait(guard).unwrap();
            }
        }

        let entry = existing.unwrap();
        let now = (self.clock)();
        if let Some(songs) = self.cache_get(&cache_key, now) {
            finish_in_flight(&self.in_flight, &cache_key, &entry, Ok(songs.clone()));
            return Ok(songs);
        }

        let result = self.execute_search(query);
        if let Ok(ref songs) = result {
            self.cache_put(&cache_key, songs.clone(), now);
        }
        finish_in_flight(&self.in_flight, &cache_key, &entry, result.clone());
        result
    }

    fn execute_search(&self, query: &str) -> Result<Vec<GuestSong>, GuestSearchFailure> {
        let search_url = format!(
            "{}/search?part=snippet&q={}&type=video&maxResults=10",
            YT_API_BASE,
            url_encode(query)
        );
        let search_body = self.get_json_with_failover(&search_url)?;
        let items = search_body
            .get("items")
            .and_then(|value| value.as_array())
            .cloned()
            .unwrap_or_default();

        let mut video_ids: Vec<String> = Vec::new();
        for item in &items {
            if let Some(id) = item
                .get("id")
                .and_then(|id| id.get("videoId"))
                .and_then(|value| value.as_str())
            {
                if !video_ids.iter().any(|existing| existing == id) {
                    video_ids.push(id.to_string());
                }
            }
        }
        if video_ids.is_empty() {
            return Ok(Vec::new());
        }

        let details_url = format!(
            "{}/videos?part=snippet,contentDetails&id={}",
            YT_API_BASE,
            url_encode(&video_ids.join(","))
        );
        let details_body = self.get_json_with_failover(&details_url)?;
        let details_items = details_body
            .get("items")
            .and_then(|value| value.as_array())
            .cloned()
            .unwrap_or_default();

        let mut results = Vec::new();
        for detail in &details_items {
            let Some(video_id) = detail.get("id").and_then(|id| id.as_str()) else {
                continue;
            };
            let snippet = detail.get("snippet");
            let title = snippet
                .and_then(|s| s.get("title"))
                .and_then(|t| t.as_str())
                .unwrap_or("");
            let channel = snippet
                .and_then(|s| s.get("channelTitle"))
                .and_then(|c| c.as_str())
                .unwrap_or("");
            let thumbnails = snippet.and_then(|s| s.get("thumbnails"));
            let thumbnail_url = thumbnails
                .and_then(|t| t.get("medium"))
                .and_then(|m| m.get("url"))
                .and_then(|u| u.as_str())
                .or_else(|| {
                    thumbnails
                        .and_then(|t| t.get("default"))
                        .and_then(|d| d.get("url"))
                        .and_then(|u| u.as_str())
                })
                .unwrap_or("");
            let duration = detail
                .get("contentDetails")
                .and_then(|c| c.get("duration"))
                .and_then(|d| d.as_str())
                .unwrap_or("PT0S");
            results.push(GuestSong {
                video_id: video_id.to_string(),
                title: title.to_string(),
                channel: channel.to_string(),
                thumbnail_url: thumbnail_url.to_string(),
                duration_seconds: parse_iso_duration(duration),
            });
        }
        Ok(results)
    }

    fn get_json_with_failover(&self, base_url: &str) -> Result<serde_json::Value, GuestSearchFailure> {
        let mut attempted_keys: HashSet<String> = HashSet::new();
        let mut attempted_projects: HashSet<String> = HashSet::new();
        let mut attempts = 0usize;

        loop {
            if attempts >= MAX_FAILOVER_ATTEMPTS {
                return Err(GuestSearchFailure::new(
                    SearchFailureKind::QuotaExceeded,
                    "YouTube search quota is exhausted. Please try again later.",
                ));
            }
            let now = (self.clock)();
            let Some(candidate) = self.pick_credential(&attempted_keys, &attempted_projects, now) else {
                return Err(self.unavailable_failure(now));
            };
            attempts += 1;
            attempted_keys.insert(candidate.key.clone());

            let url = format!("{}&key={}", base_url, url_encode(&candidate.key));
            let response = match (self.http_get)(&url) {
                Ok(response) => response,
                Err(_) => {
                    self.mark_key_state(&candidate.key, CredentialState::Error, now);
                    return Err(GuestSearchFailure::new(
                        SearchFailureKind::Network,
                        "Cannot reach YouTube. Please try again.",
                    ));
                }
            };

            if response.status == 200 {
                match serde_json::from_str::<serde_json::Value>(&response.body) {
                    Ok(value) => {
                        self.mark_key_state(&candidate.key, CredentialState::Active, now);
                        return Ok(value);
                    }
                    Err(_) => {
                        self.mark_key_state(&candidate.key, CredentialState::Error, now);
                        return Err(GuestSearchFailure::new(
                            SearchFailureKind::ApiError,
                            "YouTube returned an invalid response.",
                        ));
                    }
                }
            }

            let error_kind = classify_api_error(response.status, &response.body);
            match error_kind {
                ApiErrorKind::Quota => {
                    let project = candidate.quota_project_id.clone();
                    self.mark_quota_exhausted(&candidate.key, project.as_deref(), now);
                    match project {
                        Some(project_id) => {
                            attempted_projects.insert(project_id);
                            continue;
                        }
                        None => {
                            return Err(GuestSearchFailure::new(
                                SearchFailureKind::QuotaExceeded,
                                "YouTube search quota is exhausted. Please try again later.",
                            ));
                        }
                    }
                }
                ApiErrorKind::InvalidCredential => {
                    self.mark_key_state(&candidate.key, CredentialState::Invalid, now);
                    return Err(GuestSearchFailure::new(
                        SearchFailureKind::InvalidCredentials,
                        "YouTube API key is invalid.",
                    ));
                }
                ApiErrorKind::Other => {
                    self.mark_key_state(&candidate.key, CredentialState::Error, now);
                    return Err(GuestSearchFailure::new(
                        SearchFailureKind::ApiError,
                        "YouTube search failed. Please try again.",
                    ));
                }
            }
        }
    }

    fn pick_credential(
        &self,
        attempted_keys: &HashSet<String>,
        attempted_projects: &HashSet<String>,
        now: u64,
    ) -> Option<GuestYouTubeCredential> {
        let mut credentials = self.credentials.lock().unwrap();
        recover_quota_states(&mut credentials, now);
        // An invalid credential is a configuration error. Do not silently try
        // other credentials after one has been rejected as invalid.
        if credentials
            .iter()
            .any(|entry| entry.state == CredentialState::Invalid)
        {
            return None;
        }
        for entry in credentials.iter_mut() {
            if attempted_keys.contains(&entry.credential.key) {
                continue;
            }
            if let Some(project) = &entry.credential.quota_project_id {
                if attempted_projects.contains(project) {
                    continue;
                }
            }
            if matches!(entry.state, CredentialState::QuotaExhausted | CredentialState::Invalid) {
                continue;
            }
            entry.state = CredentialState::Active;
            return Some(entry.credential.clone());
        }
        None
    }

    fn unavailable_failure(&self, now: u64) -> GuestSearchFailure {
        let mut credentials = self.credentials.lock().unwrap();
        recover_quota_states(&mut credentials, now);
        if credentials
            .iter()
            .any(|entry| entry.state == CredentialState::QuotaExhausted)
        {
            return GuestSearchFailure::new(
                SearchFailureKind::QuotaExceeded,
                "YouTube search quota is exhausted. Please try again later.",
            );
        }
        if credentials
            .iter()
            .any(|entry| entry.state == CredentialState::Invalid)
        {
            return GuestSearchFailure::new(
                SearchFailureKind::InvalidCredentials,
                "YouTube API key is invalid.",
            );
        }
        GuestSearchFailure::new(
            SearchFailureKind::MissingCredentials,
            "YouTube search is not configured.",
        )
    }

    fn mark_key_state(&self, key: &str, state: CredentialState, now: u64) {
        let mut credentials = self.credentials.lock().unwrap();
        for entry in credentials.iter_mut() {
            if entry.credential.key == key && entry.state != CredentialState::QuotaExhausted {
                if entry.state != CredentialState::Invalid || state == CredentialState::Invalid {
                    entry.state = state;
                    entry.changed_at = now;
                }
            }
        }
    }

    fn mark_quota_exhausted(&self, key: &str, project: Option<&str>, now: u64) {
        let mut credentials = self.credentials.lock().unwrap();
        let project = project
            .map(|value| value.to_string())
            .or_else(|| {
                credentials
                    .iter()
                    .find(|entry| entry.credential.key == key)
                    .and_then(|entry| entry.credential.quota_project_id.clone())
            });
        for entry in credentials.iter_mut() {
            let same_project = project.as_deref().is_some_and(|project_id| {
                entry.credential.quota_project_id.as_deref() == Some(project_id)
            });
            if entry.credential.key == key || same_project {
                entry.state = CredentialState::QuotaExhausted;
                entry.changed_at = now;
            }
        }
    }

    fn cache_get(&self, query_key: &str, now: u64) -> Option<Vec<GuestSong>> {
        let mut cache = self.cache.lock().unwrap();
        if let Some(index) = cache.iter().position(|entry| entry.query_key == query_key) {
            if now < cache[index].expires_at {
                return Some(cache[index].songs.clone());
            }
            cache.remove(index);
        }
        None
    }

    fn cache_put(&self, query_key: &str, songs: Vec<GuestSong>, now: u64) {
        let mut cache = self.cache.lock().unwrap();
        cache.retain(|entry| now < entry.expires_at && entry.query_key != query_key);
        if cache.len() >= SEARCH_CACHE_MAX_ENTRIES {
            if let Some(oldest_index) = cache
                .iter()
                .enumerate()
                .min_by_key(|(_, entry)| entry.created_at)
                .map(|(index, _)| index)
            {
                cache.remove(oldest_index);
            }
        }
        cache.push(CacheEntry {
            query_key: query_key.to_string(),
            created_at: now,
            expires_at: now + SEARCH_CACHE_TTL_SECS,
            songs,
        });
    }
}

fn finish_in_flight(
    in_flight: &Mutex<HashMap<String, Arc<InFlight>>>,
    query_key: &str,
    entry: &Arc<InFlight>,
    result: Result<Vec<GuestSong>, GuestSearchFailure>,
) {
    {
        let mut guard = entry.result.lock().unwrap();
        *guard = Some(result);
    }
    entry.ready.notify_all();
    let mut map = in_flight.lock().unwrap();
    map.remove(query_key);
}

fn build_credentials(credentials: Vec<GuestYouTubeCredential>) -> Vec<CredentialRuntime> {
    let mut deduped: Vec<GuestYouTubeCredential> = Vec::new();
    for credential in credentials {
        let key = credential.key.trim().to_string();
        if key.is_empty() || credential.disabled {
            continue;
        }
        let quota_project_id = credential
            .quota_project_id
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty());
        if let Some(existing) = deduped.iter_mut().find(|entry| entry.key == key) {
            if existing.quota_project_id.is_none() {
                existing.quota_project_id = quota_project_id;
            }
            continue;
        }
        deduped.push(GuestYouTubeCredential {
            id: credential.id.trim().to_string(),
            label: credential.label.trim().to_string(),
            key,
            quota_project_id,
            disabled: false,
        });
    }
    deduped
        .into_iter()
        .map(|credential| CredentialRuntime {
            credential,
            state: CredentialState::Standby,
            changed_at: 0,
        })
        .collect()
}

/// Approximate midnight Pacific (UTC-8) boundary used only to reopen local
/// exhausted-key state. Google's API remains the authority on real quota.
fn next_pacific_reset_after(timestamp: u64) -> u64 {
    const PACIFIC_OFFSET_SECS: u64 = 8 * 3600;
    let local_day = (timestamp + PACIFIC_OFFSET_SECS) / 86_400;
    let next_local_midnight = (local_day + 1) * 86_400;
    next_local_midnight.saturating_sub(PACIFIC_OFFSET_SECS)
}

fn recover_quota_states(credentials: &mut [CredentialRuntime], now: u64) {
    for entry in credentials.iter_mut() {
        if entry.state == CredentialState::QuotaExhausted
            && now >= next_pacific_reset_after(entry.changed_at)
        {
            entry.state = CredentialState::Standby;
            entry.changed_at = 0;
        }
    }
}

fn normalize_query_key(query: &str) -> String {
    query
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

enum ApiErrorKind {
    Quota,
    InvalidCredential,
    Other,
}

fn classify_api_error(status: u16, body: &str) -> ApiErrorKind {
    let parsed: Option<serde_json::Value> = serde_json::from_str(body).ok();
    let mut reasons: Vec<String> = Vec::new();
    let mut api_status = String::new();
    if let Some(error) = parsed.as_ref().and_then(|value| value.get("error")) {
        if let Some(status_value) = error.get("status").and_then(|value| value.as_str()) {
            api_status = status_value.to_string();
        }
        if let Some(errors) = error.get("errors").and_then(|value| value.as_array()) {
            for item in errors {
                if let Some(reason) = item.get("reason").and_then(|value| value.as_str()) {
                    reasons.push(reason.to_string());
                }
            }
        }
    }

    let is_quota_reason = reasons.iter().any(|reason| {
        matches!(
            reason.as_str(),
            "quotaExceeded" | "dailyLimitExceeded" | "rateLimitExceeded"
        )
    }) || api_status == "RESOURCE_EXHAUSTED";
    if status == 429 || is_quota_reason {
        return ApiErrorKind::Quota;
    }

    let is_invalid_reason = reasons
        .iter()
        .any(|reason| matches!(reason.as_str(), "keyInvalid" | "keyExpired"));
    if is_invalid_reason || (status == 400 && body.contains("API_KEY_INVALID")) {
        return ApiErrorKind::InvalidCredential;
    }
    if status == 401 && body.to_lowercase().contains("api key") {
        return ApiErrorKind::InvalidCredential;
    }
    ApiErrorKind::Other
}

pub fn url_encode(s: &str) -> String {
    let mut result = String::new();
    for c in s.chars() {
        match c {
            ' ' => result.push_str("%20"),
            '&' => result.push_str("%26"),
            '=' => result.push_str("%3D"),
            '?' => result.push_str("%3F"),
            '#' => result.push_str("%23"),
            '+' => result.push_str("%2B"),
            _ if c.is_alphanumeric() || c == '-' || c == '_' || c == '.' || c == '~' => {
                result.push(c);
            }
            _ => {
                for byte in c.to_string().as_bytes() {
                    result.push_str(&format!("%{:02X}", byte));
                }
            }
        }
    }
    result
}

pub fn parse_iso_duration(iso: &str) -> i64 {
    let mut total: i64 = 0;
    let mut current: i64 = 0;
    for c in iso.chars() {
        match c {
            '0'..='9' => {
                current = current * 10 + (c as i64 - '0' as i64);
            }
            'H' => {
                total += current * 3600;
                current = 0;
            }
            'M' => {
                total += current * 60;
                current = 0;
            }
            'S' => {
                total += current;
                current = 0;
            }
            _ => {}
        }
    }
    total
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    fn credential(id: &str, key: &str, project: Option<&str>) -> GuestYouTubeCredential {
        GuestYouTubeCredential {
            id: id.to_string(),
            label: id.to_string(),
            key: key.to_string(),
            quota_project_id: project.map(|value| value.to_string()),
            disabled: false,
        }
    }

    fn json_response(status: u16, body: serde_json::Value) -> HttpApiResponse {
        HttpApiResponse {
            status,
            body: body.to_string(),
        }
    }

    fn quota_response() -> HttpApiResponse {
        json_response(
            403,
            serde_json::json!({
                "error": {
                    "code": 403,
                    "errors": [{ "reason": "quotaExceeded" }]
                }
            }),
        )
    }

    fn search_ok_response(video_id: &str) -> HttpApiResponse {
        json_response(
            200,
            serde_json::json!({
                "items": [{
                    "id": { "videoId": video_id },
                    "snippet": { "title": "Cưới Nhau Đi Karaoke" }
                }]
            }),
        )
    }

    fn videos_ok_response(video_id: &str) -> HttpApiResponse {
        json_response(
            200,
            serde_json::json!({
                "items": [{
                    "id": video_id,
                    "snippet": {
                        "title": "Cưới Nhau Đi - Karaoke Beat Chuẩn",
                        "channelTitle": "Nam Việt Karaoke",
                        "thumbnails": {
                            "medium": { "url": "https://i.ytimg.com/vi/test/mqdefault.jpg" }
                        }
                    },
                    "contentDetails": { "duration": "PT4M05S" }
                }]
            }),
        )
    }

    fn key_from_url(url: &str) -> String {
        url.split("&key=").nth(1).unwrap_or("").to_string()
    }

    fn endpoint_from_url(url: &str) -> &'static str {
        if url.contains("/search?") {
            "search"
        } else {
            "videos"
        }
    }

    fn fixed_clock(start: u64) -> (Clock, Arc<AtomicU64>) {
        let value = Arc::new(AtomicU64::new(start));
        let value_clone = value.clone();
        (
            Arc::new(move || value_clone.load(Ordering::SeqCst)),
            value,
        )
    }

    #[test]
    fn uses_configured_credentials_in_order_and_fails_over_on_quota() {
        let attempts = Arc::new(Mutex::new(Vec::<(String, String)>::new()));
        let attempts_clone = attempts.clone();
        let http_get: HttpGet = Arc::new(move |url: &str| {
            let endpoint = endpoint_from_url(url).to_string();
            let key = key_from_url(url);
            attempts_clone.lock().unwrap().push((endpoint.clone(), key.clone()));
            if endpoint == "search" && key == "key-primary" {
                return Ok(quota_response());
            }
            if endpoint == "search" {
                return Ok(search_ok_response("dQw4w9WgXcQ"));
            }
            Ok(videos_ok_response("dQw4w9WgXcQ"))
        });
        let (clock, _) = fixed_clock(1_000);
        let search = GuestYouTubeSearch::with_transport(
            vec![
                credential("runtime", "key-primary", Some("project-a")),
                credential("backup", "key-backup", Some("project-b")),
            ],
            http_get,
            clock,
        );

        let results = search.search("Cưới Nhau Đi").expect("search succeeds");
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].video_id, "dQw4w9WgXcQ");
        assert_eq!(results[0].duration_seconds, 245);
        assert_eq!(
            *attempts.lock().unwrap(),
            vec![
                ("search".to_string(), "key-primary".to_string()),
                ("search".to_string(), "key-backup".to_string()),
                ("videos".to_string(), "key-backup".to_string()),
            ]
        );
        assert_eq!(
            search.availability(),
            GuestSearchAvailability {
                configured: true,
                available: true
            }
        );
    }

    #[test]
    fn does_not_fail_over_to_another_key_in_same_quota_project() {
        let attempts = Arc::new(Mutex::new(Vec::<String>::new()));
        let attempts_clone = attempts.clone();
        let http_get: HttpGet = Arc::new(move |url: &str| {
            attempts_clone.lock().unwrap().push(key_from_url(url));
            Ok(quota_response())
        });
        let (clock, _) = fixed_clock(1_000);
        let search = GuestYouTubeSearch::with_transport(
            vec![
                credential("primary", "key-a", Some("shared-project")),
                credential("other", "key-b", Some("shared-project")),
            ],
            http_get,
            clock,
        );

        let error = search.search("quota test").unwrap_err();
        assert_eq!(error.kind, SearchFailureKind::QuotaExceeded);
        assert_eq!(*attempts.lock().unwrap(), vec!["key-a".to_string()]);
        assert_eq!(
            search.availability(),
            GuestSearchAvailability {
                configured: true,
                available: false
            }
        );
    }

    #[test]
    fn caches_results_and_expires_after_ttl() {
        let calls = Arc::new(AtomicU64::new(0));
        let calls_clone = calls.clone();
        let http_get: HttpGet = Arc::new(move |url: &str| {
            calls_clone.fetch_add(1, Ordering::SeqCst);
            if url.contains("/search?") {
                Ok(search_ok_response("dQw4w9WgXcQ"))
            } else {
                Ok(videos_ok_response("dQw4w9WgXcQ"))
            }
        });
        let (clock, now) = fixed_clock(10_000);
        let search = GuestYouTubeSearch::with_transport(
            vec![credential("primary", "key-primary", Some("project-a"))],
            http_get,
            clock,
        );

        let first = search.search("Cưới Nhau Đi").unwrap();
        let second = search.search("  cưới   nhau đi ").unwrap();
        assert_eq!(first, second);
        assert_eq!(calls.load(Ordering::SeqCst), 2);

        now.store(10_000 + SEARCH_CACHE_TTL_SECS - 1, Ordering::SeqCst);
        search.search("Cưới Nhau Đi").unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 2);

        now.store(10_000 + SEARCH_CACHE_TTL_SECS, Ordering::SeqCst);
        search.search("Cưới Nhau Đi").unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 4);
    }

    #[test]
    fn de_duplicates_concurrent_requests_for_same_query() {
        let calls = Arc::new(AtomicU64::new(0));
        let calls_clone = calls.clone();
        let http_get: HttpGet = Arc::new(move |url: &str| {
            calls_clone.fetch_add(1, Ordering::SeqCst);
            std::thread::sleep(Duration::from_millis(25));
            if url.contains("/search?") {
                Ok(search_ok_response("dQw4w9WgXcQ"))
            } else {
                Ok(videos_ok_response("dQw4w9WgXcQ"))
            }
        });
        let (clock, _) = fixed_clock(10_000);
        let search = Arc::new(GuestYouTubeSearch::with_transport(
            vec![credential("primary", "key-primary", Some("project-a"))],
            http_get,
            clock,
        ));

        let handles: Vec<_> = (0..4)
            .map(|_| {
                let search = search.clone();
                std::thread::spawn(move || search.search("Cưới Nhau Đi").unwrap())
            })
            .collect();
        for handle in handles {
            assert_eq!(handle.join().unwrap().len(), 1);
        }
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn returns_quota_failure_for_exhausted_credentials_without_extra_calls() {
        let calls = Arc::new(AtomicU64::new(0));
        let calls_clone = calls.clone();
        let http_get: HttpGet = Arc::new(move |_url: &str| {
            calls_clone.fetch_add(1, Ordering::SeqCst);
            Ok(quota_response())
        });
        let (clock, _) = fixed_clock(1_000);
        let search = GuestYouTubeSearch::with_transport(
            vec![
                credential("a", "key-a", Some("project-a")),
                credential("b", "key-b", Some("project-b")),
            ],
            http_get,
            clock,
        );

        assert_eq!(
            search.search("first").unwrap_err().kind,
            SearchFailureKind::QuotaExceeded
        );
        assert_eq!(calls.load(Ordering::SeqCst), 2);
        assert_eq!(
            search.search("second").unwrap_err().kind,
            SearchFailureKind::QuotaExceeded
        );
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn invalid_credentials_do_not_fail_over() {
        let attempts = Arc::new(Mutex::new(Vec::<String>::new()));
        let attempts_clone = attempts.clone();
        let http_get: HttpGet = Arc::new(move |url: &str| {
            attempts_clone.lock().unwrap().push(key_from_url(url));
            Ok(json_response(
                400,
                serde_json::json!({
                    "error": {
                        "code": 400,
                        "errors": [{ "reason": "keyInvalid" }]
                    }
                }),
            ))
        });
        let (clock, _) = fixed_clock(1_000);
        let search = GuestYouTubeSearch::with_transport(
            vec![
                credential("a", "key-a", Some("project-a")),
                credential("b", "key-b", Some("project-b")),
            ],
            http_get,
            clock,
        );

        let error = search.search("invalid key").unwrap_err();
        assert_eq!(error.kind, SearchFailureKind::InvalidCredentials);
        assert!(!error.message.contains("key-a"));
        assert_eq!(*attempts.lock().unwrap(), vec!["key-a".to_string()]);
        assert_eq!(
            search.search("next").unwrap_err().kind,
            SearchFailureKind::InvalidCredentials
        );
        assert_eq!(*attempts.lock().unwrap(), vec!["key-a".to_string()]);
    }

    #[test]
    fn network_failures_return_clear_failure_without_failover() {
        let attempts = Arc::new(Mutex::new(Vec::<String>::new()));
        let attempts_clone = attempts.clone();
        let http_get: HttpGet = Arc::new(move |url: &str| {
            attempts_clone.lock().unwrap().push(key_from_url(url));
            Err("connection reset for secret key".to_string())
        });
        let (clock, _) = fixed_clock(1_000);
        let search = GuestYouTubeSearch::with_transport(
            vec![
                credential("a", "key-a", Some("project-a")),
                credential("b", "key-b", Some("project-b")),
            ],
            http_get,
            clock,
        );

        let error = search.search("offline").unwrap_err();
        assert_eq!(error.kind, SearchFailureKind::Network);
        assert!(!error.message.contains("secret"));
        assert_eq!(*attempts.lock().unwrap(), vec!["key-a".to_string()]);
    }

    #[test]
    fn empty_search_results_are_success_without_videos_call() {
        let calls = Arc::new(Mutex::new(Vec::<String>::new()));
        let calls_clone = calls.clone();
        let http_get: HttpGet = Arc::new(move |url: &str| {
            calls_clone.lock().unwrap().push(endpoint_from_url(url).to_string());
            Ok(json_response(200, serde_json::json!({ "items": [] })))
        });
        let (clock, _) = fixed_clock(1_000);
        let search = GuestYouTubeSearch::with_transport(
            vec![credential("a", "key-a", Some("project-a"))],
            http_get,
            clock,
        );

        assert!(search.search("nothing").unwrap().is_empty());
        assert_eq!(*calls.lock().unwrap(), vec!["search".to_string()]);
    }

    #[test]
    fn missing_credentials_and_empty_queries_fail_clearly() {
        let http_get: HttpGet = Arc::new(|_url: &str| Err("should not be called".to_string()));
        let (clock, _) = fixed_clock(1_000);
        let search = GuestYouTubeSearch::with_transport(vec![], http_get.clone(), clock.clone());
        assert_eq!(
            search.search("test").unwrap_err().kind,
            SearchFailureKind::MissingCredentials
        );

        let search = GuestYouTubeSearch::with_transport(
            vec![credential("a", "key-a", Some("project-a"))],
            http_get,
            clock,
        );
        assert_eq!(
            search.search("   ").unwrap_err().kind,
            SearchFailureKind::InvalidQuery
        );
    }

    #[test]
    fn skipped_disabled_and_duplicate_credentials() {
        let (clock, _) = fixed_clock(1_000);
        let http_get: HttpGet = Arc::new(|_url: &str| Ok(search_ok_response("dQw4w9WgXcQ")));
        let mut disabled = credential("disabled", "key-disabled", Some("project-d"));
        disabled.disabled = true;
        let search = GuestYouTubeSearch::with_transport(
            vec![
                disabled,
                credential("dup", "key-primary", Some("project-a")),
                credential("dup2", "key-primary", Some("project-b")),
                credential("backup", "key-backup", Some("project-c")),
            ],
            http_get,
            clock,
        );
        let credentials = search.credentials.lock().unwrap();
        assert_eq!(credentials.len(), 2);
        assert_eq!(credentials[0].credential.key, "key-primary");
        assert_eq!(
            credentials[0].credential.quota_project_id.as_deref(),
            Some("project-a")
        );
        assert_eq!(credentials[1].credential.key, "key-backup");
    }
}
