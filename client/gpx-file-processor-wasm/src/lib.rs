//! GPX File Processor WASM Module
//!
//! This WebAssembly module provides functionality for processing GPX (GPS Exchange Format) files:
//! - Reducing file size by simplifying track points
//! - Compressing GPX data using gzip
//! - Analyzing GPX files for metadata and statistics
//! - Decompressing previously compressed GPX files
//!
//! The module is designed to be used in web applications via WebAssembly.

// Standard library imports
use std::{collections::HashMap, io::Read};

// External crate imports
use flate2::bufread::GzDecoder;                // Decompression functionality
use gpx::Gpx;                                  // GPX parsing and representation
use js_sys;                                    // JavaScript interop utilities
use serde::{Deserialize, Serialize};           // Serialization framework
use wasm_bindgen::prelude::*;                  // WebAssembly bindings
// use web_sys::console;                          // Logging to browser console

// Local module imports
mod gpx_processing; // Module for GPX processing
// mod geo_tiff; // Module for GeoTIFF processing
mod logging;

/// Comprehensive analysis of a GPX file including size metrics and geographical information.
///
/// This structure contains detailed information about the original GPX file,
/// as well as metrics about the compression and reduction process.
#[derive(Debug, Serialize, Deserialize)]
pub struct GpxAnalysis {
    original_size_bytes: usize,         // Size of the original GPX file in bytes
    reduced_size_bytes: usize,          // Size after point reduction in bytes
    compressed_size_bytes: usize,       // Size after compression in bytes
    compression_ratio: f64,             // Ratio of compression (0.0-1.0, higher is better)
    point_count: usize,                 // Number of track points in original file
    reduced_point_count: usize,         // Number of track points after reduction
    point_reduction_ratio: f64,         // Ratio of point reduction (0.0-1.0)
    tracks_count: usize,                // Number of tracks in the file
    segments_count: usize,              // Total number of track segments
    elevation_range: Option<(f64, f64)>, // Min and max elevation if available
    bounding_box: Option<BoundingBox>,  // Geographical bounds of the GPX data
    timing_ms: HashMap<String, f64>,    // Performance metrics for processing steps
    decompressed_size_bytes: usize,     // Size of decompressed GPX data
    decompressed_valid: bool,           // Whether decompressed data is valid GPX
    decompressed_error: Option<String>, // Error message if decompression failed
}

/// Geographical bounding box for the GPX data.
///
/// Represents the minimum and maximum latitude and longitude
/// values found in the GPX file, defining its geographical extent.
#[derive(Debug, Serialize, Deserialize)]
pub struct BoundingBox {
    min_lat: f64,  // Minimum latitude in decimal degrees
    max_lat: f64,  // Maximum latitude in decimal degrees
    min_lon: f64,  // Minimum longitude in decimal degrees
    max_lon: f64,  // Maximum longitude in decimal degrees
}

/// Validates that a string contains well-formed GPX data
///
/// This function performs several checks:
/// 1. Ensures the input isn't too large
/// 2. Validates that it contains valid XML
/// 3. Confirms it has the expected GPX structure
///
/// @param gpx_string - The GPX content to validate
/// @returns Whether the input is valid GPX data
pub fn validate_gpx(gpx_string: &str) -> bool {
    precheck_gpx(gpx_string).is_ok() && parse_gpx_from_string(gpx_string).is_ok()
}

/// Cheap checks that run before the full parse: size, XML header, GPX tag.
fn precheck_gpx(gpx_string: &str) -> Result<(), String> {
    if gpx_string.len() > 50_000_000 {
        return Err("GPX file too large (max 50MB)".to_string());
    }
    let trimmed = gpx_string.trim_start_matches('\u{feff}').trim();
    if !trimmed.starts_with("<?xml") || !trimmed.contains("<gpx") {
        return Err("Incorrect file format".to_string());
    }
    Ok(())
}

