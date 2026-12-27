//! Sylvie fast path: Persian-aware text normalization, term extraction and cosine similarity.
//!
//! Dependency-free std-only Rust, exposed twice:
//! * idiomatic Rust API (`normalize_impl`, `terms_impl`, `cosine_impl`) with unit tests;
//! * a C ABI (`sylvie_*`) loaded by `sylvie/fastpath.py` through ctypes — no pyo3/maturin needed.
//!
//! Semantics mirror `sylvie/fastpath.py` exactly; the Python side falls back to its own
//! implementation when this library is not compiled, so results must stay identical.

use std::collections::HashSet;
use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_double, c_int};
use std::sync::OnceLock;

const STOP: &[&str] = &[
    "the", "a", "an", "of", "to", "and", "or", "in", "is", "are", "for", "on", "with", "what",
    "how", "does", "do", "it", "this", "that", "be",
    "از", "به", "در", "را", "که", "و", "یا", "این", "آن", "است", "هست", "با", "برای", "چه", "چی",
    "کجا", "چطور", "می",
];

fn stopwords() -> &'static HashSet<&'static str> {
    static SET: OnceLock<HashSet<&'static str>> = OnceLock::new();
    SET.get_or_init(|| STOP.iter().copied().collect())
}

/// Single-character translation matching `_TRANS` in the Python implementation.
/// Returns the replacement string, or "" to drop the character, or None to keep it.
fn translate(c: char) -> Option<&'static str> {
    match c {
        'ي' => Some("ی"),
        'ك' => Some("ک"),
        'ة' => Some("ه"),
        '\u{200C}' => Some(" "),  // ZWNJ
        '\u{640}' => Some(""),    // tatweel
        '۰' => Some("0"),
        '۱' => Some("1"),
        '۲' => Some("2"),
        '۳' => Some("3"),
        '۴' => Some("4"),
        '۵' => Some("5"),
        '۶' => Some("6"),
        '۷' => Some("7"),
        '۸' => Some("8"),
        '۹' => Some("9"),
        _ => None,
    }
}

/// Persian-aware normalization: Arabic variants folded, ZWNJ and tatweel removed,
/// Persian digits mapped to ASCII, camelCase identifiers split, diacritics stripped,
/// lowercased. Mirrors `normalize()` in sylvie/fastpath.py.
pub fn normalize_impl(text: &str) -> String {
    // 1) split camelCase identifiers: ([a-z0-9])([A-Z]) -> "$1 $2"
    let mut split = String::with_capacity(text.len() + 8);
    let mut prev: Option<char> = None;
    for c in text.chars() {
        if let Some(p) = prev {
            split.push(p);
            if (p.is_ascii_lowercase() || p.is_ascii_digit()) && c.is_ascii_uppercase() {
                split.push(' ');
            }
        }
        prev = Some(c);
    }
    if let Some(p) = prev {
        split.push(p);
    }
    // 2) translate + strip diacritics \u{64B}..\u{652} and '_', 3) lowercase
    let mut out = String::with_capacity(split.len());
    for c in split.chars() {
        match translate(c) {
            Some(s) => out.push_str(s),
            None if ('\u{64B}'..='\u{652}').contains(&c) || c == '_' => out.push(' '),
            None => out.push(c.to_lowercase().next().unwrap_or(c)),
        }
    }
    out
}

/// Term extraction: word runs (\w+ equivalent: alphanumeric or '_') from the normalized
/// text, dropping stopwords and single-character terms. Mirrors `terms()`.
pub fn terms_impl(text: &str) -> Vec<String> {
    let normalized = normalize_impl(text);
    let mut out = Vec::new();
    let mut current = String::new();
    let mut flush = |term: &mut String, out: &mut Vec<String>| {
        if term.chars().count() > 1 && !stopwords().contains(term.as_str()) {
            out.push(term.clone());
        }
        term.clear();
    };
    for c in normalized.chars() {
        if c.is_alphanumeric() || c == '_' {
            current.push(c);
        } else {
            flush(&mut current, &mut out);
        }
    }
    flush(&mut current, &mut out);
    out
}

/// Cosine similarity of two equal-length vectors. Zero norm -> 0.0 (as in Python).
pub fn cosine_impl(a: &[f64], b: &[f64]) -> f64 {
    if a.len() != b.len() {
        return 0.0;
    }
    let mut dot = 0.0;
    let (mut na, mut nb) = (0.0, 0.0);
    for i in 0..a.len() {
        dot += a[i] * b[i];
        na += a[i] * a[i];
        nb += b[i] * b[i];
    }
    let denom = na.sqrt() * nb.sqrt();
    if denom == 0.0 { 0.0 } else { dot / denom }
}

