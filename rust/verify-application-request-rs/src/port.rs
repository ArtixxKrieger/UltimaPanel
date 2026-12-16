//! The Rust port of `src/security/application-auth.ts`.

#![forbid(unsafe_code)]

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use hmac::{Hmac, Mac};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

type HmacSha256 = Hmac<Sha256>;

const ENVELOPE_ERROR: &str = "The request must contain a valid AES-256-GCM envelope.";
const JSON_ERROR: &str = "Expected a JSON body.";

struct BodyAuthFields {
    timestamp: String,
    nonce: String,
    signature: String,
    key: String,
    hwid: String,
    product: String,
    app_version: String,
}

/// Port of `verifyApplicationRequest` (`src/security/application-auth.ts`).
pub fn verify_application_request(input: serde_json::Value) -> Result<serde_json::Value, String> {
    if input.is_null() || crate::js::is_undefined(&input) {
        let kind = if input.is_null() { "null" } else { "undefined" };
        return Err(format!(
            "TypeError: Cannot read properties of {kind} (reading 'requireHmac')"
        ));
    }

    let require_hmac = js_truthy(prop(&input, "requireHmac"));
    let require_encryption = js_truthy(prop(&input, "requireEncryption"));
    let now_seconds = prop(&input, "nowSeconds")
        .and_then(crate::js::as_number)
        .unwrap_or(f64::NAN);
    let raw_body = js_to_string(prop(&input, "rawBody"));
    let parsed_json = serde_json::from_str::<Value>(&raw_body).ok();

    let mut verified_timestamp = String::new();
    let mut verified_nonce = String::new();

    if require_hmac {
        let method = js_to_string(prop(&input, "method"));
        let pathname = js_to_string(prop(&input, "pathname"));
        let header_timestamp = js_to_string(prop(&input, "headerTimestamp"));
        let header_nonce = js_to_string(prop(&input, "headerNonce"));
        let header_signature = js_to_string(prop(&input, "headerSignature"));
        let hmac_key = js_to_string(prop(&input, "hmacKey"));

        let header_valid = signature_format_valid(
            &header_timestamp,
            &header_nonce,
            &header_signature,
            now_seconds,
        );
        let body_auth = read_body_auth_fields(parsed_json.as_ref());
        let body_valid = body_auth.as_ref().is_some_and(|fields| {
            signature_format_valid(
                &fields.timestamp,
                &fields.nonce,
                &fields.signature,
                now_seconds,
            )
        });

        if !header_valid && !body_valid {
            return Ok(error_result(
                "signature_required",
                "A current HMAC signature, timestamp, and unique nonce are required.",
                401,
                Some(now_seconds),
                None,
            ));
        }

        let method_upper = method.to_uppercase();
        let key_bytes = hex_decode(&hmac_key);
        let mut verified = false;
        if header_valid {
            let body_hash = sha256_hex(raw_body.as_bytes());
            let canonical = format!(
                "{method_upper}\n{pathname}\n{header_timestamp}\n{header_nonce}\n{body_hash}"
            );
            let received = hex_decode(&header_signature);
            if hmac_verify(&key_bytes, canonical.as_bytes(), &received) {
                verified = true;
                verified_timestamp = header_timestamp;
                verified_nonce = header_nonce;
            }
        }
        if !verified && let Some(fields) = body_auth.as_ref().filter(|_| body_valid) {
            let canonical = [
                "BODY".to_string(),
                method_upper,
                pathname,
                fields.timestamp.clone(),
                fields.nonce.clone(),
                encode_canonical_field(&fields.key),
                encode_canonical_field(&fields.hwid),
                encode_canonical_field(&fields.product),
                encode_canonical_field(&fields.app_version),
            ]
            .join("\n");
            let received = hex_decode(&fields.signature);
            if hmac_verify(&key_bytes, canonical.as_bytes(), &received) {
                verified = true;
                verified_timestamp = fields.timestamp.clone();
                verified_nonce = fields.nonce.clone();
            }
        }
        if !verified {
            return Ok(error_result(
                "invalid_signature",
                "The request signature is invalid.",
                401,
                Some(now_seconds),
                None,
            ));
        }
    }

    let Some(parsed) = parsed_json else {
        return Ok(parse_error_result(
            require_encryption,
            verified_pair(&verified_timestamp, &verified_nonce),
        ));
    };

    let payload = if require_encryption {
        let encryption_key = js_to_string(prop(&input, "encryptionKey"));
        let pathname = js_to_string(prop(&input, "pathname"));
        match decrypt_application_payload(&parsed, &encryption_key, &pathname) {
            Ok(decrypted) => decrypted,
            Err(()) => {
                return Ok(parse_error_result(
                    true,
                    verified_pair(&verified_timestamp, &verified_nonce),
                ));
            }
        }
    } else {
        parsed
    };

    let mut out = Map::new();
    out.insert("ok".to_string(), Value::Bool(true));
    out.insert("payload".to_string(), payload);
    out.insert("timestamp".to_string(), Value::String(verified_timestamp));
    out.insert("nonce".to_string(), Value::String(verified_nonce));
    Ok(Value::Object(out))
}

