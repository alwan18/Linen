use std::fs;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, ToSocketAddrs};
use std::path::PathBuf;
use std::process::Command;
use uuid::Uuid;

#[derive(Debug, Clone)]
pub struct ResolvedMedia {
    pub kind: String, // "video" | "image"
    pub media_url: String,
    pub poster_url: Option<String>,
    pub title: String,
    pub notes: String,
    pub source_url: String,
    pub source_site: String,
    pub ext: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration: Option<String>,
}

const USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const MAX_REDIRECT_HOPS: usize = 5;

fn is_disallowed_ipv4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    o[0] == 0
        || ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_multicast()
        || ip.is_broadcast()
        || ip.is_documentation()
        || (o[0] == 100 && (64..=127).contains(&o[1]))
        || (o[0] == 198 && (o[1] == 18 || o[1] == 19))
        || o[0] >= 240
}

fn is_disallowed_ipv6(ip: Ipv6Addr) -> bool {
    if ip.is_loopback() || ip.is_unspecified() || ip.is_multicast() {
        return true;
    }
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_disallowed_ipv4(v4);
    }
    #[allow(deprecated)]
    if let Some(v4) = ip.to_ipv4() {
        return is_disallowed_ipv4(v4);
    }
    let segs = ip.segments();
    let seg0 = segs[0];
    // ULA fc00::/7
    if (seg0 & 0xfe00) == 0xfc00 {
        return true;
    }
    // Link-local fe80::/10 and site-local fec0::/10
    if (seg0 & 0xffc0) == 0xfe80 || (seg0 & 0xffc0) == 0xfec0 {
        return true;
    }
    // NAT64 well-known prefix 64:ff9b::/96
    if segs[0] == 0x0064 && segs[1] == 0xff9b && segs[2..6] == [0, 0, 0, 0] {
        return true;
    }
    // 6to4 2002::/16 (embeds arbitrary IPv4) and Teredo 2001:0000::/32
    if segs[0] == 0x2002 || (segs[0] == 0x2001 && segs[1] == 0x0000) {
        return true;
    }
    false
}

fn is_disallowed_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_disallowed_ipv4(v4),
        IpAddr::V6(v6) => is_disallowed_ipv6(v6),
    }
}

fn is_numeric_ipv4_label(label: &str) -> bool {
    if label.is_empty() {
        return false;
    }
    if let Some(hex) = label.strip_prefix("0x").or_else(|| label.strip_prefix("0X")) {
        !hex.is_empty() && hex.chars().all(|c| c.is_ascii_hexdigit())
    } else {
        label.chars().all(|c| c.is_ascii_digit())
    }
}

fn parse_http_host_and_port(raw: &str) -> Option<(String, u16)> {
    let trimmed = raw.trim();
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    let (after_scheme, default_port) = if lower.starts_with("https://") {
        (&trimmed[8..], 443u16)
    } else if lower.starts_with("http://") {
        (&trimmed[7..], 80u16)
    } else {
        return None;
    };

    let authority = after_scheme
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return None;
    }

    let (host_raw, port) = if authority.starts_with('[') {
        let end_bracket = authority.find(']')?;
        let host_part = &authority[1..end_bracket];
        let rest = &authority[end_bracket + 1..];
        let p = if let Some(port_str) = rest.strip_prefix(':') {
            port_str.parse::<u16>().ok()?
        } else if rest.is_empty() {
            default_port
        } else {
            return None;
        };
        (host_part, p)
    } else if let Some((h, port_str)) = authority.rsplit_once(':') {
        if h.contains(':') {
            return None;
        }
        let p = port_str.parse::<u16>().ok()?;
        (h, p)
    } else {
        (authority, default_port)
    };

    let host_lower = host_raw.trim_end_matches('.').to_ascii_lowercase();
    if host_lower.is_empty() {
        return None;
    }
    Some((host_lower, port))
}

pub fn is_safe_public_http_url(raw: &str) -> bool {
    let Some((host_lower, _port)) = parse_http_host_and_port(raw) else {
        return false;
    };
    if host_lower == "localhost"
        || host_lower.ends_with(".localhost")
        || host_lower.ends_with(".local")
        || host_lower.ends_with(".internal")
        || host_lower.ends_with(".home.arpa")
    {
        return false;
    }

    if let Ok(v6) = host_lower.parse::<Ipv6Addr>() {
        return !is_disallowed_ipv6(v6);
    }

    // Reject shorthand, decimal, octal, or hex IPv4 literals (e.g. 127.1, 2130706433, 0x7f000001, 0177.0.0.1).
    let labels: Vec<&str> = host_lower.split('.').collect();
    if labels.iter().all(|l| is_numeric_ipv4_label(l)) {
        if labels.len() != 4 || labels.iter().any(|l| (l.len() > 1 && l.starts_with('0')) || l.starts_with("0x")) {
            return false;
        }
        return match host_lower.parse::<Ipv4Addr>() {
            Ok(v4) => !is_disallowed_ipv4(v4),
            Err(_) => false,
        };
    }

    if let Ok(v4) = host_lower.parse::<Ipv4Addr>() {
        return !is_disallowed_ipv4(v4);
    }
    true
}

fn resolve_and_validate_public_target(raw: &str) -> Result<(String, u16, IpAddr), String> {
    if !is_safe_public_http_url(raw) {
        return Err("Only public http(s) URLs are supported".into());
    }
    let (host, port) = parse_http_host_and_port(raw)
        .ok_or_else(|| "Invalid http(s) URL".to_string())?;
    let addrs: Vec<IpAddr> = (host.as_str(), port)
        .to_socket_addrs()
        .map_err(|e| format!("DNS resolution failed for {host}: {e}"))?
        .map(|sa| sa.ip())
        .collect();
    if addrs.is_empty() {
        return Err(format!("No IP addresses resolved for {host}"));
    }
    for &ip in &addrs {
        if is_disallowed_ip(ip) {
            return Err("Blocked URL resolving to a private or non-public network address".into());
        }
    }
    // Prefer IPv4 if available for broad compatibility, else first validated IP.
    let chosen = addrs
        .iter()
        .copied()
        .find(|ip| ip.is_ipv4())
        .unwrap_or(addrs[0]);
    Ok((host, port, chosen))
}

fn format_curl_resolve(host: &str, port: u16, ip: IpAddr) -> String {
    let ip_str = match ip {
        IpAddr::V4(v4) => v4.to_string(),
        IpAddr::V6(v6) => format!("[{v6}]"),
    };
    format!("{host}:{port}:{ip_str}")
}

struct TempFileGuard(PathBuf);
impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

struct CurlHopResponse {
    status: u16,
    final_url: String,
    content_type: String,
    body: Vec<u8>,
}

fn curl_exec_safe_hops(
    initial_url: &str,
    referer: Option<&str>,
    extra_args: &[&str],
    max_bytes: usize,
    max_time_secs: u32,
    capture_body: bool,
) -> Result<CurlHopResponse, String> {
    let mut current_url = initial_url.trim().to_string();

    for _hop in 0..=MAX_REDIRECT_HOPS {
        let (host, port, ip) = resolve_and_validate_public_target(&current_url)?;
        let resolve_arg = format_curl_resolve(&host, port, ip);
        let tmp_guard = if capture_body {
            Some(TempFileGuard(
                std::env::temp_dir().join(format!("linen_curl_{}.tmp", Uuid::new_v4())),
            ))
        } else {
            None
        };

        let mut cmd = Command::new("/usr/bin/curl");
        cmd.args([
            "-sS",
            "-g",
            "--proto",
            "=http,https",
            "--connect-timeout",
            "15",
            "--max-time",
            &max_time_secs.to_string(),
            "--speed-time",
            "20",
            "--speed-limit",
            "512",
            "--resolve",
            &resolve_arg,
            "-A",
            USER_AGENT,
        ]);
        if max_bytes > 0 {
            cmd.args(["--max-filesize", &max_bytes.to_string()]);
        }
        if let Some(ref_url) = referer {
            if is_safe_public_http_url(ref_url) {
                cmd.args(["-e", ref_url]);
            }
        }
        cmd.args(extra_args);
        if let Some(guard) = &tmp_guard {
            cmd.arg("-o").arg(&guard.0);
        } else {
            cmd.args(["-o", "/dev/null"]);
        }
        cmd.args([
            "-w",
            "__STATUS__:%{http_code}\n__REDIR__:%{redirect_url}\n__CT__:%{content_type}\n",
            "--",
            &current_url,
        ]);

        let out = cmd
            .output()
            .map_err(|e| format!("Failed invoking curl: {e}"))?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            return Err(format!("Network request failed: {}", stderr.trim()));
        }

        let meta = String::from_utf8_lossy(&out.stdout);
        let mut status: u16 = 0;
        let mut redir = String::new();
        let mut content_type = String::new();
        for line in meta.lines() {
            if let Some(v) = line.strip_prefix("__STATUS__:") {
                status = v.trim().parse().unwrap_or(0);
            } else if let Some(v) = line.strip_prefix("__REDIR__:") {
                redir = v.trim().to_string();
            } else if let Some(v) = line.strip_prefix("__CT__:") {
                content_type = v.trim().to_ascii_lowercase();
            }
        }

        if matches!(status, 301 | 302 | 303 | 307 | 308) {
            if redir.is_empty() {
                return Err("Redirect response missing Location target".into());
            }
            if !is_safe_public_http_url(&redir) {
                return Err("Blocked redirect to non-public or unsafe URL".into());
            }
            current_url = redir;
            continue;
        }

        if !(200..300).contains(&status) {
            return Err(format!("HTTP {status} fetching URL"));
        }

        let body = if let Some(guard) = &tmp_guard {
            let meta_len = fs::metadata(&guard.0).map(|m| m.len() as usize).unwrap_or(0);
            if max_bytes > 0 && meta_len > max_bytes {
                return Err("Downloaded file exceeds size limit".into());
            }
            fs::read(&guard.0).map_err(|e| format!("Failed reading downloaded media: {e}"))?
        } else {
            Vec::new()
        };

        return Ok(CurlHopResponse {
            status,
            final_url: current_url,
            content_type,
            body,
        });
    }

    Err("Too many redirects".into())
}

fn format_duration_secs(secs: f64) -> Option<String> {
    if !secs.is_finite() || secs <= 0.0 {
        return None;
    }
    let total = secs.round() as u64;
    let h = total / 3600;
    let m = (total % 3600) / 60;
    let s = total % 60;
    if h > 0 {
        Some(format!("{h}:{m:02}:{s:02}"))
    } else {
        Some(format!("{m}:{s:02}"))
    }
}

