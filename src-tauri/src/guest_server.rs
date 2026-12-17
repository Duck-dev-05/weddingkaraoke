use crate::guest_youtube::{
    GuestSearchFailure, GuestYouTubeCredential, GuestYouTubeSearch, SearchFailureKind,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

const DEFAULT_PORT: u16 = 14201;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuestRequestPayload {
    pub id: String,
    pub guest: String,
    pub table: String,
    pub song_title: String,
    pub artist: String,
    pub youtube_video_id: Option<String>,
    pub thumbnail_url: Option<String>,
    pub submitted_at: String,
}

struct GuestServerRuntime {
    shutdown: Arc<AtomicBool>,
    handle: thread::JoinHandle<()>,
    port: u16,
}

pub struct GuestServerState {
    runtime: Mutex<Option<GuestServerRuntime>>,
    search: Arc<GuestYouTubeSearch>,
}

impl GuestServerState {
    pub fn new() -> Self {
        Self {
            runtime: Mutex::new(None),
            search: Arc::new(GuestYouTubeSearch::new(Vec::new())),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct GuestServerStatus {
    pub running: bool,
    pub port: u16,
}

fn bind_listener(port: u16) -> Result<TcpListener, String> {
    let socket = socket2::Socket::new(
        socket2::Domain::IPV4,
        socket2::Type::STREAM,
        Some(socket2::Protocol::TCP),
    )
    .map_err(|e| format!("Failed to create guest server socket: {}", e))?;
    // Allow the port to be bound again right after a stop, even if old
    // connections are still in TIME_WAIT.
    let _ = socket.set_reuse_address(true);
    let addr: SocketAddr = SocketAddr::from(([0, 0, 0, 0], port));
    socket
        .bind(&addr.into())
        .map_err(|e| format!("Failed to bind port {}: {}", port, e))?;
    socket
        .listen(128)
        .map_err(|e| format!("Failed to listen on port {}: {}", port, e))?;
    Ok(socket.into())
}

pub fn start_guest_server<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    port: u16,
    credentials: Vec<GuestYouTubeCredential>,
) -> Result<u16, String> {
    let state = app
        .try_state::<GuestServerState>()
        .ok_or_else(|| "Guest server state is not initialized".to_string())?;

    let mut runtime = state
        .runtime
        .lock()
        .map_err(|_| "Guest server state lock failed".to_string())?;

    // If a live server already exists, reuse it. Never bind a duplicate server.
    if let Some(active) = runtime.as_ref() {
        if !active.handle.is_finished() {
            state.search.replace_credentials(credentials);
            return Ok(active.port);
        }
    }
    // Clear any stale finished runtime before starting a new one.
    if let Some(stale) = runtime.take() {
        let _ = stale.handle.join();
    }

    let listener = bind_listener(port)?;
    let actual_port = listener.local_addr().map(|a| a.port()).unwrap_or(port);
    let _ = listener.set_nonblocking(true);

    state.search.replace_credentials(credentials);
    let search = state.search.clone();
    let request_count = Arc::new(Mutex::new(HashMap::<String, Vec<u64>>::new()));
    let shutdown = Arc::new(AtomicBool::new(false));

    let app_clone = app.clone();
    let search_clone = search.clone();
    let request_count_clone = request_count.clone();
    let shutdown_clone = shutdown.clone();

    let handle = thread::spawn(move || {
        while !shutdown_clone.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let _ = stream.set_nonblocking(false);
                    let app = app_clone.clone();
                    let search = search_clone.clone();
                    let request_count = request_count_clone.clone();
                    thread::spawn(move || {
                        handle_connection(&mut stream, &app, &search, &request_count);
                    });
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(25));
                }
                Err(e) => {
                    eprintln!("Guest server accept error: {}", e);
                    thread::sleep(Duration::from_millis(25));
                }
            }
        }
        // Dropping `listener` here releases the listening socket.
    });

    *runtime = Some(GuestServerRuntime {
        shutdown,
        handle,
        port: actual_port,
    });

    Ok(actual_port)
}