/// Analyzes a GPX file string and returns detailed metrics and statistics.
///
/// This function performs a comprehensive analysis of the GPX file including:
/// - Size metrics (original, reduced, and compressed sizes)
/// - Track point statistics (count, reduction)
/// - Geographical information (elevation range, bounding box)
/// - Performance metrics for each processing step
///
/// # Arguments
/// * `gpx_string` - The raw GPX file content as a string
///
/// # Returns
/// * `Result<JsValue, JsValue>` - A JavaScript object containing analysis data or an error

// Helper: Analyze size and format
// #[wasm_bindgen]
// pub fn analyze_gpx_size(data: &[u8]) -> (usize, String) {
//     let as_str = std::str::from_utf8(data).ok();
//     if let Some(s) = as_str {
//         if s.trim_start().starts_with("<?xml") && s.contains("<gpx") {
//             (data.len(), "Raw GPX XML".to_string())
//         } else if s.contains("\"trk\"") && s.contains("\"trkseg\"") && s.contains("\"trkpt\"") {
//             (data.len(), "Reduced GPX JSON".to_string())
//         } else {
//             (data.len(), "Unknown text format".to_string())
//         }
//     } else {
//         (data.len(), "Compressed GPX binary".to_string())
//     }
// }

// Helper: Validate GPX XML
fn is_valid_gpx_xml(gpx_string: &str) -> bool {
    validate_gpx(gpx_string)
}

// Helper: Decompress GPX binary
fn decompress_gpx_binary(compressed_data: &[u8]) -> Result<String, JsValue> {
    let mut decoder = GzDecoder::new(compressed_data);
    
    let mut decompressed_data = String::new();
    
    decoder.read_to_string(&mut decompressed_data)
        .map_err(|e| JsValue::from_str(&format!("Decompression error: {}", e)))?;
    
    // console::log_1(&JsValue::from_str("parsing gpx from string in decompress_gpx_binary"));

    
    let parsed_gpx = parse_gpx_from_string(&decompressed_data)?;
    
    let decompressed_gpx_xml = write_gpx(&parsed_gpx)?;
    
    Ok(decompressed_gpx_xml)
}

/// Analyzes a GPX file string and returns detailed metrics and statistics, including decompression and integrity check.
#[wasm_bindgen]
pub fn analyze_gpx(gpx_string: &str) -> Result<JsValue, JsValue> {
    let mut timings = HashMap::new();
    let start_time = js_sys::Date::now();
        // console::log_1(&JsValue::from_str("parsing gpx from string in analyze_gpx"));

    // Parse the original GPX file
    let original_gpx = match parse_gpx_from_string(gpx_string) {
        Ok(gpx) => gpx,
        Err(e) => return Err(JsValue::from_str(&format!("Error parsing GPX: {}", e))),
    };
    timings.insert("parsing".to_string(), js_sys::Date::now() - start_time);

    // Extract basic metrics from the original GPX file
    let original_size = gpx_string.len();
    let original_point_count = count_points(&original_gpx);
    let tracks_count = original_gpx.tracks.len();
    let segments_count = original_gpx.tracks.iter().map(|track| track.segments.len()).sum();
    let elevation_range = calculate_elevation_range(&original_gpx);
    let bounding_box = calculate_bounding_box(&original_gpx);

    // Reduce the GPX file to rounded track/route geometry (GPX 1.1 XML)
    let reduce_start = js_sys::Date::now();
    let reduced_gpx_string = gpx_processing::reduce::reduce_parsed_gpx(&original_gpx, 0.0, 0.0)
        .map_err(|e| JsValue::from_str(&e))?;
    timings.insert("reduction".to_string(), js_sys::Date::now() - reduce_start);

    // Parse the reduced GPX to extract metrics
    let reduced_gpx = parse_gpx_from_string(&reduced_gpx_string)
        .map_err(|e| JsValue::from_str(&format!("Error parsing reduced GPX: {}", e)))?;
    let reduced_point_count = count_points(&reduced_gpx)
        + reduced_gpx.routes.iter().map(|r| r.points.len()).sum::<usize>();

    // Compress the reduced GPX
    let compress_start = js_sys::Date::now();
    let compressed_gpx = match gpx_processing::compress::compress_gpx(&reduced_gpx_string) {
        Ok(compressed) => compressed,
        Err(e) => return Err(e),
    };
    timings.insert("compression".to_string(), js_sys::Date::now() - compress_start);

    let reduced_size = reduced_gpx_string.len();
    let compressed_size = compressed_gpx.len();
    let compression_ratio = if original_size > 0 {
        1.0 - (compressed_size as f64 / original_size as f64)
    } else {
        0.0
    };
    let point_reduction_ratio = if original_point_count > 0 {
        1.0 - (reduced_point_count as f64 / original_point_count as f64)
    } else {
        0.0
    };

    // Decompress and check integrity
    let (decompressed_size, decompressed_valid, decompressed_error) = match decompress_gpx_binary(&compressed_gpx) {
        Ok(decompressed_gpx) => {
            let size = decompressed_gpx.len();
            let valid = is_valid_gpx_xml(&decompressed_gpx);
            (size, valid, None)
        },
        Err(e) => (0, false, Some(e.as_string().unwrap_or_else(|| "Unknown error".to_string()))),
    };

    // Create the analysis object with all collected metrics
    let analysis = GpxAnalysis {
        original_size_bytes: original_size,
        reduced_size_bytes: reduced_size,
        compressed_size_bytes: compressed_size,
        compression_ratio,
        point_count: original_point_count,
        reduced_point_count,
        point_reduction_ratio,
        tracks_count,
        segments_count,
        elevation_range,
        bounding_box,
        timing_ms: timings,
        decompressed_size_bytes: decompressed_size,
        decompressed_valid,
        decompressed_error,
    };

    // Log to browser console
    // console::log_1(&JsValue::from_str(&format!("GPX analysis: {:?}", analysis)));

    // Serialize to JavaScript value for return
    match serde_wasm_bindgen::to_value(&analysis) {
        Ok(js) => Ok(js),
        Err(e) => Err(JsValue::from_str(&format!("Serialization error: {}", e))),
    }
}
// pub fn analyze_gpx(gpx_string: &str) -> Result<JsValue, JsValue> {
//     // Initialize timing tracking for performance analysis
//     let mut timings = HashMap::new();
//     let start_time = js_sys::Date::now();

    
    