fn parse_iso_duration(raw: &str) -> Option<String> {
    let s = raw.trim().to_ascii_uppercase();
    let rest = s.strip_prefix("PT").or_else(|| s.strip_prefix("P"))?;
    let mut num = String::new();
    let mut total_secs: f64 = 0.0;
    let mut saw_unit = false;
    for ch in rest.chars() {
        if ch.is_ascii_digit() || ch == '.' {
            num.push(ch);
        } else if ch == 'T' {
            num.clear();
        } else if !num.is_empty() {
            let val: f64 = num.parse().ok()?;
            num.clear();
            match ch {
                'D' => {
                    total_secs += val * 86400.0;
                    saw_unit = true;
                }
                'H' => {
                    total_secs += val * 3600.0;
                    saw_unit = true;
                }
                'M' => {
                    total_secs += val * 60.0;
                    saw_unit = true;
                }
                'S' => {
                    total_secs += val;
                    saw_unit = true;
                }
                _ => return None,
            }
        }
    }
    if saw_unit {
        format_duration_secs(total_secs)
    } else {
        None
    }
}

fn parse_positive_u32(raw: &str) -> Option<u32> {
    raw.trim().parse::<u32>().ok().filter(|&v| v > 0)
}

fn parse_json_u32(val: &serde_json::Value) -> Option<u32> {
    val.as_u64()
        .and_then(|v| u32::try_from(v).ok())
        .or_else(|| val.as_str().and_then(parse_positive_u32))
        .filter(|&v| v > 0)
}

fn curl_head_content_type(url: &str) -> Option<(String, String)> {
    let res = curl_exec_safe_hops(url, None, &["-I"], 0, 10, false).ok()?;
    Some((res.final_url, res.content_type))
}

fn curl_get_probe_content_type(url: &str) -> Option<(String, String)> {
    let res = curl_exec_safe_hops(url, None, &["-r", "0-0"], 1024, 10, false).ok()?;
    Some((res.final_url, res.content_type))
}

pub fn curl_download_bytes(url: &str, referer: Option<&str>, max_bytes: usize) -> Result<Vec<u8>, String> {
    let res = curl_exec_safe_hops(url, referer, &[], max_bytes, 120, true)?;
    if res.body.is_empty() {
        return Err("Downloaded file was empty".into());
    }
    if res.content_type.starts_with("text/html") || res.content_type.starts_with("application/xhtml") {
        return Err("URL returned an HTML page instead of a media file".into());
    }
    let _ = res.status;
    Ok(res.body)
}

fn fetch_html(url: &str) -> Result<(String, String, String), String> {
    let res = curl_exec_safe_hops(
        url,
        None,
        &[
            "-H",
            "Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        ],
        8_388_608,
        15,
        true,
    )?;
    let html = String::from_utf8_lossy(&res.body).into_owned();
    Ok((res.final_url, html, res.content_type))
}

fn decode_html_entities(input: &str) -> String {
    input
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&mdash;", "-")
        .replace("&ndash;", "-")
        .replace("&#8212;", "-")
        .replace("&#8211;", "-")
}

fn resolve_relative_url(candidate: &str, base_url: &str) -> Option<String> {
    let trimmed = decode_html_entities(candidate.trim());
    if trimmed.is_empty()
        || trimmed.starts_with("data:")
        || trimmed.starts_with("blob:")
        || trimmed.starts_with("javascript:")
        || trimmed.starts_with('#')
    {
        return None;
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return Some(trimmed);
    }
    let scheme = if base_url.starts_with("http://") {
        "http"
    } else {
        "https"
    };
    if trimmed.starts_with("//") {
        return Some(format!("{scheme}:{trimmed}"));
    }
    let after_scheme = base_url
        .strip_prefix("https://")
        .or_else(|| base_url.strip_prefix("http://"))?;
    let host_end = after_scheme.find('/').unwrap_or(after_scheme.len());
    let origin = format!("{scheme}://{}", &after_scheme[..host_end]);
    if trimmed.starts_with('/') {
        return Some(format!("{origin}{trimmed}"));
    }
    let path_part = &after_scheme[host_end..];
    let dir = match path_part.rsplit_once('/') {
        Some((prefix, _)) if !prefix.is_empty() => format!("{prefix}/"),
        _ => "/".to_string(),
    };
    Some(format!("{origin}{dir}{trimmed}"))
}

fn is_tag_boundary(s: &str, idx: usize) -> bool {
    match s.as_bytes().get(idx) {
        None => false,
        Some(b) => b.is_ascii_whitespace() || matches!(b, b'>' | b'/'),
    }
}

fn extract_html_title_with_lower(html: &str, lower: &str) -> String {
    let mut search_from = 0;
    let start_tag = loop {
        let Some(rel) = lower[search_from..].find("<title") else {
            return String::new();
        };
        let start = search_from + rel;
        if is_tag_boundary(lower, start + 6) {
            break start;
        }
        search_from = start + 6;
    };
    let Some(open_end_rel) = lower[start_tag..].find('>') else {
        return String::new();
    };
    let content_start = start_tag + open_end_rel + 1;
    let Some(close_rel) = lower[content_start..].find("</title>") else {
        return String::new();
    };
    let raw = &html[content_start..content_start + close_rel];
    decode_html_entities(raw)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
fn extract_html_title(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    extract_html_title_with_lower(html, &lower)
}

fn extract_link_href_with_lower(html: &str, lower: &str, rel_needle: &str) -> Option<String> {
    let mut search_from = 0;
    while let Some(pos) = lower[search_from..].find("<link") {
        let start = search_from + pos;
        if !is_tag_boundary(lower, start + 5) {
            search_from = start + 5;
            continue;
        }
        let end = match lower[start..].find('>') {
            Some(rel) => start + rel + 1,
            None => break,
        };
        search_from = end;
        let tag = &html[start..end];
        if let Some(rel) = extract_attr(tag, "rel") {
            if rel
                .to_ascii_lowercase()
                .split_whitespace()
                .any(|tok| tok == rel_needle)
            {
                if let Some(href) = extract_attr(tag, "href") {
                    let decoded = decode_html_entities(href.trim());
                    if !decoded.is_empty() {
                        return Some(decoded);
                    }
                }
            }
        }
    }
    None
}

fn is_likely_embed_html_url(url: &str) -> bool {
    let lower = url.to_lowercase();
    let path_part = lower.split('?').next().unwrap_or(&lower);
    lower.contains("youtube.com/embed")
        || lower.contains("youtu.be/")
        || lower.contains("player.vimeo.com/video")
        || lower.contains("vimeo.com/moogaloop")
        || lower.contains("dailymotion.com/embed")
        || lower.contains("twitch.tv/")
        || path_part.ends_with(".html")
        || path_part.ends_with(".htm")
        || path_part.ends_with(".php")
        || path_part.ends_with(".swf")
}

fn is_likely_junk_image_url(url: &str) -> bool {
    let lower = url.to_lowercase();
    let path_part = lower.split('?').next().unwrap_or(&lower);
    path_part.ends_with(".ico")
        || lower.contains("favicon")
        || lower.contains("apple-touch-icon")
        || lower.contains("/sprite")
        || lower.contains("1x1")
        || lower.contains("spacer.")
        || lower.contains("blank.gif")
        || lower.contains("gravatar.com")
        || lower.contains("/pixel.")
        || lower.contains("doubleclick.net")
        || lower.contains("analytics")
        || lower.contains("details.so/og-inspo.png")
}

#[derive(Default)]
struct JsonLdMedia {
    video_url: Option<String>,
    image_url: Option<String>,
    poster_url: Option<String>,
    title: Option<String>,
    description: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    duration: Option<String>,
}

fn pick_json_url(val: &serde_json::Value, base_url: &str) -> Option<String> {
    if let Some(s) = val.as_str() {
        return resolve_relative_url(s, base_url);
    }
    if let Some(arr) = val.as_array() {
        for item in arr {
            if let Some(found) = pick_json_url(item, base_url) {
                return Some(found);
            }
        }
    } else if let Some(obj) = val.as_object() {
        if let Some(u) = obj.get("contentUrl").and_then(|v| pick_json_url(v, base_url)) {
            return Some(u);
        }
        if let Some(u) = obj.get("url").and_then(|v| pick_json_url(v, base_url)) {
            return Some(u);
        }
    }
    None
}

fn visit_json_ld(node: &serde_json::Value, base_url: &str, out: &mut JsonLdMedia) {
    if let Some(arr) = node.as_array() {
        for item in arr {
            visit_json_ld(item, base_url, out);
        }
        return;
    }
    let Some(obj) = node.as_object() else {
        return;
    };
    let mut types = Vec::new();
    if let Some(t) = obj.get("@type") {
        if let Some(s) = t.as_str() {
            types.push(s.to_lowercase());
        } else if let Some(arr) = t.as_array() {
            for item in arr {
                if let Some(s) = item.as_str() {
                    types.push(s.to_lowercase());
                }
            }
        }
    }

    if types.iter().any(|t| t == "videoobject") {
        if out.video_url.is_none() {
            if let Some(vid) = obj.get("contentUrl").and_then(|v| pick_json_url(v, base_url)) {
                if !is_likely_embed_html_url(&vid) {
                    out.video_url = Some(vid);
                }
            }
        }
        if out.poster_url.is_none() {
            out.poster_url = obj
                .get("thumbnailUrl")
                .or_else(|| obj.get("image"))
                .and_then(|v| pick_json_url(v, base_url));
        }
        if out.title.is_none() {
            out.title = obj
                .get("name")
                .and_then(|v| v.as_str())
                .map(|s| decode_html_entities(s.trim()))
                .filter(|s| !s.is_empty());
        }
        if out.description.is_none() {
            out.description = obj
                .get("description")
                .and_then(|v| v.as_str())
                .map(|s| decode_html_entities(s.trim()))
                .filter(|s| !s.is_empty());
        }
        if out.width.is_none() {
            out.width = obj.get("width").and_then(parse_json_u32);
        }
        if out.height.is_none() {
            out.height = obj.get("height").and_then(parse_json_u32);
        }
        if out.duration.is_none() {
            out.duration = obj
                .get("duration")
                .and_then(|v| v.as_str())
                .and_then(parse_iso_duration);
        }
    } else if types.iter().any(|t| t == "imageobject") {
        if out.image_url.is_none() {
            if let Some(img) = obj
                .get("contentUrl")
                .or_else(|| obj.get("url"))
                .and_then(|v| pick_json_url(v, base_url))
            {
                if !is_likely_junk_image_url(&img) {
                    out.image_url = Some(img);
                }
            }
        }
        if out.title.is_none() {
            out.title = obj
                .get("name")
                .and_then(|v| v.as_str())
                .map(|s| decode_html_entities(s.trim()))
                .filter(|s| !s.is_empty());
        }
        if out.width.is_none() {
            out.width = obj.get("width").and_then(parse_json_u32);
        }
        if out.height.is_none() {
            out.height = obj.get("height").and_then(parse_json_u32);
        }
    } else {
        if let Some(v) = obj.get("video") {
            visit_json_ld(v, base_url, out);
        }
        if out.image_url.is_none() {
            if let Some(img) = obj.get("image").and_then(|v| pick_json_url(v, base_url)) {
                if !is_likely_junk_image_url(&img) {
                    out.image_url = Some(img);
                }
            }
        }
        if let Some(graph) = obj.get("@graph") {
            visit_json_ld(graph, base_url, out);
        }
    }
}

fn extract_json_ld_media_with_lower(html: &str, lower: &str, base_url: &str) -> JsonLdMedia {
    let mut out = JsonLdMedia::default();
    let mut pos = 0;
    while let Some(rel) = lower[pos..].find("<script") {
        let start = pos + rel;
        if !is_tag_boundary(lower, start + 7) {
            pos = start + 7;
            continue;
        }
        let Some(open_end_rel) = lower[start..].find('>') else {
            break;
        };
        let open_end = start + open_end_rel + 1;
        let Some(close_rel) = lower[open_end..].find("</script>") else {
            break;
        };
        let close_start = open_end + close_rel;
        pos = close_start + 9;

        let open_tag_lower = &lower[start..open_end];
        if !open_tag_lower.contains("application/ld+json") {
            continue;
        }
        let body = html[open_end..close_start].trim();
        if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(body) {
            visit_json_ld(&parsed, base_url, &mut out);
        }
    }
    out
}

#[cfg(test)]
fn extract_json_ld_media(html: &str, base_url: &str) -> JsonLdMedia {
    let lower = html.to_ascii_lowercase();
    extract_json_ld_media_with_lower(html, &lower, base_url)
}

fn extract_inline_video_with_lower(html: &str, lower: &str, base_url: &str) -> Option<(String, Option<String>)> {
    let mut best: Option<(String, Option<String>, i32)> = None;
    let mut pos = 0;

    while let Some(rel) = lower[pos..].find("<video") {
        let start = pos + rel;
        if !is_tag_boundary(lower, start + 6) {
            pos = start + 6;
            continue;
        }
        let Some(open_end_rel) = lower[start..].find('>') else {
            break;
        };
        let open_end = start + open_end_rel + 1;
        let (close_start, next_pos) = match lower[open_end..].find("</video>") {
            Some(r) => {
                let cs = open_end + r;
                if let Some(nv_rel) = lower[open_end..cs].find("<video") {
                    let nv = open_end + nv_rel;
                    if is_tag_boundary(lower, nv + 6) {
                        (nv, nv)
                    } else {
                        (cs, cs + "</video>".len())
                    }
                } else {
                    (cs, cs + "</video>".len())
                }
            }
            None => (open_end, open_end),
        };
        pos = next_pos;

        let open_tag = &html[start..open_end];
        let open_lower = &lower[start..open_end];
        let inner = &html[open_end..close_start];
        let inner_lower = &lower[open_end..close_start];

        let poster_url = extract_attr(open_tag, "poster").and_then(|p| resolve_relative_url(p, base_url));
        let is_hero = open_lower.contains("data-inspo-hero-media")
            || open_lower.contains("hero")
            || open_lower.contains("detail");

        if let Some(direct) = extract_attr(open_tag, "src")
            .or_else(|| extract_attr(open_tag, "data-src"))
            .and_then(|s| resolve_relative_url(s, base_url))
        {
            let lower_path = direct.to_ascii_lowercase();
            let path_part = lower_path.split('?').next().unwrap_or(&lower_path);
            if !is_likely_embed_html_url(&direct)
                && (path_part.ends_with(".mp4")
                    || path_part.ends_with(".webm")
                    || path_part.ends_with(".mov")
                    || path_part.ends_with(".m4v")
                    || lower_path.contains("stream.mux.com/"))
            {
                let score = if is_hero { 100 } else { 60 };
                if best.as_ref().map(|b| score > b.2).unwrap_or(true) {
                    best = Some((direct, poster_url.clone(), score));
                }
            }
        }

        let mut s_pos = 0;
        while let Some(s_rel) = inner_lower[s_pos..].find("<source") {
            let s_start = s_pos + s_rel;
            if !is_tag_boundary(inner_lower, s_start + 7) {
                s_pos = s_start + 7;
                continue;
            }
            let Some(s_end_rel) = inner_lower[s_start..].find('>') else {
                break;
            };
            let s_end = s_start + s_end_rel + 1;
            s_pos = s_end;

            let s_tag = &inner[s_start..s_end];
            let Some(resolved) = extract_attr(s_tag, "src")
                .or_else(|| extract_attr(s_tag, "data-src"))
                .and_then(|s| resolve_relative_url(s, base_url))
            else {
                continue;
            };
            if is_likely_embed_html_url(&resolved) {
                continue;
            }
            let s_type = extract_attr(s_tag, "type").unwrap_or("").to_lowercase();
            let s_media = extract_attr(s_tag, "media").unwrap_or("").to_lowercase();
            let lower_url = resolved.to_lowercase();
            let path_part = lower_url.split('?').next().unwrap_or(&lower_url);
            let is_hls = path_part.ends_with(".m3u8") || s_type.contains("mpegurl");
            if is_hls && !lower_url.contains("stream.mux.com/") {
                continue;
            }
            let is_video_src = path_part.ends_with(".mp4")
                || path_part.ends_with(".webm")
                || path_part.ends_with(".mov")
                || path_part.ends_with(".m4v")
                || s_type.starts_with("video/")
                || lower_url.contains("stream.mux.com/");
            if !is_video_src {
                continue;
            }
            let mut score = if is_hero { 100 } else { 60 };
            if path_part.ends_with(".mp4") || s_type.contains("mp4") {
                score += 20;
            }
            if s_media.contains("max-width") || path_part.contains("/small-") || path_part.contains("/small_") {
                score -= 25;
            }
            if path_part.contains("/big-") || path_part.contains("/big_") || path_part.contains("1080") {
                score += 15;
            }
            if best.as_ref().map(|b| score > b.2).unwrap_or(true) {
                best = Some((resolved, poster_url.clone(), score));
            }
        }
    }

    best.map(|(v, p, _)| (v, p))
}

fn extract_inline_video(html: &str, base_url: &str) -> Option<(String, Option<String>)> {
    let lower = html.to_ascii_lowercase();
    extract_inline_video_with_lower(html, &lower, base_url)
}

fn extract_scoped_video_block<'a>(html: &'a str, lower: &str, required_attr_substring: &str) -> Option<&'a str> {
    let req = required_attr_substring.to_ascii_lowercase();
    let mut pos = 0;
    while let Some(rel) = lower[pos..].find("<video") {
        let start = pos + rel;
        if !is_tag_boundary(lower, start + 6) {
            pos = start + 6;
            continue;
        }
        let Some(open_end_rel) = lower[start..].find('>') else {
            break;
        };
        let open_end = start + open_end_rel + 1;
        if lower[start..open_end].contains(&req) {
            let end = lower[open_end..]
                .find("</video>")
                .map(|r| open_end + r + "</video>".len())
                .unwrap_or(open_end);
            return Some(&html[start..end]);
        }
        pos = open_end;
    }
    None
}

