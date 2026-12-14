use std::process::Command;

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
}

const USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

fn curl_head_content_type(url: &str) -> Option<(String, String)> {
    let out = Command::new("/usr/bin/curl")
        .args([
            "-sSLI",
            "--max-time",
            "10",
            "-A",
            USER_AGENT,
            "-w",
            "\n__FINAL_URL__:%{url_effective}\n__CT__:%{content_type}",
            url,
        ])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let mut final_url = url.to_string();
    let mut content_type = String::new();
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("__FINAL_URL__:") {
            final_url = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("__CT__:") {
            content_type = rest.trim().to_lowercase();
        }
    }
    Some((final_url, content_type))
}

pub fn curl_download_bytes(url: &str, referer: Option<&str>, max_bytes: usize) -> Result<Vec<u8>, String> {
    let mut cmd = Command::new("/usr/bin/curl");
    cmd.args([
        "-sSLf",
        "--max-time",
        "25",
        "--max-filesize",
        &max_bytes.to_string(),
        "-A",
        USER_AGENT,
    ]);
    if let Some(ref_url) = referer {
        cmd.args(["-e", ref_url]);
    }
    cmd.arg(url);

    let out = cmd
        .output()
        .map_err(|e| format!("Failed invoking curl: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!("Download failed: {}", stderr.trim()));
    }
    if out.stdout.is_empty() {
        return Err("Downloaded file was empty".into());
    }
    Ok(out.stdout)
}

fn fetch_html(url: &str) -> Result<(String, String), String> {
    let marker = "\n__KESTREL_FINAL_URL__:";
    let out = Command::new("/usr/bin/curl")
        .args([
            "-sSL",
            "--max-time",
            "15",
            "-A",
            USER_AGENT,
            "-H",
            "Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "-w",
            &format!("{marker}%{{url_effective}}"),
            url,
        ])
        .output()
        .map_err(|e| format!("Failed fetching page: {e}"))?;
    if !out.status.success() {
        return Err("Could not reach URL".into());
    }
    let full = String::from_utf8_lossy(&out.stdout);
    if let Some(idx) = full.rfind(marker) {
        let html = full[..idx].to_string();
        let final_url = full[idx + marker.len()..].trim().to_string();
        Ok((final_url, html))
    } else {
        Ok((url.to_string(), full.to_string()))
    }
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
}

fn extract_meta(html: &str, key: &str) -> Option<String> {
    let lower = html.to_lowercase();
    let mut search_from = 0;
    while let Some(pos) = lower[search_from..].find("<meta") {
        let start = search_from + pos;
        let end = match lower[start..].find('>') {
            Some(rel) => start + rel + 1,
            None => break,
        };
        search_from = end;
        let tag = &html[start..end];
        let tag_lower = &lower[start..end];
        let prop_match = tag_lower.contains(&format!("property=\"{key}\""))
            || tag_lower.contains(&format!("property='{key}'"))
            || tag_lower.contains(&format!("name=\"{key}\""))
            || tag_lower.contains(&format!("name='{key}'"));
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

fn extract_attr<'a>(tag: &'a str, attr: &str) -> Option<&'a str> {
    let lower = tag.to_lowercase();
    for quote in ['"', '\''] {
        let pat = format!("{attr}={quote}");
        if let Some(idx) = lower.find(&pat) {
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
            .find(|c: char| matches!(c, '"' | '\'' | '<' | '>' | ' ' | '\n' | '\r' | '\t' | ')' | ']'))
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
    if path.ends_with(".mp4") || content_type.contains("video/mp4") {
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
    if path.ends_with(".gif") || content_type.contains("image/gif") {
        return ("GIF".into(), false);
    }
    if path.ends_with(".svg") || content_type.contains("image/svg") {
        return ("SVG".into(), false);
    }
    ("JPG".into(), false)
}

pub fn detect_source_site(url: &str) -> String {
    let lower = url.to_lowercase();
    if lower.contains("designeer.xyz") {
        "Designeer".into()
    } else if lower.contains("recent.design") {
        "Recent".into()
    } else if lower.contains("savee.com") || lower.contains("savee.it") || lower.contains("savee-cdn.com") {
        "Savee".into()
    } else if lower.contains("pinterest.") || lower.contains("pin.it") || lower.contains("pinimg.com") {
        "Pinterest".into()
    } else {
        url.trim_start_matches("https://")
            .trim_start_matches("http://")
            .trim_start_matches("www.")
            .split('/')
            .next()
            .unwrap_or("Web")
            .to_string()
    }
}

fn clean_title(raw: &str, fallback: &str) -> String {
    let trimmed = raw
        .replace(" | Designeer", "")
        .replace(" — Recent", "")
        .replace(" - Recent", "")
        .replace(" | Savee", "")
        .replace(" - Savee", "")
        .replace(" | Pinterest", "")
        .replace(" on Pinterest", "");
    let t = trimmed.trim();
    if t.is_empty() {
        fallback.to_string()
    } else {
        t.chars().take(90).collect()
    }
}

pub fn resolve_media_url(raw_url: &str) -> Result<ResolvedMedia, String> {
    let trimmed = raw_url.trim();
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err("URL must start with http:// or https://".into());
    }

    // 1. Check if direct image/video file via HEAD
    if let Some((final_url, ct)) = curl_head_content_type(trimmed) {
        if ct.starts_with("video/") || ct.starts_with("image/") {
            let (ext, is_video) = infer_ext_from_url_or_ct(&final_url, &ct);
            let source_site = detect_source_site(&final_url);
            let name_from_path = final_url
                .split('?')
                .next()
                .unwrap_or(&final_url)
                .rsplit('/')
                .next()
                .unwrap_or("Captured media")
                .split('.')
                .next()
                .unwrap_or("Captured media")
                .replace(['-', '_'], " ");
            return Ok(ResolvedMedia {
                kind: if is_video { "video".into() } else { "image".into() },
                media_url: final_url.clone(),
                poster_url: None,
                title: clean_title(&name_from_path, &format!("{source_site} capture")),
                notes: String::new(),
                source_url: final_url,
                source_site,
                ext,
            });
        }
    }

    // 2. Fetch webpage HTML and extract platform-specific or OpenGraph media
    let (final_url, html) = fetch_html(trimmed)?;
    let lower_url = final_url.to_lowercase();
    let source_site = detect_source_site(&final_url);

    let og_title = extract_meta(&html, "og:title")
        .or_else(|| extract_meta(&html, "twitter:title"))
        .unwrap_or_default();
    let og_desc = extract_meta(&html, "og:description")
        .or_else(|| extract_meta(&html, "twitter:description"))
        .unwrap_or_default();
    let og_image = extract_meta(&html, "og:image")
        .or_else(|| extract_meta(&html, "twitter:image"));
    let og_video = extract_meta(&html, "og:video:secure_url")
        .or_else(|| extract_meta(&html, "og:video:url"))
        .or_else(|| extract_meta(&html, "og:video"))
        .or_else(|| extract_meta(&html, "twitter:player:stream"));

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
            });
        }
    }

    // Platform D: Pinterest (pinterest.com/pin/... or pin.it/...)
    if lower_url.contains("pinterest.") {
        let vids = extract_urls_containing(&html, "pinimg.com", &[".mp4"]);
        let best_vid = vids
            .iter()
            .find(|v| v.contains("720p") || v.contains("1080p"))
            .or_else(|| vids.first())
            .cloned();
        if let Some(video_url) = best_vid {
            return Ok(ResolvedMedia {
                kind: "video".into(),
                media_url: video_url,
                poster_url: og_image,
                title: clean_title(&og_title, "Pinterest video"),
                notes: og_desc,
                source_url: final_url,
                source_site,
                ext: "MP4".into(),
            });
        }
        if let Some(img_url) = og_image.clone() {
            let hi_res = img_url
                .replace("/236x/", "/originals/")
                .replace("/474x/", "/originals/")
                .replace("/564x/", "/originals/")
                .replace("/736x/", "/originals/");
            let chosen = if hi_res != img_url && curl_head_content_type(&hi_res).is_some() {
                hi_res
            } else {
                img_url
            };
            let (ext, _) = infer_ext_from_url_or_ct(&chosen, "image/jpeg");
            return Ok(ResolvedMedia {
                kind: "image".into(),
                media_url: chosen,
                poster_url: None,
                title: clean_title(&og_title, "Pinterest pin"),
                notes: og_desc,
                source_url: final_url,
                source_site,
                ext,
            });
        }
    }

    // Generic fallback: og:video -> embedded mp4 -> og:image
    if let Some(video_url) = og_video {
        let (ext, is_vid) = infer_ext_from_url_or_ct(&video_url, "video/mp4");
        if is_vid {
            return Ok(ResolvedMedia {
                kind: "video".into(),
                media_url: video_url,
                poster_url: og_image,
                title: clean_title(&og_title, &format!("{source_site} video")),
                notes: og_desc,
                source_url: final_url,
                source_site,
                ext,
            });
        }
    }

    if let Some(img_url) = og_image {
        let (ext, _) = infer_ext_from_url_or_ct(&img_url, "image/jpeg");
        return Ok(ResolvedMedia {
            kind: "image".into(),
            media_url: img_url,
            poster_url: None,
            title: clean_title(&og_title, &format!("{source_site} image")),
            notes: og_desc,
            source_url: final_url,
            source_site,
            ext,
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
    }

    #[test]
    fn detects_target_platforms() {
        assert_eq!(detect_source_site("https://designeer.xyz/finds/abc"), "Designeer");
        assert_eq!(detect_source_site("https://recent.design/i/xyz"), "Recent");
        assert_eq!(detect_source_site("https://savee.com/i/123"), "Savee");
        assert_eq!(detect_source_site("https://www.pinterest.com/pin/456/"), "Pinterest");
    }
}