//     // Parse the original GPX file
//     let original_gpx = match parse_gpx_from_string(gpx_string) {
//         Ok(gpx) => gpx,
//         Err(e) => return Err(JsValue::from_str(&format!("Error parsing GPX: {}", e))),
//     };
    
//     // Record parsing time
//     timings.insert("parsing".to_string(), js_sys::Date::now() - start_time);
    
//     // Extract basic metrics from the original GPX file
//     let original_size = gpx_string.len();
//     let original_point_count = count_points(&original_gpx);
//     let tracks_count = original_gpx.tracks.len();
//     let segments_count = original_gpx.tracks.iter()
//         .map(|track| track.segments.len())
//         .sum();
    
//     // Calculate additional geographical metrics
//     let elevation_range = calculate_elevation_range(&original_gpx);
//     let bounding_box = calculate_bounding_box(&original_gpx);
    
//     // Reduce the GPX file size by simplifying track points
//     let reduce_start = js_sys::Date::now();
//     let reduced_gpx_string = match reduce_gpx_size(gpx_string) {
//         Ok(reduced) => reduced,
//         Err(e) => return Err(e),
//     };
//     timings.insert("reduction".to_string(), js_sys::Date::now() - reduce_start);
    
//     // Parse the reduced GPX to extract metrics
//     let reduced_gpx: SmlrGpx = match serde_json::from_str(&reduced_gpx_string) {
//         Ok(gpx) => gpx,
//         Err(e) => return Err(JsValue::from_str(&format!("Error parsing reduced GPX: {}", e))),
//     };
    
//     // Count points in the reduced GPX
//     let reduced_point_count = reduced_gpx.trk.iter()
//         .flat_map(|track| &track.trkseg)
//         .map(|segment| segment.trkpt.len())
//         .sum();
    
//     // Compress the reduced GPX
//     let compress_start = js_sys::Date::now();
//     let compressed_gpx = match compress_gpx(&reduced_gpx_string) {
//         Ok(compressed) => compressed,
//         Err(e) => return Err(e),
//     };
//     timings.insert("compression".to_string(), js_sys::Date::now() - compress_start);
    