fn verified_pair<'a>(timestamp: &'a str, nonce: &'a str) -> Option<(&'a str, &'a str)> {
    if nonce.is_empty() {
        None
    } else {
        Some((timestamp, nonce))
    }
}

fn parse_error_result(require_encryption: bool, verified: Option<(&str, &str)>) -> Value {
    if require_encryption {
        error_result(
            "invalid_encrypted_payload",
            ENVELOPE_ERROR,
            400,
            None,
            verified,
        )
    } else {
        error_result("bad_request", JSON_ERROR, 400, None, verified)
    }
}

fn error_result(
    code: &str,
    message: &str,
    status: i64,
    server_time: Option<f64>,
    verified: Option<(&str, &str)>,
) -> Value {
    let mut out = Map::new();
    out.insert("ok".to_string(), Value::Bool(false));
    out.insert("code".to_string(), Value::String(code.to_string()));
    out.insert("message".to_string(), Value::String(message.to_string()));
    out.insert("status".to_string(), Value::from(status));
    if let Some(time) = server_time {
        out.insert("serverTime".to_string(), crate::js::number(time));
    }
    if let Some((timestamp, nonce)) = verified {
        out.insert(
            "timestamp".to_string(),
            Value::String(timestamp.to_string()),
        );
        out.insert("nonce".to_string(), Value::String(nonce.to_string()));
    }
    Value::Object(out)
}

fn is_marker_object(value: &Value) -> bool {
    let Some(map) = value.as_object() else {
        return false;
    };
    if map.len() != 1 {
        return false;
    }
    let Some(key) = map.keys().next() else {
        return false;
    };
    matches!(
        key.as_str(),
        "$undefined"
            | "$utf16"
            | "$num"
            | "$bigint"
            | "$date"
            | "$map"
            | "$set"
            | "$bytes"
            | "$buffer"
    )
}

fn prop<'a>(input: &'a Value, key: &str) -> Option<&'a Value> {
    match input {
        Value::Object(map) if !is_marker_object(input) => map.get(key),
        _ => None,
    }
}

fn js_truthy(value: Option<&Value>) -> bool {
    let Some(value) = value else {
        return false;
    };
    if crate::js::is_undefined(value) {
        return false;
    }
    if let Some(number) = crate::js::as_number(value) {
        return number != 0.0 && !number.is_nan();
    }
    match value {
        Value::Null => false,
        Value::Bool(flag) => *flag,
        Value::String(text) => !text.is_empty(),
        Value::Number(number) => number.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Value::Array(_) => true,
        Value::Object(map) => {
            if let Some(units) = map.get("$utf16").and_then(Value::as_array) {
                return !units.is_empty();
            }
            if let Some(big) = map.get("$bigint").and_then(Value::as_str) {
                return big != "0";
            }
            true
        }
    }
}

fn js_to_string(value: Option<&Value>) -> String {
    let Some(value) = value else {
        return "undefined".to_string();
    };
    if crate::js::is_undefined(value) {
        return "undefined".to_string();
    }
    if let Some(number) = crate::js::as_number(value) {
        return crate::js::number_to_string(number);
    }
    match value {
        Value::Null => "null".to_string(),
        Value::Bool(flag) => flag.to_string(),
        Value::String(text) => text.clone(),
        Value::Number(number) => crate::js::number_to_string(number.as_f64().unwrap_or(f64::NAN)),
        Value::Array(items) => items
            .iter()
            .map(|item| {
                if item.is_null() || crate::js::is_undefined(item) {
                    String::new()
                } else {
                    js_to_string(Some(item))
                }
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(map) => {
            if let Some(units) = map.get("$utf16").and_then(Value::as_array) {
                let units: Vec<u16> = units
                    .iter()
                    .map(|unit| u16::try_from(unit.as_u64().unwrap_or(0xFFFD)).unwrap_or(0xFFFD))
                    .collect();
                return String::from_utf16_lossy(&units);
            }
            "[object Object]".to_string()
        }
    }
}

fn read_body_auth_fields(parsed: Option<&Value>) -> Option<BodyAuthFields> {
    let map = parsed?.as_object()?;
    let string_field = |key: &str| match map.get(key) {
        Some(Value::String(text)) => text.clone(),
        _ => String::new(),
    };
    let timestamp = string_field("ultimaTimestamp");
    let nonce = string_field("ultimaNonce");
    let signature = string_field("ultimaSignature");
    if timestamp.is_empty() && nonce.is_empty() && signature.is_empty() {
        return None;
    }
    Some(BodyAuthFields {
        timestamp,
        nonce,
        signature,
        key: string_field("key"),
        hwid: string_field("hwid"),
        product: string_field("product"),
        app_version: string_field("appVersion"),
    })
}

fn is_base64url_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_'
}

fn signature_format_valid(timestamp: &str, nonce: &str, signature: &str, now_seconds: f64) -> bool {
    if timestamp.len() != 10 || !timestamp.bytes().all(|byte| byte.is_ascii_digit()) {
        return false;
    }
    let Ok(timestamp_seconds) = timestamp.parse::<f64>() else {
        return false;
    };
    if !timestamp_seconds.is_finite()
        || timestamp_seconds.fract() != 0.0
        || timestamp_seconds.abs() > 9_007_199_254_740_991.0
    {
        return false;
    }
    let delta = (now_seconds - timestamp_seconds).abs();
    if delta.is_nan() || delta > 60.0 {
        return false;
    }
    if !(16..=64).contains(&nonce.len()) || !nonce.bytes().all(is_base64url_byte) {
        return false;
    }
    if signature.len() != 64 || !signature.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return false;
    }
    true
}