fn pick_best_from_srcset(srcset: &str) -> Option<String> {
    let mut best_url: Option<String> = None;
    let mut best_score: i32 = -1;
    let bytes = srcset.as_bytes();
    let len = bytes.len();
    let mut i = 0;

    while i < len {
        while i < len && (bytes[i].is_ascii_whitespace() || bytes[i] == b',') {
            i += 1;
        }
        if i >= len {
            break;
        }
        let url_start = i;
        while i < len && !bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let mut url = &srcset[url_start..i];
        let mut desc = "";
        if url.ends_with(',') {
            url = url.trim_end_matches(',');
        } else {
            while i < len && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            let desc_start = i;
            while i < len && bytes[i] != b',' {
                i += 1;
            }
            desc = srcset[desc_start..i].split_whitespace().next().unwrap_or("");
            if i < len && bytes[i] == b',' {
                i += 1;
            }
        }
        if url.is_empty() {
            continue;
        }
        let desc_lower = desc.to_ascii_lowercase();
        let score = if let Some(w) = desc_lower.strip_suffix('w') {
            w.parse::<i32>().unwrap_or(1)
        } else if let Some(x) = desc_lower.strip_suffix('x') {
            (x.parse::<f32>().unwrap_or(1.0) * 1000.0) as i32
        } else {
            1
        };
        if score >= best_score {
            best_score = score;
            best_url = Some(url.to_string());
        }
    }
    best_url
}

fn extract_hero_image_fallback_with_lower(html: &str, lower: &str, base_url: &str) -> Option<String> {
    let mut best: Option<(String, i32)> = None;
    let mut pos = 0;

    while let Some(rel) = lower[pos..].find("<img") {
        let start = pos + rel;
        if !is_tag_boundary(lower, start + 4) {
            pos = start + 4;
            continue;
        }
        let Some(end_rel) = lower[start..].find('>') else {
            break;
        };
        let end = start + end_rel + 1;
        pos = end;

        let tag = &html[start..end];
        let tag_lower = &lower[start..end];
        let srcset = extract_attr(tag, "srcset").or_else(|| extract_attr(tag, "data-srcset"));
        let raw_opt = srcset
            .and_then(pick_best_from_srcset)
            .or_else(|| extract_attr(tag, "src").map(|s| s.to_string()))
            .or_else(|| extract_attr(tag, "data-src").map(|s| s.to_string()))
            .or_else(|| extract_attr(tag, "data-original").map(|s| s.to_string()));
        let Some(resolved) = raw_opt.and_then(|r| resolve_relative_url(&r, base_url)) else {
            continue;
        };
        if is_likely_junk_image_url(&resolved) {
            continue;
        }
        let lower_url = resolved.to_lowercase();
        let path_part = lower_url.split('?').next().unwrap_or(&lower_url);
        if path_part.ends_with(".svg") {
            continue;
        }

        let w = extract_attr(tag, "width")
            .and_then(|s| s.parse::<i32>().ok())
            .unwrap_or(0);
        let h = extract_attr(tag, "height")
            .and_then(|s| s.parse::<i32>().ok())
            .unwrap_or(0);
        if (w > 0 && w < 80) || (h > 0 && h < 80) {
            continue;
        }

        let mut score = 20;
        if tag_lower.contains("data-inspo-hero-media") || tag_lower.contains("fetchpriority=\"high\"") {
            score += 80;
        }
        if tag_lower.contains("hero")
            || tag_lower.contains("featured")
            || tag_lower.contains("cover")
            || tag_lower.contains("detail")
        {
            score += 25;
        }
        if w >= 400 || h >= 300 {
            score += 30;
        } else if w >= 200 || h >= 200 {
            score += 15;
        }
        if path_part.ends_with(".jpg")
            || path_part.ends_with(".jpeg")
            || path_part.ends_with(".webp")
            || path_part.ends_with(".png")
            || path_part.ends_with(".avif")
        {
            score += 10;
        }

        if best.as_ref().map(|b| score > b.1).unwrap_or(true) {
            best = Some((resolved, score));
        }
    }

    best.map(|(u, _)| u)
}

#[cfg(test)]
fn extract_hero_image_fallback(html: &str, base_url: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    extract_hero_image_fallback_with_lower(html, &lower, base_url)
}

