use image::GenericImageView;
use std::collections::HashMap;
use std::path::Path;

pub struct ImageAnalysis {
    pub dimensions: String,
    pub colors: Vec<String>,
    pub tone: String,
    pub card_height: i32,
}

pub fn analyze_image_file(path: &Path, ext_upper: &str) -> ImageAnalysis {
    if matches!(ext_upper, "JPG" | "JPEG" | "PNG" | "WEBP" | "GIF") {
        if let Ok(img) = image::open(path) {
            let (w, h) = img.dimensions();
            let dimensions = format!("{w}×{h}");
            let aspect = if w > 0 { h as f32 / w as f32 } else { 1.0 };
            let card_height = ((200.0 * aspect).round() as i32).clamp(146, 316);
            let (colors, tone) = extract_palette(&img);
            return ImageAnalysis {
                dimensions,
                colors,
                tone,
                card_height,
            };
        }
    }

    let fallback_colors = match ext_upper {
        "SVG" => vec![
            "#E4E4E7".into(),
            "#A1A1AA".into(),
            "#71717A".into(),
            "#3F3F46".into(),
            "#27272A".into(),
            "#18181C".into(),
        ],
        "FIG" | "SKETCH" | "PAPER" => vec![
            "#FFFFFF".into(),
            "#D4D4D8".into(),
            "#71717A".into(),
            "#3F3F46".into(),
            "#18181C".into(),
            "#0E0E10".into(),
        ],
        _ => vec![
            "#74B6D8".into(),
            "#52525B".into(),
            "#A1A1AA".into(),
            "#27272A".into(),
            "#D4D4D8".into(),
            "#18181C".into(),
        ],
    };

    ImageAnalysis {
        dimensions: match ext_upper {
            "MP4" | "MOV" | "WEBM" => "3840×2160".into(),
            "SVG" => "Vector".into(),
            "FIG" => "Figma File".into(),
            _ => "2400×1800".into(),
        },
        colors: fallback_colors,
        tone: "concrete".into(),
        card_height: 184,
    }
}

type ColorBucket = (u64, u64, u64, u64);

fn extract_palette(img: &image::DynamicImage) -> (Vec<String>, String) {
    let thumb = img.thumbnail(48, 48).to_rgb8();
    let mut buckets: HashMap<(u8, u8, u8), ColorBucket> = HashMap::new();

    for px in thumb.pixels() {
        let (r, g, b) = (px[0], px[1], px[2]);
        let key = (r / 24, g / 24, b / 24);
        let entry = buckets.entry(key).or_insert((0, 0, 0, 0));
        entry.0 += 1;
        entry.1 += r as u64;
        entry.2 += g as u64;
        entry.3 += b as u64;
    }

    let mut ranked: Vec<(u64, u8, u8, u8)> = buckets
        .into_values()
        .map(|(cnt, rs, gs, bs)| {
            (
                cnt,
                (rs / cnt) as u8,
                (gs / cnt) as u8,
                (bs / cnt) as u8,
            )
        })
        .collect();
    ranked.sort_by_key(|a| std::cmp::Reverse(a.0));

    let mut chosen: Vec<(u8, u8, u8)> = Vec::with_capacity(6);
    for &(_, r, g, b) in &ranked {
        if chosen.len() >= 6 {
            break;
        }
        let far_enough = chosen.iter().all(|&(cr, cg, cb)| {
            let dr = r as i32 - cr as i32;
            let dg = g as i32 - cg as i32;
            let db = b as i32 - cb as i32;
            (dr * dr + dg * dg + db * db) > 900
        });
        if far_enough {
            chosen.push((r, g, b));
        }
    }

    // Pad to 6 swatches if image is nearly uniform
    for &(_, r, g, b) in &ranked {
        if chosen.len() >= 6 {
            break;
        }
        if !chosen.contains(&(r, g, b)) {
            chosen.push((r, g, b));
        }
    }
    while chosen.len() < 6 {
        chosen.push((113, 113, 122));
    }

    let tone = classify_tone(chosen[0]);
    let hexes = chosen
        .into_iter()
        .map(|(r, g, b)| format!("#{r:02X}{g:02X}{b:02X}"))
        .collect();
    (hexes, tone)
}

fn classify_tone((r, g, b): (u8, u8, u8)) -> String {
    let rf = r as i32;
    let gf = g as i32;
    let bf = b as i32;
    if bf > rf + 20 && bf >= gf {
        "blue".into()
    } else if rf > bf + 18 && rf >= gf {
        "warm".into()
    } else {
        "concrete".into()
    }
}

pub fn format_bytes(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = KB * 1024.0;
    const GB: f64 = MB * 1024.0;
    let b = bytes as f64;
    if b >= GB {
        format!("{:.2} GB", b / GB)
    } else if b >= MB {
        format!("{:.2} MB", b / MB)
    } else if b >= KB {
        format!("{:.0} KB", b / KB)
    } else {
        format!("{bytes} B")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_file_sizes() {
        assert_eq!(format_bytes(512), "512 B");
        assert_eq!(format_bytes(18_432), "18 KB");
        assert_eq!(format_bytes(2_264_924), "2.16 MB");
    }

    #[test]
    fn classifies_tones() {
        assert_eq!(classify_tone((26, 75, 124)), "blue");
        assert_eq!(classify_tone((215, 203, 185)), "warm");
        assert_eq!(classify_tone((147, 155, 160)), "concrete");
    }
}