pub fn stop_guest_server<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<(), String> {
    let state = app
        .try_state::<GuestServerState>()
        .ok_or_else(|| "Guest server state is not initialized".to_string())?;
    let active = {
        let mut runtime = state
            .runtime
            .lock()
            .map_err(|_| "Guest server state lock failed".to_string())?;
        runtime.take()
    };
    if let Some(active) = active {
        active.shutdown.store(true, Ordering::SeqCst);
        // Join so the listener is dropped and the port is released before we return.
        let _ = active.handle.join();
    }
    Ok(())
}

pub fn guest_server_status<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> GuestServerStatus {
    let stopped = GuestServerStatus {
        running: false,
        port: DEFAULT_PORT,
    };
    let Some(state) = app.try_state::<GuestServerState>() else {
        return stopped;
    };
    let Ok(mut runtime) = state.runtime.lock() else {
        return stopped;
    };
    match runtime.as_ref() {
        Some(active) if !active.handle.is_finished() => GuestServerStatus {
            running: true,
            port: active.port,
        },
        Some(_) => {
            if let Some(stale) = runtime.take() {
                let _ = stale.handle.join();
            }
            stopped
        }
        None => stopped,
    }
}

fn handle_connection<R: tauri::Runtime>(
    stream: &mut std::net::TcpStream,
    app: &tauri::AppHandle<R>,
    search: &Arc<GuestYouTubeSearch>,
    request_count: &Arc<Mutex<HashMap<String, Vec<u64>>>>,
) {
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let mut request_line = String::new();
    if reader.read_line(&mut request_line).is_err() {
        return;
    }

    let parts: Vec<&str> = request_line.split_whitespace().collect();
    if parts.len() < 2 {
        return;
    }

    let method = parts[0];
    let path = parts[1];

    // Read headers
    let mut headers = HashMap::new();
    let mut content_length: usize = 0;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).is_err() || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((key, value)) = line.trim().split_once(':') {
            let key = key.trim().to_lowercase();
            let value = value.trim().to_string();
            if key == "content-length" {
                content_length = value.parse().unwrap_or(0);
            }
            headers.insert(key, value);
        }
    }

    // Read body
    let mut body = vec![0u8; content_length];
    if content_length > 0 {
        let _ = reader.read_exact(&mut body);
    }

    let client_ip = stream
        .peer_addr()
        .map(|a| a.ip().to_string())
        .unwrap_or_else(|_| "unknown".to_string());

    // Route
    let response = match (method, path.split('?').next().unwrap_or(path)) {
        ("GET", "/") | ("GET", "/index.html") => {
            serve_guest_page()
        }
        ("GET", "/api/status") => handle_status(search),
        ("GET", "/api/search") => {
            let query = extract_query_param(path, "q").unwrap_or_default();
            handle_search(&query, search)
        }
        ("POST", "/api/request") => {
            let body_str = String::from_utf8_lossy(&body).to_string();
            handle_request(&body_str, &client_ip, app, request_count)
        }
        _ => {
            HttpResponse {
                status: 404,
                content_type: "text/plain".to_string(),
                body: "Not Found".to_string(),
            }
        }
    };

    let _ = write_response(stream, &response);
}

fn extract_query_param(path: &str, param: &str) -> Option<String> {
    if let Some(query) = path.split('?').nth(1) {
        for pair in query.split('&') {
            if let Some((key, value)) = pair.split_once('=') {
                if key == param {
                    return Some(url_decode(value));
                }
            }
        }
    }
    None
}

fn url_decode(s: &str) -> String {
    let mut result = String::new();
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '%' {
            let hex: String = chars.by_ref().take(2).collect();
            if let Ok(byte) = u8::from_str_radix(&hex, 16) {
                result.push(byte as char);
            } else {
                result.push('%');
                result.push_str(&hex);
            }
        } else if c == '+' {
            result.push(' ');
        } else {
            result.push(c);
        }
    }
    result
}

struct HttpResponse {
    status: u16,
    content_type: String,
    body: String,
}