//     // Calculate size metrics
//     let reduced_size = reduced_gpx_string.len();
//     let compressed_size = compressed_gpx.len();
    
//     // Calculate compression ratio (higher is better)
//     let compression_ratio = if original_size > 0 {
//         1.0 - (compressed_size as f64 / original_size as f64)
//     } else {
//         0.0
//     };
    
//     // Calculate point reduction ratio (higher means more points removed)
//     let point_reduction_ratio = if original_point_count > 0 {
//         1.0 - (reduced_point_count as f64 / original_point_count as f64)
//     } else {
//         0.0
//     };
    
//     // Create the analysis object with all collected metrics
//     let analysis = GpxAnalysis {
//         original_size_bytes: original_size,
//         reduced_size_bytes: reduced_size,
//         compressed_size_bytes: compressed_size,
//         compression_ratio,
//         point_count: original_point_count,
//         reduced_point_count,
//         point_reduction_ratio,
//         tracks_count,
//         segments_count,
//         elevation_range,
//         bounding_box,
//         timing_ms: timings,
//     };
    
//     // Serialize to JavaScript value for return
//     match serde_wasm_bindgen::to_value(&analysis) {
//         Ok(js) => Ok(js),
//         Err(e) => Err(JsValue::from_str(&format!("Serialization error: {}", e))),
//     }
// }

/// Counts the total number of track points in a GPX file.
///
/// # Arguments
/// * `gpx` - The parsed GPX structure
///
/// # Returns
/// * `usize` - The total count of track points across all segments and tracks
fn count_points(gpx: &Gpx) -> usize {
    gpx.tracks.iter()
        .flat_map(|track| &track.segments)
        .map(|segment| segment.points.len())
        .sum()
}

/// Calculates the minimum and maximum elevation values in a GPX file.
///
/// # Arguments
/// * `gpx` - The parsed GPX structure
///
/// # Returns
/// * `Option<(f64, f64)>` - Tuple of (min_elevation, max_elevation) or None if no elevation data
fn calculate_elevation_range(gpx: &Gpx) -> Option<(f64, f64)> {
    // Extract all elevation values from the GPX file
    let elevations: Vec<f64> = gpx.tracks.iter()
        .flat_map(|track| &track.segments)
        .flat_map(|segment| &segment.points)
        .filter_map(|point| point.elevation)
        .collect();
    
    // Return None if no elevation data is available
    if elevations.is_empty() {
        return None;
    }
    
    // Find minimum and maximum elevation values
    let min_ele = elevations.iter().fold(f64::INFINITY, |a, &b| a.min(b));
    let max_ele = elevations.iter().fold(f64::NEG_INFINITY, |a, &b| a.max(b));
    
    Some((min_ele, max_ele))
}

/// Calculates the geographical bounding box of a GPX file.
///
/// # Arguments
/// * `gpx` - The parsed GPX structure
///
/// # Returns
/// * `Option<BoundingBox>` - Bounding box with min/max lat/lon or None if no points
fn calculate_bounding_box(gpx: &Gpx) -> Option<BoundingBox> {
    let mut min_lat = f64::INFINITY;
    let mut max_lat = f64::NEG_INFINITY;
    let mut min_lon = f64::INFINITY;
    let mut max_lon = f64::NEG_INFINITY;
    
    let mut has_points = false;
    
    // Iterate through all points to find min/max values
    for track in &gpx.tracks {
        for segment in &track.segments {
            for point in &segment.points {
                has_points = true;
                let lat = point.point().y();
                let lon = point.point().x();
                
                min_lat = min_lat.min(lat);
                max_lat = max_lat.max(lat);
                min_lon = min_lon.min(lon);
                max_lon = max_lon.max(lon);
            }
        }
    }
    
    // Return None if no points were found
    if !has_points {
        return None;
    }
    
    Some(BoundingBox {
        min_lat,
        max_lat,
        min_lon,
        max_lon,
    })
}

