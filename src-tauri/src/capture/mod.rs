//! Capture boundary helpers shared by Tauri camera and document-picker adapters.
//!
//! The UI receives only bounded image payloads. Platform adapters should decode
//! EXIF orientation before returning pixels and should release camera sessions
//! immediately after producing a still image.

/// Maximum encoded image payload accepted by the capture pipeline (25 MiB).
pub const MAX_INPUT_BYTES: usize = 25 * 1024 * 1024;
/// Maximum upright decoded pixel count accepted by the capture pipeline.
pub const MAX_DECODED_PIXELS: u64 = 40_000_000;
/// Maximum output edge sent to preview and recognition.
pub const MAX_OUTPUT_EDGE: u32 = 4096;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CaptureSource {
    Camera,
    File,
    Scan,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CaptureError {
    EmptyInput,
    InputTooLarge,
    InvalidDimensions,
    PixelLimitExceeded,
}

/// Validate bytes before passing them to a platform image decoder.
pub fn validate_encoded_size(size: usize) -> Result<(), CaptureError> {
    if size == 0 {
        return Err(CaptureError::EmptyInput);
    }
    if size > MAX_INPUT_BYTES {
        return Err(CaptureError::InputTooLarge);
    }
    Ok(())
}

/// Validate decoder-reported upright dimensions and compute bounded output dimensions.
/// This must be called immediately after header inspection and before full pixel decode
/// whenever the platform decoder supports header-only inspection.
pub fn bounded_dimensions(width: u32, height: u32) -> Result<(u32, u32), CaptureError> {
    if width == 0 || height == 0 {
        return Err(CaptureError::InvalidDimensions);
    }
    if u64::from(width) * u64::from(height) > MAX_DECODED_PIXELS {
        return Err(CaptureError::PixelLimitExceeded);
    }
    let edge = width.max(height);
    if edge <= MAX_OUTPUT_EDGE {
        return Ok((width, height));
    }
    let scale = f64::from(MAX_OUTPUT_EDGE) / f64::from(edge);
    Ok((
        (f64::from(width) * scale).round().max(1.0) as u32,
        (f64::from(height) * scale).round().max(1.0) as u32,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_empty_and_oversized_payloads() {
        assert_eq!(validate_encoded_size(0), Err(CaptureError::EmptyInput));
        assert_eq!(validate_encoded_size(MAX_INPUT_BYTES + 1), Err(CaptureError::InputTooLarge));
        assert_eq!(validate_encoded_size(12), Ok(()));
    }

    #[test]
    fn bounds_dimensions_without_changing_aspect_ratio() {
        assert_eq!(bounded_dimensions(2000, 1000), Ok((2000, 1000)));
        assert_eq!(bounded_dimensions(8000, 4000), Ok((4096, 2048)));
        assert_eq!(bounded_dimensions(0, 5), Err(CaptureError::InvalidDimensions));
        assert_eq!(bounded_dimensions(10000, 5000), Err(CaptureError::PixelLimitExceeded));
    }
}