fn extract_tag_matching_with_lower(
    html: &str,
    lower: &str,
    tag_name: &str,
    required_attr_substring: &str,
) -> Option<String> {
    let needle = format!("<{}", tag_name.to_ascii_lowercase());
    let req = required_attr_substring.to_ascii_lowercase();
    let mut pos = 0;
    while let Some(rel) = lower[pos..].find(&needle) {
        let start = pos + rel;
        if !is_tag_boundary(lower, start + needle.len()) {
            pos = start + needle.len();
            continue;
        }
        let Some(end_rel) = lower[start..].find('>') else {
            break;
        };
        let end = start + end_rel + 1;
        pos = end;
        if lower[start..end].contains(&req) {
            return Some(html[start..end].to_string());
        }
    }
    None
}

fn normalize_mux_url(raw_url: &str) -> String {
    let lower = raw_url.to_ascii_lowercase();
    if let Some(after) = lower.strip_prefix("https://stream.mux.com/") {
        if let Some(idx) = after.find(".m3u8") {
            let playback_id = &raw_url["https://stream.mux.com/".len().."https://stream.mux.com/".len() + idx];
            for quality in ["high.mp4", "medium.mp4", "low.mp4"] {
                let candidate = format!("https://stream.mux.com/{playback_id}/{quality}");
                if let Some((_, ct)) = curl_head_content_type(&candidate) {
                    if ct.starts_with("video/") {
                        return candidate;
                    }
                }
            }
        }
    }
    raw_url.to_string()
}

fn extract_meta_with_lower(html: &str, lower: &str, key: &str) -> Option<String> {
    let mut search_from = 0;
    while let Some(pos) = lower[search_from..].find("<meta") {
        let start = search_from + pos;
        if !is_tag_boundary(lower, start + 5) {
            search_from = start + 5;
            continue;
        }
        let end = match lower[start..].find('>') {
            Some(rel) => start + rel + 1,
            None => break,
        };
        search_from = end;
        let tag = &html[start..end];
        let prop_match = extract_attr(tag, "property")
            .or_else(|| extract_attr(tag, "name"))
            .map(|v| v.eq_ignore_ascii_case(key))
            .unwrap_or(false);
        if !prop_match {
            continue;
        }
        if let Some(val) = extract_attr(tag, "content") {
            let decoded = decode_html_entities(val.trim());
            if !decoded.is_empty() {
                return Some(decoded);
            }
        }
    }
    None
}

#[cfg(test)]
fn extract_meta(html: &str, key: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    extract_meta_with_lower(html, &lower, key)
}

fn extract_attr<'a>(tag: &'a str, attr: &str) -> Option<&'a str> {
    let lower = tag.to_ascii_lowercase();
    let attr_lower = attr.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    for quote in ['"', '\''] {
        let pat = format!("{attr_lower}={quote}");
        let mut search_from = 0;
        while let Some(rel) = lower[search_from..].find(&pat) {
            let idx = search_from + rel;
            search_from = idx + pat.len();
            if idx > 0 && !bytes[idx - 1].is_ascii_whitespace() {
                continue;
            }
            let val_start = idx + pat.len();
            if let Some(end_rel) = tag[val_start..].find(quote) {
                return Some(&tag[val_start..val_start + end_rel]);
            }
        }
    }
    None
}

fn extract_urls_containing(html: &str, must_contain: &str, exts: &[&str]) -> Vec<String> {
    let normalized = html.replace("\\u002F", "/").replace("\\/", "/");
    let mut results = Vec::new();
    let mut pos = 0;
    while let Some(rel) = normalized[pos..].find("https://") {
        let start = pos + rel;
        let rest = &normalized[start..];
        let end_rel = rest
            .find(['"', '\'', '<', '>', ' ', '\n', '\r', '\t', ')', ']'])
            .unwrap_or(rest.len());
        let candidate = &rest[..end_rel];
        pos = start + end_rel.max(8);

        let clean = candidate.trim_end_matches('\\');
        let lower = clean.to_lowercase();
        let path_part = lower.split('?').next().unwrap_or(&lower);
        if (must_contain.is_empty() || lower.contains(must_contain))
            && exts.iter().any(|ext| path_part.ends_with(ext))
            && !results.iter().any(|r| r == clean)
        {
            results.push(clean.to_string());
        }
    }
    results
}

fn infer_ext_from_url_or_ct(url: &str, content_type: &str) -> (String, bool) {
    let path = url.split('?').next().unwrap_or(url).to_lowercase();
    if path.ends_with(".mp4") || path.ends_with(".m4v") || content_type.contains("video/mp4") {
        return ("MP4".into(), true);
    }
    if path.ends_with(".webm") || content_type.contains("video/webm") {
        return ("WEBM".into(), true);
    }
    if path.ends_with(".mov") || content_type.contains("video/quicktime") {
        return ("MOV".into(), true);
    }
    if path.ends_with(".png") || content_type.contains("image/png") {
        return ("PNG".into(), false);
    }
    if path.ends_with(".webp") || content_type.contains("image/webp") {
        return ("WEBP".into(), false);
    }
    if path.ends_with(".avif") || content_type.contains("image/avif") {
        return ("AVIF".into(), false);
    }
    if path.ends_with(".gif") || content_type.contains("image/gif") {
        return ("GIF".into(), false);
    }
    if path.ends_with(".svg") || content_type.contains("image/svg") {
        return ("SVG".into(), false);
    }
    ("JPG".into(), false)
}

fn detect_source_site(url: &str) -> String {
    let lower = url.to_ascii_lowercase();
    if lower.contains("details.so")
        || lower.contains("inspiration-library.b-cdn.net")
        || lower.contains("inspo-sec-9072.b-cdn.net")
    {
        "Details.so".into()
    } else if lower.contains("cosmos.so") || lower.contains("cosmos.co") || lower.contains("cdn.cosmos.so") {
        "Cosmos".into()
    } else if lower.contains("designeer.xyz") {
        "Designeer".into()
    } else if lower.contains("recent.design") {
        "Recent".into()
    } else if lower.contains("savee.com") || lower.contains("savee.it") || lower.contains("savee-cdn.com") {
        "Savee".into()
    } else if lower.contains("pinterest.") || lower.contains("pin.it") || lower.contains("pinimg.com") {
        "Pinterest".into()
    } else {
        let after_scheme = if lower.starts_with("https://") {
            &url[8..]
        } else if lower.starts_with("http://") {
            &url[7..]
        } else {
            url
        };
        let authority = after_scheme
            .split(['/', '?', '#'])
            .next()
            .unwrap_or("Web");
        let host = if authority.starts_with('[') {
            authority
                .find(']')
                .map(|end| &authority[..=end])
                .unwrap_or(authority)
        } else {
            authority.split(':').next().unwrap_or(authority)
        };
        let host = if host.len() >= 4 && host[..4].eq_ignore_ascii_case("www.") {
            &host[4..]
        } else {
            host
        };
        if host.is_empty() {
            "Web".into()
        } else {
            host.to_string()
        }
    }
}

fn strip_end_pattern_ci(input: &str, seps: &[char], suffix: &str) -> String {
    let trimmed = input.trim_end();
    let lower = trimmed.to_ascii_lowercase();
    let suffix_lower = suffix.to_ascii_lowercase();
    if !lower.ends_with(&suffix_lower) {
        return input.to_string();
    }
    let before = trimmed[..trimmed.len() - suffix.len()].trim_end();
    if let Some(last_ch) = before.chars().next_back() {
        if seps.contains(&last_ch) {
            return before[..before.len() - last_ch.len_utf8()]
                .trim_end()
                .to_string();
        }
    }
    input.to_string()
}

fn strip_end_phrase_ci(input: &str, phrase: &str) -> Option<String> {
    let trimmed = input.trim_end();
    let lower = trimmed.to_ascii_lowercase();
    let phrase_lower = phrase.to_ascii_lowercase();
    if lower.ends_with(&phrase_lower) {
        Some(
            trimmed[..trimmed.len() - phrase.len()]
                .trim_end()
                .to_string(),
        )
    } else {
        None
    }
}

fn clean_title(raw: &str, fallback: &str) -> String {
    let mut s = raw.trim().to_string();
    // Match vite.config.ts end-anchored case-insensitive suffix rules
    if let Some(stripped) = strip_end_phrase_ci(&s, "design inspiration | Details.so") {
        s = stripped;
    } else {
        // Also handle extra whitespace around '|' before 'Details.so'
        let before_details = strip_end_pattern_ci(&s, &['|'], "Details.so");
        if before_details != s {
            if let Some(without_phrase) = strip_end_phrase_ci(&before_details, "design inspiration") {
                s = without_phrase;
            } else {
                s = before_details;
            }
        }
    }
    s = strip_end_pattern_ci(&s, &['|'], "Designeer");
    s = strip_end_pattern_ci(&s, &['—', '-'], "Recent");
    s = strip_end_pattern_ci(&s, &['|', '-'], "Savee");
    let after_pin_bar = strip_end_pattern_ci(&s, &['|'], "Pinterest");
    if after_pin_bar != s {
        s = after_pin_bar;
    } else if let Some(after_on_pin) = strip_end_phrase_ci(&s, "on Pinterest") {
        // Require whitespace boundary before "on Pinterest"
        let trimmed_before = s[..s.len() - "on Pinterest".len()].to_string();
        if trimmed_before.ends_with(char::is_whitespace) {
            s = after_on_pin;
        }
    }
    s = strip_end_pattern_ci(&s, &['|', '/', '·', '-'], "Cosmos");
    // Normalize em dashes with surrounding whitespace to " - "
    while let Some(idx) = s.find('—') {
        let left = s[..idx].trim_end();
        let right = s[idx + '—'.len_utf8()..].trim_start();
        s = format!("{left} - {right}");
    }
    let t = s.trim();
    if t.is_empty() || t.eq_ignore_ascii_case("Found on Cosmos") {
        fallback.to_string()
    } else {
        t.chars().take(90).collect()
    }
}

fn extract_cosmos_element_id(url: &str) -> Option<u64> {
    let lower = url.to_lowercase();
    if !lower.contains("cosmos.so") && !lower.contains("cosmos.co") {
        return None;
    }
    if let Some(after_e) = lower.split("/e/").nth(1) {
        let digits: String = after_e.chars().take_while(|c| c.is_ascii_digit()).collect();
        if let Ok(id) = digits.parse::<u64>() {
            return Some(id);
        }
    }
    for key in ["elementid=", "element="] {
        if let Some(after) = lower.split(key).nth(1) {
            let digits: String = after.chars().take_while(|c| c.is_ascii_digit()).collect();
            if let Ok(id) = digits.parse::<u64>() {
                return Some(id);
            }
        }
    }
    None
}