/// Processes a GPX file and returns both the compressed data and analysis metrics.
///
/// This is the main entry point for complete GPX processing, combining
/// size reduction, compression, and analysis into a single function.
///
/// # Arguments
/// * `gpx_string` - The raw GPX file content as a string
///
/// # Returns
/// * `Result<JsValue, JsValue>` - A JavaScript object containing both compressed data and analysis
#[wasm_bindgen]
pub fn process_gpx_with_analytics(gpx_string: &str) -> Result<JsValue, JsValue> {
    // Analyze the GPX file
    let analysis_js = analyze_gpx(gpx_string)?;
    
    // Reduce and compress the GPX file
    let compressed_data = reduce_compress_gpx(gpx_string)?;
    
    // Create a JavaScript object to hold both results
    let result = js_sys::Object::new();
    
    // Add the analysis data to the result object
    js_sys::Reflect::set(&result, &JsValue::from_str("analysis"), &analysis_js)
        .map_err(|_| JsValue::from_str("Error setting analysis property"))?;
    
    // Convert the compressed data to a JavaScript Uint8Array
    let array = js_sys::Uint8Array::new_with_length(compressed_data.len() as u32);
    array.copy_from(&compressed_data);
    
    // Add the compressed data to the result object
    js_sys::Reflect::set(&result, &JsValue::from_str("data"), &array)
        .map_err(|_| JsValue::from_str("Error setting data property"))?;
    
    Ok(result.into())
}

/// Reduces and compresses a GPX file in one operation.
///
/// This function combines the size reduction and compression steps
/// into a single operation for efficiency.
///
/// # Arguments
/// * `gpx_string` - The raw GPX file content as a string
///
/// # Returns
/// * `Result<Vec<u8>, JsValue>` - The compressed binary data or an error
#[wasm_bindgen]
pub fn reduce_compress_gpx(gpx_string: &str) -> Result<Vec<u8>, JsValue> {
    reduce_compress_gpx_trimmed(gpx_string, 0.0, 0.0)
}

/// Like `reduce_compress_gpx`, but first drops `trim_start_m` / `trim_end_m`
/// metres from the start and end of the route.
#[wasm_bindgen]
pub fn reduce_compress_gpx_trimmed(
    gpx_string: &str,
    trim_start_m: f64,
    trim_end_m: f64,
) -> Result<Vec<u8>, JsValue> {
    precheck_gpx(gpx_string).map_err(|e| JsValue::from_str(&e))?;

    // Parse once and reuse the result for the reduction step
    let gpx = parse_gpx_from_string(gpx_string)
        .map_err(|_| JsValue::from_str("Incorrect file format"))?;

    let reduced = gpx_processing::reduce::reduce_parsed_gpx(&gpx, trim_start_m, trim_end_m)
        .map_err(|e| JsValue::from_str(&e))?;

    gpx_processing::compress::compress_gpx(&reduced)
}

/// Reduce + compress, plus ride stats from the original (unrounded, timed)
/// points that survive trimming. Returns `{ data: Uint8Array, stats }`;
/// `stats` is `{ version, distanceM, elapsedS, movingS, pointCount }`.
#[wasm_bindgen]
pub fn reduce_compress_gpx_with_stats(
    gpx_string: &str,
    trim_start_m: f64,
    trim_end_m: f64,
) -> Result<JsValue, JsValue> {
    precheck_gpx(gpx_string).map_err(|e| JsValue::from_str(&e))?;
    let gpx = parse_gpx_from_string(gpx_string)
        .map_err(|_| JsValue::from_str("Incorrect file format"))?;

    let (reduced, stats) =
        reduce_with_stats(&gpx, trim_start_m, trim_end_m).map_err(|e| JsValue::from_str(&e))?;
    let compressed = gpx_processing::compress::compress_gpx(&reduced)?;

    let result = js_sys::Object::new();
    let array = js_sys::Uint8Array::new_with_length(compressed.len() as u32);
    array.copy_from(&compressed);
    js_sys::Reflect::set(&result, &JsValue::from_str("data"), &array)
        .map_err(|_| JsValue::from_str("Error setting data property"))?;
    let stats_js = stats
        // None -> null rather than undefined, so the keys survive JSON.stringify
        .serialize(&serde_wasm_bindgen::Serializer::new().serialize_missing_as_null(true))
        .map_err(|e| JsValue::from_str(&format!("Serialization error: {e}")))?;
    js_sys::Reflect::set(&result, &JsValue::from_str("stats"), &stats_js)
        .map_err(|_| JsValue::from_str("Error setting stats property"))?;
    Ok(result.into())
}