fn write_response(stream: &mut std::net::TcpStream, response: &HttpResponse) -> std::io::Result<()> {
    let status_text = match response.status {
        200 => "OK",
        201 => "Created",
        400 => "Bad Request",
        404 => "Not Found",
        429 => "Too Many Requests",
        500 => "Internal Server Error",
        502 => "Bad Gateway",
        503 => "Service Unavailable",
        504 => "Gateway Timeout",
        _ => "Unknown",
    };
    let headers = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nConnection: close\r\n\r\n",
        response.status, status_text, response.content_type, response.body.len()
    );
    stream.write_all(headers.as_bytes())?;
    stream.write_all(response.body.as_bytes())?;
    stream.flush()?;
    Ok(())
}

fn serve_guest_page() -> HttpResponse {
    let html = include_str!("../guest_page.html");
    HttpResponse {
        status: 200,
        content_type: "text/html; charset=utf-8".to_string(),
        body: html.to_string(),
    }
}

fn json_response(status: u16, value: serde_json::Value) -> HttpResponse {
    HttpResponse {
        status,
        content_type: "application/json".to_string(),
        body: value.to_string(),
    }
}

fn handle_status(search: &GuestYouTubeSearch) -> HttpResponse {
    let availability = search.availability();
    json_response(
        200,
        serde_json::json!({
            "status": "ok",
            "service": "vikara-guest-server",
            "youtube": {
                "configured": availability.configured,
                "available": availability.available,
            }
        }),
    )
}

fn handle_search(query: &str, search: &GuestYouTubeSearch) -> HttpResponse {
    match search.search(query) {
        Ok(results) => json_response(200, serde_json::json!({ "results": results })),
        Err(failure) => search_failure_response(failure),
    }
}

fn search_failure_response(failure: GuestSearchFailure) -> HttpResponse {
    let status = match failure.kind {
        SearchFailureKind::InvalidQuery => 400,
        SearchFailureKind::QuotaExceeded => 429,
        SearchFailureKind::ApiError => 502,
        SearchFailureKind::MissingCredentials
        | SearchFailureKind::InvalidCredentials
        | SearchFailureKind::Network => 503,
    };
    json_response(
        status,
        serde_json::json!({
            "error": failure.message,
            "code": failure.kind.code(),
        }),
    )
}

fn handle_request<R: tauri::Runtime>(
    body: &str,
    client_ip: &str,
    app: &tauri::AppHandle<R>,
    request_count: &Arc<Mutex<HashMap<String, Vec<u64>>>>,
) -> HttpResponse {
    // Rate limiting: max 5 requests per minute per IP
    {
        let mut counts = request_count.lock().unwrap();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs();
        let entry = counts.entry(client_ip.to_string()).or_insert_with(Vec::new);
        // Remove entries older than 60 seconds
        entry.retain(|&t| now - t < 60);
        if entry.len() >= 5 {
            return HttpResponse {
                status: 429,
                content_type: "application/json".to_string(),
                body: r#"{"error":"Too many requests. Please wait."}"#.to_string(),
            };
        }
        entry.push(now);
    }

    // Parse request body
    let parsed: serde_json::Value = match serde_json::from_str(body) {
        Ok(v) => v,
        Err(_) => {
            return HttpResponse {
                status: 400,
                content_type: "application/json".to_string(),
                body: r#"{"error":"Invalid JSON"}"#.to_string(),
            };
        }
    };

    let guest = parsed
        .get("guest")
        .and_then(|v| v.as_str())
        .unwrap_or("Guest")
        .to_string();
    let table = parsed
        .get("table")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let song_title = parsed
        .get("songTitle")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let artist = parsed
        .get("artist")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let youtube_video_id = parsed
        .get("youtubeVideoId")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let thumbnail_url = parsed
        .get("thumbnailUrl")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    if song_title.trim().is_empty() {
        return HttpResponse {
            status: 400,
            content_type: "application/json".to_string(),
            body: r#"{"error":"Song title is required"}"#.to_string(),
        };
    }

    // Validate YouTube video ID
    if let Some(ref vid) = youtube_video_id {
        if !is_valid_youtube_id(vid) {
            return HttpResponse {
                status: 400,
                content_type: "application/json".to_string(),
                body: r#"{"error":"Invalid YouTube video ID"}"#.to_string(),
            };
        }
    }

    let request = GuestRequestPayload {
        id: format!("guest-{}", uuid_simple()),
        guest,
        table,
        song_title: song_title.clone(),
        artist,
        youtube_video_id,
        thumbnail_url,
        submitted_at: chrono_now(),
    };

    // Emit event to frontend
    let _ = app.emit("vikara-guest-request", &request);

    HttpResponse {
        status: 200,
        content_type: "application/json".to_string(),
        body: format!(
            r#"{{"success":true,"message":"Song request submitted","requestId":"{}"}}"#,
            request.id
        ),
    }
}