fn resolve_cosmos_element(element_id: u64, canonical_url: &str) -> Option<ResolvedMedia> {
    let body = serde_json::json!({
        "query": "query($id: ElementId!) { elementView(elementId: $id) { element { __typename ... on ElementWithMediaTile { media { __typename url width height ... on Video { thumbnail { url } duration mux { mp4Url(quality: MEDIUM) } } ... on AnimatedImage { video { url } } } } } } }",
        "variables": { "id": element_id }
    })
    .to_string();

    let out = Command::new("/usr/bin/curl")
        .args([
            "-sS",
            "--proto",
            "=http,https",
            "--proto-redir",
            "=http,https",
            "--max-time",
            "10",
            "-A",
            USER_AGENT,
            "-H",
            "content-type: application/json",
            "-H",
            "origin: https://www.cosmos.so",
            "-H",
            "referer: https://www.cosmos.so/",
            "--data",
            &body,
            "--",
            "https://api.cosmos.so/graphql",
        ])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }

    let json: serde_json::Value = serde_json::from_slice(&out.stdout).ok()?;
    let media = json.pointer("/data/elementView/element/media")?;
    let typename = media.get("__typename").and_then(|v| v.as_str()).unwrap_or("");
    let width = media.get("width").and_then(parse_json_u32);
    let height = media.get("height").and_then(parse_json_u32);
    let duration = media
        .get("duration")
        .and_then(|v| v.as_f64())
        .and_then(format_duration_secs);

    if typename == "Video" {
        let video_url = media
            .get("url")
            .and_then(|v| v.as_str())
            .or_else(|| media.pointer("/mux/mp4Url").and_then(|v| v.as_str()))?;
        if !is_safe_public_http_url(video_url) {
            return None;
        }
        let poster_url = media
            .pointer("/thumbnail/url")
            .and_then(|v| v.as_str())
            .filter(|u| is_safe_public_http_url(u))
            .map(|s| s.to_string());
        let (ext, _) = infer_ext_from_url_or_ct(video_url, "video/mp4");
        return Some(ResolvedMedia {
            kind: "video".into(),
            media_url: video_url.to_string(),
            poster_url,
            title: "Cosmos video".into(),
            notes: String::new(),
            source_url: canonical_url.to_string(),
            source_site: "Cosmos".into(),
            ext,
            width,
            height,
            duration,
        });
    }

    if typename == "AnimatedImage" {
        if let Some(video_url) = media.pointer("/video/url").and_then(|v| v.as_str()) {
            if !is_safe_public_http_url(video_url) {
                return None;
            }
            let poster_url = media
                .get("url")
                .and_then(|v| v.as_str())
                .filter(|u| is_safe_public_http_url(u))
                .map(|s| s.to_string());
            let (ext, _) = infer_ext_from_url_or_ct(video_url, "video/mp4");
            return Some(ResolvedMedia {
                kind: "video".into(),
                media_url: video_url.to_string(),
                poster_url,
                title: "Cosmos video".into(),
                notes: String::new(),
                source_url: canonical_url.to_string(),
                source_site: "Cosmos".into(),
                ext,
                width,
                height,
                duration,
            });
        }
    }

    if let Some(url) = media.get("url").and_then(|v| v.as_str()) {
        if !is_safe_public_http_url(url) {
            return None;
        }
        let (ext, is_vid) = infer_ext_from_url_or_ct(url, "image/jpeg");
        return Some(ResolvedMedia {
            kind: if is_vid { "video".into() } else { "image".into() },
            media_url: url.to_string(),
            poster_url: None,
            title: if is_vid { "Cosmos video".into() } else { "Cosmos visual".into() },
            notes: String::new(),
            source_url: canonical_url.to_string(),
            source_site: "Cosmos".into(),
            ext,
            width,
            height,
            duration: if is_vid { duration } else { None },
        });
    }

    None
}

#[derive(Default)]
struct PinterestExtracted {
    mp4_url: Option<String>,
    hls_url: Option<String>,
    poster_url: Option<String>,
    image_url: Option<String>,
    title: Option<String>,
    description: Option<String>,
    video_width: Option<u32>,
    video_height: Option<u32>,
    video_duration: Option<String>,
    image_width: Option<u32>,
    image_height: Option<u32>,
}

struct PinterestVideoCandidate {
    url: String,
    thumb: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    duration: Option<String>,
    score: i64,
}

fn collect_pinterest_video_list(
    video_list: &serde_json::Value,
    best_mp4: &mut Option<PinterestVideoCandidate>,
    best_hls: &mut Option<PinterestVideoCandidate>,
) {
    let Some(map) = video_list.as_object() else {
        return;
    };
    for (key, entry) in map {
        let Some(obj) = entry.as_object() else {
            continue;
        };
        let Some(raw_url) = obj.get("url").and_then(|v| v.as_str()) else {
            continue;
        };
        if !is_safe_public_http_url(raw_url) {
            continue;
        }
        let lower = raw_url.to_lowercase();
        let path_part = lower.split('?').next().unwrap_or(&lower);
        let w = obj.get("width").and_then(|v| v.as_i64()).unwrap_or(0);
        let h = obj.get("height").and_then(|v| v.as_i64()).unwrap_or(0);
        let width_opt = u32::try_from(w).ok().filter(|&v| v > 0);
        let height_opt = u32::try_from(h).ok().filter(|&v| v > 0);
        let duration = obj
            .get("duration")
            .and_then(|v| v.as_f64())
            .filter(|&d| d > 0.0)
            .map(|d| if d > 600.0 { d / 1000.0 } else { d })
            .and_then(format_duration_secs);
        let thumb = obj
            .get("thumbnail")
            .and_then(|v| v.as_str())
            .filter(|u| is_safe_public_http_url(u))
            .map(|s| s.to_string());
        let mut score = if w > 0 && h > 0 { (w * h).min(4_000_000) / 1000 } else { 100 };
        let key_upper = key.to_uppercase();
        if key_upper.contains("720P")
            || key_upper.contains("1080P")
            || key_upper.contains("V_EXP7")
            || path_part.contains("720p")
            || path_part.contains("1080p")
        {
            score += 5000;
        }
        let candidate = PinterestVideoCandidate {
            url: raw_url.to_string(),
            thumb,
            width: width_opt,
            height: height_opt,
            duration,
            score,
        };
        if path_part.ends_with(".mp4") || path_part.ends_with(".webm") || path_part.ends_with(".mov") {
            if best_mp4.as_ref().map(|b| score > b.score).unwrap_or(true) {
                *best_mp4 = Some(candidate);
            }
        } else if path_part.ends_with(".m3u8")
            && best_hls.as_ref().map(|b| score > b.score).unwrap_or(true)
        {
            *best_hls = Some(candidate);
        }
    }
}

fn extract_pinterest_pin_id(url: &str) -> Option<String> {
    let after_pin = url.split("/pin/").nth(1)?;
    let segment = after_pin.split(['?', '#', '/']).next()?;
    let tail = segment.rsplit("--").next().unwrap_or(segment);
    let digits: String = tail.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.len() >= 6 {
        Some(digits)
    } else {
        None
    }
}

fn extract_pinterest_pws_data_with_lower(
    html: &str,
    lower: &str,
    pin_id: Option<&str>,
) -> PinterestExtracted {
    let mut out = PinterestExtracted::default();
    let mut best_mp4: Option<PinterestVideoCandidate> = None;
    let mut best_hls: Option<PinterestVideoCandidate> = None;

    let mut pos = 0;
    while let Some(rel) = lower[pos..].find("<script") {
        let start = pos + rel;
        if !is_tag_boundary(lower, start + 7) {
            pos = start + 7;
            continue;
        }
        let Some(open_end_rel) = lower[start..].find('>') else {
            break;
        };
        let open_end = start + open_end_rel + 1;
        let Some(close_rel) = lower[open_end..].find("</script>") else {
            break;
        };
        let close_start = open_end + close_rel;
        pos = close_start + 9;

        let open_tag = &lower[start..open_end];
        if !open_tag.contains("__pws_initial_props__") && !open_tag.contains("__pws_data__") {
            continue;
        }
        let body = html[open_end..close_start].trim();
        let Ok(parsed) = serde_json::from_str::<serde_json::Value>(body) else {
            continue;
        };
        let pins = parsed
            .pointer("/initialReduxState/pins")
            .or_else(|| parsed.pointer("/props/initialReduxState/pins"))
            .and_then(|v| v.as_object());
        let Some(pins_map) = pins else {
            continue;
        };
        let pin_obj = pin_id
            .and_then(|id| pins_map.get(id))
            .or_else(|| pins_map.values().next());
        let Some(pin) = pin_obj else {
            continue;
        };

        if out.title.is_none() {
            out.title = ["title", "grid_title", "seo_title"]
                .iter()
                .find_map(|k| pin.get(*k).and_then(|v| v.as_str()))
                .map(|s| decode_html_entities(s.trim()))
                .filter(|s| !s.is_empty());
        }
        if out.description.is_none() {
            out.description = ["description", "grid_description", "seo_description"]
                .iter()
                .find_map(|k| pin.get(*k).and_then(|v| v.as_str()))
                .map(|s| decode_html_entities(s.trim()))
                .filter(|s| !s.is_empty());
        }
        if out.image_url.is_none() {
            for ptr in ["/images/orig", "/images/736x", "/images/564x"] {
                if let Some(img_obj) = pin.pointer(ptr).and_then(|v| v.as_object()) {
                    if let Some(u) = img_obj.get("url").and_then(|v| v.as_str()) {
                        out.image_url = Some(u.to_string());
                        out.image_width = img_obj.get("width").and_then(parse_json_u32);
                        out.image_height = img_obj.get("height").and_then(parse_json_u32);
                        break;
                    }
                }
            }
        }
        if let Some(vlist) = pin.pointer("/videos/video_list") {
            collect_pinterest_video_list(vlist, &mut best_mp4, &mut best_hls);
        }
        if let Some(pages) = pin.pointer("/story_pin_data/pages").and_then(|v| v.as_array()) {
            for page in pages {
                if let Some(blocks) = page.get("blocks").and_then(|v| v.as_array()) {
                    for block in blocks {
                        if let Some(vlist) = block.pointer("/video/video_list") {
                            collect_pinterest_video_list(vlist, &mut best_mp4, &mut best_hls);
                        }
                    }
                }
            }
        }
        if let Some(slots) = pin.pointer("/carousel_data/carousel_slots").and_then(|v| v.as_array()) {
            for slot in slots {
                if let Some(vlist) = slot.pointer("/videos/video_list") {
                    collect_pinterest_video_list(vlist, &mut best_mp4, &mut best_hls);
                }
            }
        }
    }

    if let Some(c) = best_mp4 {
        out.mp4_url = Some(c.url);
        if c.thumb.is_some() {
            out.poster_url = c.thumb;
        }
        out.video_width = c.width;
        out.video_height = c.height;
        out.video_duration = c.duration;
    }
    if let Some(c) = best_hls {
        out.hls_url = Some(c.url);
        if out.poster_url.is_none() && c.thumb.is_some() {
            out.poster_url = c.thumb;
        }
        if out.video_width.is_none() {
            out.video_width = c.width;
        }
        if out.video_height.is_none() {
            out.video_height = c.height;
        }
        if out.video_duration.is_none() {
            out.video_duration = c.duration;
        }
    }
    out
}

#[cfg(test)]
fn extract_pinterest_pws_data(html: &str, pin_id: Option<&str>) -> PinterestExtracted {
    let lower = html.to_ascii_lowercase();
    extract_pinterest_pws_data_with_lower(html, &lower, pin_id)
}