/// The reduced XML and the stats for the same kept range. String errors so
/// it can be tested natively.
fn reduce_with_stats(
    gpx: &Gpx,
    trim_start_m: f64,
    trim_end_m: f64,
) -> Result<(String, gpx_processing::stats::RideStats), String> {
    // Runs the point-count and trim checks first, so their messages win
    let reduced = gpx_processing::reduce::reduce_parsed_gpx(gpx, trim_start_m, trim_end_m)?;
    let cumulative = gpx_processing::reduce::cumulative_distances(gpx);
    let (first, last) = gpx_processing::reduce::kept_range(&cumulative, trim_start_m, trim_end_m)?;
    Ok((reduced, gpx_processing::stats::ride_stats(gpx, first, last)))
}

/// Route geometry for the upload preview, as a flat Float64Array:
/// `[lat0, lon0, dist0, lat1, lon1, dist1, ...]` where `dist` is metres along
/// the path. Unrounded, and it never leaves the browser.
#[wasm_bindgen]
pub fn route_preview(gpx_string: &str) -> Result<Vec<f64>, JsValue> {
    precheck_gpx(gpx_string).map_err(|e| JsValue::from_str(&e))?;
    let gpx = parse_gpx_from_string(gpx_string)
        .map_err(|_| JsValue::from_str("Incorrect file format"))?;

    let cumulative = gpx_processing::reduce::cumulative_distances(&gpx);
    if cumulative.len() > gpx_processing::reduce::MAX_POINTS {
        return Err(JsValue::from_str("GPX file contains too many points"));
    }
    let mut out = Vec::with_capacity(cumulative.len() * 3);
    for (point, dist) in gpx_processing::reduce::path_points(&gpx).zip(cumulative) {
        out.push(point.point().y());
        out.push(point.point().x());
        out.push(dist);
    }
    Ok(out)
}

/// Decompresses a previously compressed GPX file.
///
/// This function reverses the compression process, converting
/// compressed binary data back to the original GPX XML string.
///
/// # Arguments
/// * `compressed_data` - The compressed binary data
///
/// # Returns
/// * `Result<String, JsValue>` - The decompressed GPX string or an error
#[wasm_bindgen]
pub fn decompress_gpx(compressed_data: &[u8]) -> Result<String, JsValue> {
    // Create a gzip decoder for the compressed data
    let mut decoder = GzDecoder::new(compressed_data);
    let mut decompressed_data = String::new();
    
    // Read the decompressed data into a string
    decoder
        .read_to_string(&mut decompressed_data)
        .map_err(|e| JsValue::from_str(&format!("Decompression error: {}", e)))?;
    
    Ok(decompressed_data)
}

/// Parses a GPX string into a structured Gpx object.
///
/// # Arguments
/// * `gpx_string` - The raw GPX file content as a string
///
/// # Returns
/// * `Result<Gpx, String>` - The parsed GPX structure or an error message
fn parse_gpx_from_string(gpx_string: &str) -> Result<Gpx, String> {
    // Use the gpx crate to parse the GPX XML

    let gpx: Gpx = gpx::read(gpx_string.as_bytes()).map_err(|e| format!("Error parsing GPX: {}", e))?;
    Ok(gpx)
}

fn write_gpx(gpx: &Gpx) -> Result<String, String> {
    let mut buffer = Vec::new();
    if let Err(e) = gpx::write(gpx, &mut buffer) {
        return Err(format!("Error writing GPX: {}", e));
    }
    String::from_utf8(buffer).map_err(|e| format!("UTF-8 conversion error: {}", e))
}
// #[wasm_bindgen]
// pub fn log_gpx_size(data: &[u8]) -> JsValue {
//     // Try to detect format
//     let as_str = std::str::from_utf8(data).ok();
//     let (size, format) = if let Some(s) = as_str {
//         if s.trim_start().starts_with("<?xml") && s.contains("<gpx") {
//             (data.len(), "Raw GPX XML")
//         } else if s.contains("\"trk\"") && s.contains("\"trkseg\"") && s.contains("\"trkpt\"") {
//             (data.len(), "Reduced GPX JSON")
//         } else {
//             (data.len(), "Unknown text format")
//         }
//     } else {
//         (data.len(), "Compressed GPX binary")
//     };