fn is_valid_youtube_id(id: &str) -> bool {
    id.len() == 11 && id.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '-')
}

fn uuid_simple() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let t = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    format!("{:x}", t)
}

fn chrono_now() -> String {
    // Simple ISO timestamp
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    format!("{}", now)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::guest_youtube::{
        parse_iso_duration, url_encode, HttpApiResponse, HttpGet,
    };

    fn test_search(credentials: Vec<GuestYouTubeCredential>, http_get: HttpGet) -> GuestYouTubeSearch {
        let clock = Arc::new(|| 1_000u64);
        GuestYouTubeSearch::with_transport(credentials, http_get, clock)
    }

    fn test_credential(key: &str, project: &str) -> GuestYouTubeCredential {
        GuestYouTubeCredential {
            id: format!("id-{}", key),
            label: key.to_string(),
            key: key.to_string(),
            quota_project_id: Some(project.to_string()),
            disabled: false,
        }
    }

    #[test]
    fn is_valid_youtube_id_valid() {
        assert!(is_valid_youtube_id("dQw4w9WgXcQ"));
        assert!(is_valid_youtube_id("abcdefghijk"));
    }

    #[test]
    fn is_valid_youtube_id_invalid() {
        assert!(!is_valid_youtube_id("short"));
        assert!(!is_valid_youtube_id("123456789012"));
        assert!(!is_valid_youtube_id(""));
    }

    #[test]
    fn parse_iso_duration_minimal() {
        assert_eq!(parse_iso_duration("PT0S"), 0);
    }

    #[test]
    fn parse_iso_duration_hours() {
        assert_eq!(parse_iso_duration("PT1H"), 3600);
    }

    #[test]
    fn parse_iso_duration_minutes() {
        assert_eq!(parse_iso_duration("PT1M"), 60);
    }

    #[test]
    fn parse_iso_duration_seconds() {
        assert_eq!(parse_iso_duration("PT30S"), 30);
    }

    #[test]
    fn parse_iso_duration_complex() {
        assert_eq!(parse_iso_duration("PT1H30M15S"), 5415);
    }

    #[test]
    fn url_encode_basic() {
        assert_eq!(url_encode("hello world"), "hello%20world");
        assert_eq!(url_encode("a&b"), "a%26b");
        assert_eq!(url_encode("key=val"), "key%3Dval");
    }

    #[test]
    fn extract_query_param_basic() {
        let path = "/api/search?q=test";
        assert_eq!(extract_query_param(path, "q"), Some("test".to_string()));
        assert_eq!(extract_query_param(path, "missing"), None);
    }

    #[test]
    fn handle_search_empty_query() {
        let http_get: HttpGet = Arc::new(|_url: &str| Err("unused".to_string()));
        let search = test_search(vec![test_credential("key", "project-a")], http_get);
        let resp = handle_search("", &search);
        assert_eq!(resp.status, 400);
        assert!(resp.body.contains("Query is required"));
    }

    #[test]
    fn handle_search_without_credentials_returns_503() {
        let http_get: HttpGet = Arc::new(|_url: &str| Err("unused".to_string()));
        let search = test_search(vec![], http_get);
        let resp = handle_search("test", &search);
        assert_eq!(resp.status, 503);
        assert!(resp.body.contains("NOT_CONFIGURED"));
    }

    #[test]
    fn handle_search_quota_failure_returns_429_without_key() {
        let secret = "secret-quota-key";
        let http_get: HttpGet = Arc::new(|_url: &str| {
            Ok(HttpApiResponse {
                status: 403,
                body: serde_json::json!({
                    "error": { "errors": [{ "reason": "quotaExceeded" }] }
                })
                .to_string(),
            })
        });
        let search = test_search(vec![test_credential(secret, "project-a")], http_get);
        let resp = handle_search("quota", &search);
        assert_eq!(resp.status, 429);
        assert!(resp.body.contains("QUOTA_EXCEEDED"));
        assert!(!resp.body.contains(secret));
    }

    #[test]
    fn handle_search_invalid_key_returns_503_without_key() {
        let secret = "secret-invalid-key";
        let http_get: HttpGet = Arc::new(|_url: &str| {
            Ok(HttpApiResponse {
                status: 400,
                body: serde_json::json!({
                    "error": { "errors": [{ "reason": "keyInvalid" }] }
                })
                .to_string(),
            })
        });
        let search = test_search(vec![test_credential(secret, "project-a")], http_get);
        let resp = handle_search("invalid", &search);
        assert_eq!(resp.status, 503);
        assert!(resp.body.contains("INVALID_CREDENTIALS"));
        assert!(!resp.body.contains(secret));
    }

    #[test]
    fn handle_status_reports_availability_without_secrets() {
        let secret = "secret-status-key";
        let http_get: HttpGet = Arc::new(|_url: &str| Err("unused".to_string()));
        let search = test_search(vec![test_credential(secret, "project-a")], http_get);
        let resp = handle_status(&search);
        assert_eq!(resp.status, 200);
        let body: serde_json::Value = serde_json::from_str(&resp.body).unwrap();
        assert_eq!(body["status"], "ok");
        assert_eq!(body["youtube"]["configured"], true);
        assert_eq!(body["youtube"]["available"], true);
        assert!(!resp.body.contains(secret));
    }
}