fn take_str(ptr: *const c_char) -> Option<String> {
    if ptr.is_null() {
        return None;
    }
    // SAFETY: caller passes a valid NUL-terminated C string produced by CString::into_raw
    // or any other NUL-terminated buffer.
    Some(unsafe { CStr::from_ptr(ptr) }.to_string_lossy().into_owned())
}

/// # Safety
/// `input` must be a valid NUL-terminated UTF-8 C string (or NULL).
#[no_mangle]
pub unsafe extern "C" fn sylvie_normalize(input: *const c_char) -> *mut c_char {
    match take_str(input) {
        Some(text) => match CString::new(normalize_impl(&text)) {
            Ok(s) => s.into_raw(),
            Err(_) => std::ptr::null_mut(),
        },
        None => std::ptr::null_mut(),
    }
}

/// # Safety
/// `input` must be a valid NUL-terminated UTF-8 C string (or NULL).
/// Result is a NUL-terminated string with terms separated by TAB.
#[no_mangle]
pub unsafe extern "C" fn sylvie_terms(input: *const c_char) -> *mut c_char {
    let text = match take_str(input) {
        Some(t) => t,
        None => return std::ptr::null_mut(),
    };
    let joined = terms_impl(&text).join("\t");
    match CString::new(joined) {
        Ok(s) => s.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

/// # Safety
/// `a` and `b` must point to `n` f64 values (or be NULL, which yields 0.0).
#[no_mangle]
pub unsafe extern "C" fn sylvie_cosine(a: *const c_double, b: *const c_double, n: c_int) -> c_double {
    if a.is_null() || b.is_null() || n <= 0 {
        return 0.0;
    }
    let av = std::slice::from_raw_parts(a, n as usize);
    let bv = std::slice::from_raw_parts(b, n as usize);
    cosine_impl(av, bv)
}

/// # Safety
/// `ptr` must be a pointer returned by `sylvie_normalize`/`sylvie_terms`, or NULL.
#[no_mangle]
pub unsafe extern "C" fn sylvie_free(ptr: *mut c_char) {
    if !ptr.is_null() {
        drop(CString::from_raw(ptr));
    }
}

/// ABI version; the Python loader refuses mismatches so behaviour never drifts silently.
#[no_mangle]
pub extern "C" fn sylvie_abi_version() -> c_int {
    1
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::CString;

    #[test]
    fn normalizes_persian_text() {
        // a diacritic is replaced by a space, exactly like the Python implementation
        assert_eq!(normalize_impl("كتابُة"), "کتاب ه");
        assert_eq!(normalize_impl("۱۲۳"), "123");
        assert_eq!(normalize_impl("سلامـ"), "سلام");
        assert_eq!(normalize_impl("روی\u{200C}خط"), "روی خط");
        assert_eq!(normalize_impl("HelloWorld_x"), "hello world x");
        assert_eq!(normalize_impl("GETUser2ID"), "getuser2 id");
    }

    #[test]
    fn terms_match_python_contract() {
        let got = terms_impl("the Quick-brown_fox ۱۲ از تو");
        assert_eq!(got, vec!["quick", "brown", "fox", "12", "تو"]);
        assert!(terms_impl("a of the").is_empty());
    }

    #[test]
    fn cosine_basic() {
        assert!((cosine_impl(&[1.0, 0.0], &[1.0, 0.0]) - 1.0).abs() < 1e-12);
        assert_eq!(cosine_impl(&[1.0, 0.0], &[0.0, 1.0]), 0.0);
        assert_eq!(cosine_impl(&[0.0, 0.0], &[1.0, 1.0]), 0.0);
        assert_eq!(cosine_impl(&[1.0, 2.0], &[1.0, 2.0, 3.0]), 0.0); // length mismatch
    }

    #[test]
    fn c_abi_round_trip() {
        let input = CString::new("كتاب۱۲ HelloWorld_x").unwrap();
        let raw = unsafe { sylvie_normalize(input.as_ptr()) };
        assert!(!raw.is_null());
        let text = unsafe { CStr::from_ptr(raw) }.to_string_lossy().into_owned();
        unsafe { sylvie_free(raw) };
        assert_eq!(text, "کتاب12 hello world x");

        let raw_terms = unsafe { sylvie_terms(input.as_ptr()) };
        let terms = unsafe { CStr::from_ptr(raw_terms) }.to_string_lossy().into_owned();
        unsafe { sylvie_free(raw_terms) };
        assert_eq!(terms, "کتاب12\thello\tworld");

        let a = [1.0f64, 0.0];
        let b = [0.0f64, 1.0];
        assert_eq!(unsafe { sylvie_cosine(a.as_ptr(), b.as_ptr(), 2) }, 0.0);
        assert_eq!(unsafe { sylvie_cosine(std::ptr::null(), b.as_ptr(), 2) }, 0.0);
        assert_eq!(sylvie_abi_version(), 1);
    }
}