fn hex_nibble(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn hex_decode(text: &str) -> Vec<u8> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len() / 2);
    let mut index = 0;
    while index + 1 < bytes.len() {
        let (Some(high), Some(low)) = (hex_nibble(bytes[index]), hex_nibble(bytes[index + 1]))
        else {
            break;
        };
        out.push((high << 4) | low);
        index += 2;
    }
    out
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &byte in bytes {
        out.push(HEX[(byte >> 4) as usize] as char);
        out.push(HEX[(byte & 0x0f) as usize] as char);
    }
    out
}

fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex_encode(&hasher.finalize())
}

fn hmac_verify(key: &[u8], message: &[u8], received: &[u8]) -> bool {
    let Ok(mut mac) = <HmacSha256 as Mac>::new_from_slice(key) else {
        return false;
    };
    mac.update(message);
    mac.verify_slice(received).is_ok()
}

fn encode_canonical_field(value: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = String::with_capacity(value.len());
    for &byte in value.as_bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            out.push('%');
            out.push(HEX[(byte >> 4) as usize] as char);
            out.push(HEX[(byte & 0x0f) as usize] as char);
        }
    }
    out
}

fn base64url_decode(text: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(text.len() / 4 * 3);
    let mut accumulator: u32 = 0;
    let mut bits: u32 = 0;
    for &byte in text.as_bytes() {
        let value = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'-' | b'+' => 62,
            b'_' | b'/' => 63,
            b'=' => break,
            _ => continue,
        };
        accumulator = (accumulator << 6) | u32::from(value);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((accumulator >> bits) & 0xff) as u8);
            accumulator &= if bits == 0 { 0 } else { (1 << bits) - 1 };
        }
    }
    out
}

fn decrypt_application_payload(
    value: &Value,
    encryption_key_hex: &str,
    pathname: &str,
) -> Result<Value, ()> {
    let envelope = value.as_object().ok_or(())?;
    let valid_version = matches!(
        envelope.get("v"),
        Some(Value::Number(number)) if number.as_f64() == Some(1.0)
    );
    if !valid_version {
        return Err(());
    }
    let string_field = |key: &str| match envelope.get(key) {
        Some(Value::String(text)) => Some(text.as_str()),
        _ => None,
    };
    let iv_text = string_field("iv").ok_or(())?;
    let ciphertext_text = string_field("ciphertext").ok_or(())?;
    let tag_text = string_field("tag").ok_or(())?;
    if !(1..=64).contains(&iv_text.len()) || !iv_text.bytes().all(is_base64url_byte) {
        return Err(());
    }
    if ciphertext_text.len() > 48_000 || !ciphertext_text.bytes().all(is_base64url_byte) {
        return Err(());
    }
    if !(1..=64).contains(&tag_text.len()) || !tag_text.bytes().all(is_base64url_byte) {
        return Err(());
    }
    let iv = base64url_decode(iv_text);
    let tag = base64url_decode(tag_text);
    let ciphertext = base64url_decode(ciphertext_text);
    if iv.len() != 12 || tag.len() != 16 || ciphertext.len() > 32_768 {
        return Err(());
    }
    let key = hex_decode(encryption_key_hex);
    if key.len() != 32 {
        return Err(());
    }
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|_| ())?;
    let mut combined = Vec::with_capacity(ciphertext.len() + tag.len());
    combined.extend_from_slice(&ciphertext);
    combined.extend_from_slice(&tag);
    let aad = format!("POST\n{pathname}\nrequest");
    let nonce = Nonce::from_slice(&iv);
    let plaintext = cipher
        .decrypt(
            nonce,
            Payload {
                msg: &combined,
                aad: aad.as_bytes(),
            },
        )
        .map_err(|_| ())?;
    let text = String::from_utf8_lossy(&plaintext);
    serde_json::from_str::<Value>(&text).map_err(|_| ())
}