#[tauri::command]
pub fn get_lan_ip() -> Result<String, String> {
    // Try to get the LAN IP by connecting to a non-routable address
    let socket = std::net::UdpSocket::bind("0.0.0.0:0").map_err(|e| e.to_string())?;
    socket.connect("8.8.8.8:80").map_err(|e| e.to_string())?;
    let addr = socket.local_addr().map_err(|e| e.to_string())?;
    Ok(addr.ip().to_string())
}

#[tauri::command]
pub fn start_guest_server_cmd(
    app: AppHandle,
    port: Option<u16>,
    api_key: Option<String>,
    credentials: Option<Vec<GuestYouTubeCredential>>,
) -> Result<u16, String> {
    let port = port.unwrap_or(DEFAULT_PORT);
    let credentials = match credentials {
        Some(list) if !list.is_empty() => list,
        _ => {
            let key = api_key.unwrap_or_default();
            if key.trim().is_empty() {
                Vec::new()
            } else {
                vec![GuestYouTubeCredential {
                    id: "runtime-override".to_string(),
                    label: "Runtime override".to_string(),
                    key,
                    quota_project_id: None,
                    disabled: false,
                }]
            }
        }
    };
    start_guest_server(app, port, credentials)
}

#[tauri::command]
pub fn stop_guest_server_cmd(app: AppHandle) -> Result<(), String> {
    stop_guest_server(&app)
}

#[tauri::command]
pub fn get_guest_server_status_cmd(app: AppHandle) -> GuestServerStatus {
    guest_server_status(&app)
}

#[tauri::command]
pub fn set_guest_api_key(app: AppHandle, api_key: String) -> Result<(), String> {
    if let Some(state) = app.try_state::<GuestServerState>() {
        let credentials = if api_key.trim().is_empty() {
            Vec::new()
        } else {
            vec![GuestYouTubeCredential {
                id: "runtime-override".to_string(),
                label: "Runtime override".to_string(),
                key: api_key,
                quota_project_id: None,
                disabled: false,
            }]
        };
        state.search.replace_credentials(credentials);
    }
    Ok(())
}