fn build_direct_media(final_url: String, ct: &str) -> ResolvedMedia {
    let (ext, is_video) = infer_ext_from_url_or_ct(&final_url, ct);
    let source_site = detect_source_site(&final_url);
    let file_part = final_url
        .split('?')
        .next()
        .unwrap_or(&final_url)
        .rsplit('/')
        .next()
        .unwrap_or("Captured media");
    let stem = file_part
        .rsplit_once('.')
        .map(|(s, _)| s)
        .filter(|s| !s.is_empty())
        .unwrap_or(file_part);
    let name_from_path = stem.replace(['-', '_'], " ");
    ResolvedMedia {
        kind: if is_video { "video".into() } else { "image".into() },
        media_url: final_url.clone(),
        poster_url: None,
        title: clean_title(&name_from_path, &format!("{source_site} capture")),
        notes: String::new(),
        source_url: final_url,
        source_site,
        ext,
        width: None,
        height: None,
        duration: None,
    }
}

pub fn resolve_media_url(raw_url: &str) -> Result<ResolvedMedia, String> {
    let mut trimmed = raw_url.trim().to_string();
    if !is_safe_public_http_url(&trimmed) {
        return Err("Only public http(s) URLs are supported".into());
    }

    // Normalize cosmos.co typo -> www.cosmos.so
    if trimmed.contains("://cosmos.co/") || trimmed.contains("://www.cosmos.co/") {
        trimmed = trimmed
            .replace("://www.cosmos.co/", "://www.cosmos.so/")
            .replace("://cosmos.co/", "://www.cosmos.so/");
    }

    // Normalize Mux HLS (.m3u8) links to direct MP4
    trimmed = normalize_mux_url(&trimmed);

    // 0. Cosmos element URL via GraphQL API (resolves Video + AnimatedImage MP4s cleanly)
    if let Some(cosmos_id) = extract_cosmos_element_id(&trimmed) {
        let canonical = format!("https://www.cosmos.so/e/{cosmos_id}");
        if let Some(resolved) = resolve_cosmos_element(cosmos_id, &canonical) {
            return Ok(resolved);
        }
    }

    let trimmed = trimmed.as_str();

    // 1. Check if direct image/video file via HEAD, with Range GET fallback if HEAD fails
    if let Some((final_url, ct)) =
        curl_head_content_type(trimmed).or_else(|| curl_get_probe_content_type(trimmed))
    {
        if ct.starts_with("video/") || ct.starts_with("image/") {
            return Ok(build_direct_media(final_url, &ct));
        }
    }

    // 2. Fetch webpage HTML and extract platform-specific or OpenGraph media
    let (final_url, html, page_ct) = fetch_html(trimmed)?;
    if page_ct.starts_with("video/") || page_ct.starts_with("image/") {
        return Ok(build_direct_media(final_url, &page_ct));
    }
    let html_lower = html.to_ascii_lowercase();
    let lower_url = final_url.to_ascii_lowercase();
    let source_site = detect_source_site(&final_url);

    let og_title = extract_meta_with_lower(&html, &html_lower, "og:title")
        .or_else(|| extract_meta_with_lower(&html, &html_lower, "twitter:title"))
        .unwrap_or_else(|| extract_html_title_with_lower(&html, &html_lower));
    let og_desc = extract_meta_with_lower(&html, &html_lower, "og:description")
        .or_else(|| extract_meta_with_lower(&html, &html_lower, "twitter:description"))
        .or_else(|| extract_meta_with_lower(&html, &html_lower, "description"))
        .unwrap_or_default();
    let og_image = extract_meta_with_lower(&html, &html_lower, "og:image:secure_url")
        .or_else(|| extract_meta_with_lower(&html, &html_lower, "og:image:url"))
        .or_else(|| extract_meta_with_lower(&html, &html_lower, "og:image"))
        .or_else(|| extract_meta_with_lower(&html, &html_lower, "twitter:image"))
        .or_else(|| extract_meta_with_lower(&html, &html_lower, "twitter:image:src"))
        .or_else(|| extract_link_href_with_lower(&html, &html_lower, "image_src"))
        .and_then(|raw| resolve_relative_url(&raw, &final_url));
    let og_video = extract_meta_with_lower(&html, &html_lower, "og:video:secure_url")
        .or_else(|| extract_meta_with_lower(&html, &html_lower, "og:video:url"))
        .or_else(|| extract_meta_with_lower(&html, &html_lower, "og:video"))
        .or_else(|| extract_meta_with_lower(&html, &html_lower, "twitter:player:stream"))
        .and_then(|raw| resolve_relative_url(&raw, &final_url));
    let og_img_w = extract_meta_with_lower(&html, &html_lower, "og:image:width")
        .and_then(|s| parse_positive_u32(&s));
    let og_img_h = extract_meta_with_lower(&html, &html_lower, "og:image:height")
        .and_then(|s| parse_positive_u32(&s));
    let og_vid_w = extract_meta_with_lower(&html, &html_lower, "og:video:width")
        .and_then(|s| parse_positive_u32(&s))
        .or(og_img_w);
    let og_vid_h = extract_meta_with_lower(&html, &html_lower, "og:video:height")
        .and_then(|s| parse_positive_u32(&s))
        .or(og_img_h);

    // Platform 0: Details.so (details.so/inspo/<slug>)
    if lower_url.contains("details.so") {
        let json_ld = extract_json_ld_media_with_lower(&html, &html_lower, &final_url);
        let hero_poster = extract_tag_matching_with_lower(&html, &html_lower, "img", "data-inspo-video-poster")
            .and_then(|tag| extract_attr(&tag, "src").map(|s| s.to_string()))
            .and_then(|src| resolve_relative_url(&src, &final_url))
            .or_else(|| json_ld.poster_url.clone())
            .or_else(|| og_image.clone().filter(|u| !is_likely_junk_image_url(u)));

        let details_video = json_ld.video_url.clone().or_else(|| {
            extract_scoped_video_block(&html, &html_lower, "data-inspo-hero-media")
                .and_then(|block| extract_inline_video(block, &final_url))
                .map(|(v, _)| v)
        });
        if let Some(video_url) = details_video {
            let resolved_vid = normalize_mux_url(&video_url);
            let (ext, _) = infer_ext_from_url_or_ct(&resolved_vid, "video/mp4");
            let title_src = if !og_title.is_empty() {
                og_title.as_str()
            } else {
                json_ld.title.as_deref().unwrap_or("")
            };
            let desc_src = if !og_desc.is_empty() {
                og_desc
            } else {
                json_ld.description.unwrap_or_default()
            };
            return Ok(ResolvedMedia {
                kind: "video".into(),
                media_url: resolved_vid,
                poster_url: hero_poster,
                title: clean_title(title_src, "Details.so motion"),
                notes: desc_src,
                source_url: final_url,
                source_site: "Details.so".into(),
                ext,
                width: json_ld.width.or(og_vid_w),
                height: json_ld.height.or(og_vid_h),
                duration: json_ld.duration,
            });
        }

        if let Some(hero_img_tag) = extract_tag_matching_with_lower(&html, &html_lower, "img", "data-inspo-hero-media") {
            if let Some(img_url) = extract_attr(&hero_img_tag, "src")
                .and_then(|s| resolve_relative_url(s, &final_url))
                .filter(|u| !is_likely_junk_image_url(u))
            {
                let (ext, _) = infer_ext_from_url_or_ct(&img_url, "image/jpeg");
                let title_src = if !og_title.is_empty() {
                    og_title.as_str()
                } else {
                    json_ld.title.as_deref().unwrap_or("")
                };
                let desc_src = if !og_desc.is_empty() {
                    og_desc
                } else {
                    json_ld.description.unwrap_or_default()
                };
                return Ok(ResolvedMedia {
                    kind: "image".into(),
                    media_url: img_url,
                    poster_url: None,
                    title: clean_title(title_src, "Details.so inspiration"),
                    notes: desc_src,
                    source_url: final_url,
                    source_site: "Details.so".into(),
                    ext,
                    width: json_ld.width.or(og_img_w),
                    height: json_ld.height.or(og_img_h),
                    duration: None,
                });
            }
        }
    }

    // Platform A: Designeer (designeer.xyz/finds/<slug>)
    if lower_url.contains("designeer.xyz") {
        if let Some(slug) = final_url.split("/finds/").nth(1).map(|s| s.split(['?', '#', '/']).next().unwrap_or("")) {
            if !slug.is_empty() {
                let slug_lower = slug.to_lowercase();
                let vids = extract_urls_containing(&html, &slug_lower, &[".mp4", ".webm", ".mov"]);
                let best_vid = vids
                    .iter()
                    .find(|v| !v.contains("-tile."))
                    .or_else(|| vids.first())
                    .cloned();
                if let Some(video_url) = best_vid {
                    let (ext, _) = infer_ext_from_url_or_ct(&video_url, "video/mp4");
                    return Ok(ResolvedMedia {
                        kind: "video".into(),
                        media_url: video_url,
                        poster_url: og_image,
                        title: clean_title(&og_title, "Designeer motion"),
                        notes: og_desc,
                        source_url: final_url,
                        source_site,
                        ext,
                        width: og_vid_w,
                        height: og_vid_h,
                        duration: None,
                    });
                }
                let imgs = extract_urls_containing(&html, &slug_lower, &[".webp", ".jpg", ".jpeg", ".png"]);
                if let Some(img_url) = imgs.into_iter().find(|u| !u.contains("avatar")).or_else(|| og_image.clone()) {
                    let (ext, _) = infer_ext_from_url_or_ct(&img_url, "image/webp");
                    return Ok(ResolvedMedia {
                        kind: "image".into(),
                        media_url: img_url,
                        poster_url: None,
                        title: clean_title(&og_title, "Designeer find"),
                        notes: og_desc,
                        source_url: final_url,
                        source_site,
                        ext,
                        width: og_img_w,
                        height: og_img_h,
                        duration: None,
                    });
                }
            }
        }
    }

    // Platform B: Recent (recent.design/i/<id>-<slug>)
    if lower_url.contains("recent.design") {
        if let Some(after_i) = final_url.split("/i/").nth(1) {
            let item_id = after_i.split(['-', '?', '#', '/']).next().unwrap_or("").to_lowercase();
            if !item_id.is_empty() {
                let item_prefix = format!("/items/{item_id}/");
                let vids = extract_urls_containing(&html, &item_prefix, &[".mp4", ".webm", ".mov"]);
                let best_vid = vids
                    .iter()
                    .find(|v| v.contains("1080") || v.contains("1440") || v.contains("1920"))
                    .or_else(|| vids.last())
                    .cloned();
                let posters = extract_urls_containing(&html, &item_prefix, &[".webp", ".png", ".jpg", ".jpeg"]);
                let best_poster = posters
                    .iter()
                    .find(|p| p.contains("1080"))
                    .or_else(|| posters.last())
                    .cloned()
                    .or(og_image.clone());
                if let Some(video_url) = best_vid {
                    let (ext, _) = infer_ext_from_url_or_ct(&video_url, "video/mp4");
                    return Ok(ResolvedMedia {
                        kind: "video".into(),
                        media_url: video_url,
                        poster_url: best_poster,
                        title: clean_title(&og_title, "Recent motion"),
                        notes: og_desc,
                        source_url: final_url,
                        source_site,
                        ext,
                        width: og_vid_w,
                        height: og_vid_h,
                        duration: None,
                    });
                }
                if let Some(img_url) = best_poster {
                    let (ext, _) = infer_ext_from_url_or_ct(&img_url, "image/webp");
                    return Ok(ResolvedMedia {
                        kind: "image".into(),
                        media_url: img_url,
                        poster_url: None,
                        title: clean_title(&og_title, "Recent design"),
                        notes: og_desc,
                        source_url: final_url,
                        source_site,
                        ext,
                        width: og_img_w,
                        height: og_img_h,
                        duration: None,
                    });
                }
            }
        }
    }

    // Platform C: Savee (savee.com / savee.it)
    if lower_url.contains("savee.com") || lower_url.contains("savee.it") {
        let vids = extract_urls_containing(&html, "savee-cdn.com", &[".mp4", ".webm", ".mov"]);
        if let Some(video_url) = og_video.clone().or_else(|| vids.into_iter().next()) {
            let (ext, _) = infer_ext_from_url_or_ct(&video_url, "video/mp4");
            return Ok(ResolvedMedia {
                kind: "video".into(),
                media_url: video_url,
                poster_url: og_image,
                title: clean_title(&og_title, "Savee motion"),
                notes: og_desc,
                source_url: final_url,
                source_site,
                ext,
                width: og_vid_w,
                height: og_vid_h,
                duration: None,
            });
        }
        let imgs = extract_urls_containing(&html, "savee-cdn.com", &[".jpg", ".jpeg", ".png", ".webp", ".gif"]);
        let best_img = imgs
            .into_iter()
            .find(|u| u.contains("dr.savee-cdn.com") || u.contains("original"))
            .or_else(|| og_image.clone());
        if let Some(img_url) = best_img {
            let (ext, _) = infer_ext_from_url_or_ct(&img_url, "image/jpeg");
            return Ok(ResolvedMedia {
                kind: "image".into(),
                media_url: img_url,
                poster_url: None,
                title: clean_title(&og_title, "Savee visual"),
                notes: og_desc,
                source_url: final_url,
                source_site,
                ext,
                width: og_img_w,
                height: og_img_h,
                duration: None,
            });
        }
    }

    // Platform D: Pinterest (pinterest.com/pin/... or pin.it/...)
    if lower_url.contains("pinterest.") {
        let pin_id = extract_pinterest_pin_id(&final_url);
        let pws = extract_pinterest_pws_data_with_lower(&html, &html_lower, pin_id.as_deref());
        let vids = extract_urls_containing(&html, "pinimg.com", &[".mp4", ".webm", ".mov"]);
        let mut best_vid = pws.mp4_url.clone().or_else(|| {
            vids.iter()
                .find(|v| v.contains("720p") || v.contains("1080p"))
                .or_else(|| vids.first())
                .cloned()
        });

        if best_vid.is_none() {
            let hls_candidate = pws
                .hls_url
                .clone()
                .or_else(|| extract_urls_containing(&html, "pinimg.com", &[".m3u8"]).into_iter().next());
            if let Some(hls_url) = hls_candidate {
                let base_no_q = hls_url.split('?').next().unwrap_or(&hls_url);
                let derived = [
                    base_no_q.replace("/hls/", "/720p/").replace(".m3u8", ".mp4"),
                    base_no_q.replace("/iht/hls/", "/mc/720p/").replace(".m3u8", ".mp4"),
                    base_no_q.replace("/mc/hls/", "/iht/720p/").replace(".m3u8", ".mp4"),
                    base_no_q.replace("/hls/", "/expmp4/").replace(".m3u8", ".mp4"),
                ];
                for candidate in derived {
                    if candidate == base_no_q || !candidate.ends_with(".mp4") {
                        continue;
                    }
                    if let Some((_, ct_head)) = curl_head_content_type(&candidate) {
                        if ct_head.starts_with("video/") || ct_head.contains("octet-stream") {
                            best_vid = Some(candidate);
                            break;
                        }
                    }
                }
            }
        }

        let title_src = pws.title.as_deref().unwrap_or(og_title.as_str());
        let desc_src = pws.description.clone().unwrap_or_else(|| og_desc.clone());

        if let Some(video_url) = best_vid {
            let (ext, _) = infer_ext_from_url_or_ct(&video_url, "video/mp4");
            return Ok(ResolvedMedia {
                kind: "video".into(),
                media_url: video_url,
                poster_url: pws.poster_url.or(pws.image_url).or(og_image),
                title: clean_title(title_src, "Pinterest video"),
                notes: desc_src,
                source_url: final_url,
                source_site,
                ext,
                width: pws.video_width.or(pws.image_width).or(og_vid_w),
                height: pws.video_height.or(pws.image_height).or(og_vid_h),
                duration: pws.video_duration,
            });
        }
        if let Some(img_url) = pws.image_url.or_else(|| og_image.clone()) {
            let hi_res = img_url
                .replace("/236x/", "/originals/")
                .replace("/474x/", "/originals/")
                .replace("/564x/", "/originals/")
                .replace("/736x/", "/originals/");
            let chosen = if hi_res != img_url
                && curl_head_content_type(&hi_res)
                    .map(|(_, ct)| ct.starts_with("image/"))
                    .unwrap_or(false)
            {
                hi_res
            } else {
                img_url
            };
            let (ext, _) = infer_ext_from_url_or_ct(&chosen, "image/jpeg");
            return Ok(ResolvedMedia {
                kind: "image".into(),
                media_url: chosen,
                poster_url: None,
                title: clean_title(title_src, "Pinterest pin"),
                notes: desc_src,
                source_url: final_url,
                source_site,
                ext,
                width: pws.image_width.or(og_img_w),
                height: pws.image_height.or(og_img_h),
                duration: None,
            });
        }
    }

    // Universal website extraction fallback (works on any public URL):
    let json_ld = extract_json_ld_media_with_lower(&html, &html_lower, &final_url);
    let fallback_title = if !og_title.is_empty() {
        og_title.as_str()
    } else {
        json_ld.title.as_deref().unwrap_or("")
    };
    let fallback_desc = if !og_desc.is_empty() {
        og_desc.as_str()
    } else {
        json_ld.description.as_deref().unwrap_or("")
    };

    // 1. JSON-LD VideoObject
    if let Some(video_url) = json_ld.video_url.clone() {
        let resolved_vid = normalize_mux_url(&video_url);
        let (ext, is_vid) = infer_ext_from_url_or_ct(&resolved_vid, "");
        if is_vid {
            return Ok(ResolvedMedia {
                kind: "video".into(),
                media_url: resolved_vid,
                poster_url: json_ld
                    .poster_url
                    .or_else(|| og_image.clone().filter(|u| !is_likely_junk_image_url(u))),
                title: clean_title(fallback_title, &format!("{source_site} video")),
                notes: fallback_desc.to_string(),
                source_url: final_url,
                source_site,
                ext,
                width: json_ld.width.or(og_vid_w),
                height: json_ld.height.or(og_vid_h),
                duration: json_ld.duration,
            });
        }
    }

    // 2. OpenGraph / Twitter direct video (skipping HTML iframe embed players)
    if let Some(video_url) = og_video.filter(|u| !is_likely_embed_html_url(u)) {
        let resolved_vid = normalize_mux_url(&video_url);
        let (mut ext, mut is_vid) = infer_ext_from_url_or_ct(&resolved_vid, "");
        if !is_vid {
            if let Some((_, ct_head)) = curl_head_content_type(&resolved_vid) {
                if ct_head.starts_with("video/") {
                    let inferred = infer_ext_from_url_or_ct(&resolved_vid, &ct_head);
                    ext = inferred.0;
                    is_vid = inferred.1;
                }
            }
        }
        if is_vid {
            return Ok(ResolvedMedia {
                kind: "video".into(),
                media_url: resolved_vid,
                poster_url: og_image
                    .clone()
                    .filter(|u| !is_likely_junk_image_url(u))
                    .or(json_ld.poster_url),
                title: clean_title(fallback_title, &format!("{source_site} video")),
                notes: fallback_desc.to_string(),
                source_url: final_url,
                source_site,
                ext,
                width: og_vid_w.or(json_ld.width),
                height: og_vid_h.or(json_ld.height),
                duration: json_ld.duration,
            });
        }
    }

    // 3. Inline HTML5 <video> / <source> tag
    if let Some((video_url, inline_poster)) = extract_inline_video_with_lower(&html, &html_lower, &final_url) {
        let resolved_vid = normalize_mux_url(&video_url);
        let (ext, _) = infer_ext_from_url_or_ct(&resolved_vid, "video/mp4");
        return Ok(ResolvedMedia {
            kind: "video".into(),
            media_url: resolved_vid,
            poster_url: inline_poster
                .or(json_ld.poster_url)
                .or_else(|| og_image.clone().filter(|u| !is_likely_junk_image_url(u))),
            title: clean_title(fallback_title, &format!("{source_site} video")),
            notes: fallback_desc.to_string(),
            source_url: final_url,
            source_site,
            ext,
            width: og_vid_w.or(json_ld.width),
            height: og_vid_h.or(json_ld.height),
            duration: json_ld.duration,
        });
    }

    // 4. OpenGraph / Twitter / link[rel=image_src] / JSON-LD image
    let best_meta_img = og_image
        .clone()
        .filter(|u| !is_likely_junk_image_url(u))
        .or(json_ld.image_url)
        .or(og_image);
    if let Some(img_url) = best_meta_img {
        let (ext, _) = infer_ext_from_url_or_ct(&img_url, "image/jpeg");
        return Ok(ResolvedMedia {
            kind: "image".into(),
            media_url: img_url,
            poster_url: None,
            title: clean_title(fallback_title, &format!("{source_site} image")),
            notes: fallback_desc.to_string(),
            source_url: final_url,
            source_site,
            ext,
            width: og_img_w.or(json_ld.width),
            height: og_img_h.or(json_ld.height),
            duration: None,
        });
    }

    // 5. Direct video URL embedded in scripts/hydration JSON
    let embedded_vids = extract_urls_containing(&html, "", &[".mp4", ".webm", ".mov"]);
    if let Some(video_url) = embedded_vids.into_iter().next() {
        let (ext, _) = infer_ext_from_url_or_ct(&video_url, "video/mp4");
        return Ok(ResolvedMedia {
            kind: "video".into(),
            media_url: video_url,
            poster_url: None,
            title: clean_title(fallback_title, &format!("{source_site} video")),
            notes: fallback_desc.to_string(),
            source_url: final_url,
            source_site,
            ext,
            width: json_ld.width,
            height: json_ld.height,
            duration: json_ld.duration,
        });
    }

    // 6. Largest / hero content <img> fallback
    if let Some(hero_img) = extract_hero_image_fallback_with_lower(&html, &html_lower, &final_url) {
        let (ext, _) = infer_ext_from_url_or_ct(&hero_img, "image/jpeg");
        return Ok(ResolvedMedia {
            kind: "image".into(),
            media_url: hero_img,
            poster_url: None,
            title: clean_title(fallback_title, &format!("{source_site} image")),
            notes: fallback_desc.to_string(),
            source_url: final_url,
            source_site,
            ext,
            width: json_ld.width,
            height: json_ld.height,
            duration: None,
        });
    }

    Err(format!("No image or video found at {source_site}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_og_meta_and_cleans_titles() {
        let html = r#"<meta property="og:title" content="Gradient Bubble Cluster &mdash; Recent"/><meta property="og:image" content="https://cdn.recent.design/test.png"/>"#;
        assert_eq!(extract_meta(html, "og:title").as_deref(), Some("Gradient Bubble Cluster - Recent"));
        assert_eq!(extract_meta(html, "og:image").as_deref(), Some("https://cdn.recent.design/test.png"));
        assert_eq!(clean_title("Gradient Bubble Cluster - Recent", "Fallback"), "Gradient Bubble Cluster");
        assert_eq!(
            clean_title("Arboresens — Footer section design inspiration | Details.so", "Fallback"),
            "Arboresens - Footer section"
        );
    }

    #[test]
    fn detects_target_platforms() {
        assert_eq!(detect_source_site("https://www.details.so/inspo/arboresens-48d44b"), "Details.so");
        assert_eq!(detect_source_site("https://inspiration-library.b-cdn.net/inspo-video/big.mp4"), "Details.so");
        assert_eq!(detect_source_site("https://www.cosmos.so/e/1673516598"), "Cosmos");
        assert_eq!(detect_source_site("https://cosmos.co/e/1673516598"), "Cosmos");
        assert_eq!(extract_cosmos_element_id("https://www.cosmos.so/e/1673516598?ref=1"), Some(1673516598));
        assert_eq!(extract_cosmos_element_id("https://cosmos.co/e/1673516598"), Some(1673516598));
        assert_eq!(detect_source_site("https://designeer.xyz/finds/abc"), "Designeer");
        assert_eq!(detect_source_site("https://recent.design/i/xyz"), "Recent");
        assert_eq!(detect_source_site("https://savee.com/i/123"), "Savee");
        assert_eq!(detect_source_site("https://www.pinterest.com/pin/456/"), "Pinterest");
    }

    #[test]
    fn resolves_relative_urls_and_universal_media() {
        assert_eq!(
            resolve_relative_url("/images/hero.webp", "https://example.com/work/project").as_deref(),
            Some("https://example.com/images/hero.webp")
        );
        assert_eq!(
            resolve_relative_url("//cdn.example.com/clip.mp4", "https://example.com/").as_deref(),
            Some("https://cdn.example.com/clip.mp4")
        );
        assert_eq!(
            resolve_relative_url("assets/shot.jpg", "https://example.com/blog/post").as_deref(),
            Some("https://example.com/blog/assets/shot.jpg")
        );
        assert_eq!(resolve_relative_url("data:image/png;base64,abc", "https://example.com/"), None);

        let details_vid_html = r#"
            <script type="application/ld+json">
              {"@context":"https://schema.org","@type":"VideoObject","name":"Arboresens","contentUrl":"https://inspiration-library.b-cdn.net/inspo-video/big-arboresens.mp4","thumbnailUrl":"https://inspo-sec-9072.b-cdn.net/frame0.webp"}
            </script>
            <video data-inspo-hero-media>
              <source src="https://inspiration-library.b-cdn.net/inspo-video/small-arboresens.mp4" media="(max-width: 768px)">
              <source src="https://inspiration-library.b-cdn.net/inspo-video/big-arboresens.mp4">
            </video>
        "#;
        let ld = extract_json_ld_media(details_vid_html, "https://www.details.so/inspo/arboresens-48d44b");
        assert_eq!(
            ld.video_url.as_deref(),
            Some("https://inspiration-library.b-cdn.net/inspo-video/big-arboresens.mp4")
        );
        let inline = extract_inline_video(details_vid_html, "https://www.details.so/inspo/arboresens-48d44b");
        assert_eq!(
            inline.as_ref().map(|(v, _)| v.as_str()),
            Some("https://inspiration-library.b-cdn.net/inspo-video/big-arboresens.mp4")
        );

        let generic_img_html = r#"
            <html><head><title>Minimal Portfolio</title></head><body>
              <img src="/favicon.ico" width="16" height="16">
              <img src="/logo.svg">
              <img srcset="/shots/cover-400.jpg 400w, /shots/cover-1600.jpg 1600w" width="1600" height="1200">
            </body></html>
        "#;
        assert_eq!(extract_html_title(generic_img_html), "Minimal Portfolio");
        assert_eq!(
            extract_hero_image_fallback(generic_img_html, "https://studio.example/work").as_deref(),
            Some("https://studio.example/shots/cover-1600.jpg")
        );

        let pws_story_html = r#"
            <script id="__PWS_INITIAL_PROPS__" type="application/json">
              {"initialReduxState":{"pins":{"987654321":{"title":"Kinetic Loop","story_pin_data":{"pages":[{"blocks":[{"video":{"video_list":{"V_HLSV4":{"url":"https://v1.pinimg.com/videos/iht/hls/aa/bb/cc/abc.m3u8","width":720,"height":1280},"V_720P":{"url":"https://v1.pinimg.com/videos/mc/720p/aa/bb/cc/abc.mp4","width":720,"height":1280,"thumbnail":"https://i.pinimg.com/originals/aa/bb/cc/thumb.jpg"}}}}]}]}}}}}
            </script>
        "#;
        assert_eq!(
            extract_pinterest_pin_id("https://id.pinterest.com/pin/kinetic-loop--987654321/").as_deref(),
            Some("987654321")
        );
        let pws = extract_pinterest_pws_data(pws_story_html, Some("987654321"));
        assert_eq!(
            pws.mp4_url.as_deref(),
            Some("https://v1.pinimg.com/videos/mc/720p/aa/bb/cc/abc.mp4")
        );
        assert_eq!(
            pws.poster_url.as_deref(),
            Some("https://i.pinimg.com/originals/aa/bb/cc/thumb.jpg")
        );
    }

    #[test]
    fn handles_attr_tag_boundaries_srcset_commas_and_unclosed_video() {
        assert_eq!(extract_attr(r#"<img data-src="lazy.jpg">"#, "src"), None);
        assert_eq!(extract_attr(r#"<img data-src="lazy.jpg" src="real.jpg">"#, "src"), Some("real.jpg"));
        assert_eq!(detect_source_site("HTTPS://WWW.EXAMPLE.COM:8080/path?a=1#frag"), "EXAMPLE.COM");
        assert_eq!(
            pick_best_from_srcset(
                "https://cdn.example.com/w=400,q=85/hero.jpg 400w, https://cdn.example.com/w=1200,q=85/hero.jpg 1200w"
            )
            .as_deref(),
            Some("https://cdn.example.com/w=1200,q=85/hero.jpg")
        );
        let unclosed_eof = r#"<video><img src="https://example.com/a.jpg">"#;
        assert!(extract_inline_video(unclosed_eof, "https://example.com/").is_none());
        let unclosed_before_hero = r#"<video src="https://example.com/first.mp4"><video src="https://example.com/second.mp4" data-inspo-hero-media></video>"#;
        assert_eq!(
            extract_inline_video(unclosed_before_hero, "https://example.com/")
                .as_ref()
                .map(|(u, _)| u.as_str()),
            Some("https://example.com/second.mp4")
        );
        let non_ascii_html = r#"<p>İstanbul</p><title>Works</title><linked href="bad"><link rel="image_src" href="/ok.png">"#;
        assert_eq!(extract_html_title(non_ascii_html), "Works");
        let lower = non_ascii_html.to_ascii_lowercase();
        assert_eq!(extract_link_href_with_lower(non_ascii_html, &lower, "image_src").as_deref(), Some("/ok.png"));
    }

    #[test]
    fn blocks_unsafe_ssrf_urls_and_allows_public_http() {
        for bad in [
            "file:///etc/passwd",
            "ftp://example.com/a.jpg",
            "http://localhost/secret",
            "http://sub.localhost:3000/a",
            "http://127.0.0.1/a",
            "http://10.0.0.1/a",
            "http://172.16.0.1/a",
            "http://172.31.255.254/a",
            "http://192.168.1.10/a",
            "http://169.254.169.254/latest/meta-data/",
            "http://100.64.0.1/a",
            "http://[::1]/a",
            "http://[fc00::1]/a",
            "http://[fd12:3456::1]/a",
            "http://[fe80::1]/a",
            "http://[::ffff:127.0.0.1]/a",
            "http://[::ffff:10.0.0.5]/a",
            "http://printer.local/status",
            "http://0.0.0.0/a",
            "http://127.1/a",
            "http://2130706433/a",
            "http://0x7f000001/a",
            "http://0177.0.0.1/a",
            "http://224.0.0.1/a",
            "http://255.255.255.255/a",
            "http://[ff02::1]/a",
            "http://[64:ff9b::127.0.0.1]/a",
            "http://[2002:7f00:0001::1]/a",
            "http://user:pass@example.com/a",
            "http://service.internal/a",
        ] {
            assert!(!is_safe_public_http_url(bad), "expected blocked: {bad}");
        }
        for good in [
            "https://example.com/image.jpg",
            "http://172.32.0.1/image.png",
            "http://100.128.0.1/image.png",
            "https://cdn.cosmos.so/abc.mp4",
        ] {
            assert!(is_safe_public_http_url(good), "expected allowed: {good}");
        }
    }

    #[test]
    fn cleans_titles_case_insensitively_at_end_and_extracts_metadata() {
        assert_eq!(clean_title("Light Study | pinterest", "Fallback"), "Light Study");
        assert_eq!(clean_title("Form Study · cosmos", "Fallback"), "Form Study");
        assert_eq!(clean_title("Pinterest in the wild", "Fallback"), "Pinterest in the wild");
        assert_eq!(parse_iso_duration("PT1M05S").as_deref(), Some("1:05"));
        assert_eq!(parse_iso_duration("PT12S").as_deref(), Some("0:12"));
        assert_eq!(format_duration_secs(75.0).as_deref(), Some("1:15"));
        let pws_vid = r#"
            <script id="__PWS_INITIAL_PROPS__" type="application/json">
              {"initialReduxState":{"pins":{"123456":{"title":"Orbit","videos":{"video_list":{"V_720P":{"url":"https://v1.pinimg.com/videos/mc/720p/a/b/c.mp4","width":720,"height":1280,"duration":14500}}}}}}}
            </script>
        "#;
        let extracted = extract_pinterest_pws_data(pws_vid, Some("123456"));
        assert_eq!(extracted.video_width, Some(720));
        assert_eq!(extracted.video_height, Some(1280));
        assert_eq!(extracted.video_duration.as_deref(), Some("0:15"));
    }
}