//     // Build result object
//     let result = js_sys::Object::new();
//     js_sys::Reflect::set(&result, &JsValue::from_str("size_bytes"), &JsValue::from_f64(size as f64)).unwrap();
//     js_sys::Reflect::set(&result, &JsValue::from_str("format"), &JsValue::from_str(format)).unwrap();

//     // // Log to browser console
//     // console::log_1(&JsValue::from_str(&format!("GPX format: {}, size: {} bytes", format, size)));
//     // console::log_1(&result);

//     result.into()
// }
#[cfg(test)]
mod tests {
    //! Native tests for the wasm-exported functions. Only success paths are
    //! exercised here: constructing a JsValue error panics off-wasm, so error
    //! cases are tested via the String-returning helpers in reduce.rs and via
    //! the JS tests in src/lib/wasm.test.ts.
    use super::*;
    use gpx_processing::reduce::{cumulative_distances, kept_range, path_points};

    fn pt(lat: f64, lon: f64) -> String {
        format!(r#"<trkpt lat="{lat}" lon="{lon}"><ele>200.5</ele><time>2025-06-01T12:00:00Z</time></trkpt>"#)
    }

    fn rpt(lat: f64, lon: f64) -> String {
        format!(r#"<rtept lat="{lat}" lon="{lon}"/>"#)
    }

    fn doc(body: &str) -> String {
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="StravaGPX" xmlns="http://www.topografix.com/GPX/1/1"><metadata><name>Ride</name></metadata>{body}</gpx>"#
        )
    }

    /// Two tracks (the first with two segments) and one route, 0.001 deg apart.
    fn multi() -> String {
        let seg = |start: usize, n: usize| -> String {
            (start..start + n).map(|i| pt(46.0 + i as f64 * 0.001, -87.0)).collect()
        };
        let route: String = (12..16).map(|i| rpt(46.0 + i as f64 * 0.001, -87.0)).collect();
        doc(&format!(
            "<trk><name>A</name><trkseg>{}</trkseg><trkseg>{}</trkseg></trk><trk><trkseg>{}</trkseg></trk><rte>{route}</rte>",
            seg(0, 4),
            seg(4, 4),
            seg(8, 4)
        ))
    }

    fn lats(xml: &str) -> Vec<f64> {
        let gpx = parse_gpx_from_string(xml).unwrap();
        path_points(&gpx).map(|p| p.point().y()).collect()
    }

    #[test]
    fn route_preview_returns_unrounded_triples_in_path_order() {
        let xml = doc(&format!("<trk><trkseg>{}{}</trkseg></trk>", pt(46.1234567, -87.7654321), pt(46.1244567, -87.7654321)));
        let flat = route_preview(&xml).unwrap();

        assert_eq!(flat.len(), 6);
        assert_eq!(&flat[0..3], &[46.1234567, -87.7654321, 0.0]);
        assert_eq!(flat[3], 46.1244567);
        assert!((flat[5] - 111.2).abs() < 0.5, "distance was {}", flat[5]);
    }

    #[test]
    fn route_preview_covers_tracks_then_routes() {
        let flat = route_preview(&multi()).unwrap();
        let preview_lats: Vec<f64> = flat.chunks(3).map(|c| c[0]).collect();
        assert_eq!(preview_lats, lats(&multi()));
        assert_eq!(preview_lats.len(), 16);
        assert!(flat.chunks(3).map(|c| c[2]).collect::<Vec<_>>().windows(2).all(|w| w[1] >= w[0]));
    }

    #[test]
    fn trimmed_round_trip_keeps_exactly_the_kept_range() {
        let xml = multi();
        let gpx = parse_gpx_from_string(&xml).unwrap();
        let cum = cumulative_distances(&gpx);
        let all = lats(&xml);

        for (start, end) in [(0.0, 0.0), (150.0, 0.0), (0.0, 250.0), (500.0, 700.0), (1000.0, 300.0)] {
            let (first, last) = kept_range(&cum, start, end).unwrap();
            let compressed = reduce_compress_gpx_trimmed(&xml, start, end).unwrap();
            let stored = decompress_gpx(&compressed).unwrap();

            let expected: Vec<f64> = all[first..=last].iter().map(|v| (v * 1e5).round() / 1e5).collect();
            assert_eq!(lats(&stored), expected, "trim {start}/{end}");
            assert!(validate_gpx(&stored), "stored output must be valid GPX");
        }
    }

    #[test]
    fn trimming_drops_empty_segments_tracks_and_routes() {
        let xml = multi();
        // ~1667 m total; dropping 1000 m from the start removes all of track 1
        let stored = decompress_gpx(&reduce_compress_gpx_trimmed(&xml, 1000.0, 0.0).unwrap()).unwrap();
        let gpx = parse_gpx_from_string(&stored).unwrap();
        assert_eq!(gpx.tracks.len(), 1);
        assert_eq!(gpx.routes.len(), 1);

        // dropping 500 m from the end removes the whole route and part of track 2
        let stored = decompress_gpx(&reduce_compress_gpx_trimmed(&xml, 0.0, 500.0).unwrap()).unwrap();
        let gpx = parse_gpx_from_string(&stored).unwrap();
        assert!(gpx.routes.is_empty());
        assert_eq!(gpx.tracks.len(), 2);
    }

    #[test]
    fn route_only_files_are_reduced() {
        let route: String = (0..5).map(|i| rpt(46.0 + i as f64 * 0.001, -87.0)).collect();
        let stored = decompress_gpx(&reduce_compress_gpx(&doc(&format!("<rte><name>R</name>{route}</rte>"))).unwrap()).unwrap();
        let gpx = parse_gpx_from_string(&stored).unwrap();
        assert!(gpx.tracks.is_empty());
        assert_eq!(gpx.routes[0].points.len(), 5);
        assert!(!stored.contains("<name>"));
    }

    #[test]
    fn untrimmed_reduce_matches_trimmed_with_zero() {
        let xml = multi();
        assert_eq!(
            decompress_gpx(&reduce_compress_gpx(&xml).unwrap()).unwrap(),
            decompress_gpx(&reduce_compress_gpx_trimmed(&xml, 0.0, 0.0).unwrap()).unwrap()
        );
    }

    #[test]
    fn stats_cover_the_same_points_as_the_stored_file() {
        let xml = multi();
        let gpx = parse_gpx_from_string(&xml).unwrap();
        for (start, end) in [(0.0, 0.0), (150.0, 0.0), (500.0, 700.0)] {
            let (reduced, stats) = reduce_with_stats(&gpx, start, end).unwrap();
            let stored = parse_gpx_from_string(&reduced).unwrap();
            let stored_points = path_points(&stored).count();
            assert_eq!(stats.point_count, stored_points, "trim {start}/{end}");
            assert_eq!(reduced, gpx_processing::reduce::reduce_parsed_gpx(&gpx, start, end).unwrap());
        }
    }

    #[test]
    fn stats_report_reducer_errors() {
        let gpx = parse_gpx_from_string(&multi()).unwrap();
        let err = reduce_with_stats(&gpx, 1000.0, 1000.0).unwrap_err();
        assert!(err.contains("too short"), "{err}");
    }

    #[test]
    fn prechecks_reject_obvious_non_gpx() {
        assert!(precheck_gpx("hello").is_err());
        assert!(precheck_gpx(r#"<?xml version="1.0"?><kml/>"#).is_err());
        assert!(precheck_gpx(&"x".repeat(50_000_001)).is_err());
        assert!(precheck_gpx("\u{feff}<?xml version=\"1.0\"?><gpx/>").is_ok());
        assert!(!validate_gpx("<?xml version=\"1.0\"?><gpx><broken"));
        assert!(validate_gpx(&multi()));
    }
}