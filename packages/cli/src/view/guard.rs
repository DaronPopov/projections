//! The checks every request to the viewer passes before it is routed: its `Host`, and for the agents' controls the
//! control key, and for a page's `POST`s that it says it is JSON.

use axum::{extract::Request, http::header};
use subtle::ConstantTimeEq;

/// Whether the request's `Host` is this server on loopback, so a page another
/// site rebinds a name to can't reach it; and so is the host its request line
/// names, when it names one (absolute form, as a proxy sends).
pub(super) fn loopback_host(request: &Request, port: u16) -> bool {
    let Some(host) = request.headers().get(header::HOST).and_then(|value| value.to_str().ok()) else {
        return false;
    };
    loopback_authority(host, port)
        && request
            .uri()
            .authority()
            .is_none_or(|authority| loopback_authority(authority.as_str(), port))
}

/// Whether `authority` (`host:port`) is this server's port on a loopback name, exactly: `localhost.:PORT` isn't.
fn loopback_authority(authority: &str, port: u16) -> bool {
    ["127.0.0.1", "localhost", "[::1]"]
        .iter()
        .any(|name| authority.eq_ignore_ascii_case(&format!("{name}:{port}")))
}

/// Whether a page's `POST` (a report, a choice, an extraction job) says its body is JSON, as the page's own requests
/// do. A web page elsewhere can `POST` `text/plain` (or a form) to loopback without a CORS preflight; it can't send
/// `application/json` without one, which the viewer never grants. So a page that learned the link can't report a
/// selection, switch the projection or start jobs from another origin.
pub(super) fn declares_json(request: &Request) -> bool {
    request
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(';').next())
        .is_some_and(|kind| kind.trim().eq_ignore_ascii_case("application/json"))
}

/// What a page's `POST` that doesn't say it is JSON gets.
pub(super) const NEEDS_JSON: &str = "The viewer takes only JSON (Content-Type: application/json)";

/// What a control request without the viewer's control key gets. It names where the key is without giving it.
pub(super) const NEEDS_CONTROL_KEY: &str = "The viewer's controls need its control key, which only its record in the per-user cache holds: drive it with the projections CLI or projections mcp of the version that started it";

/// The one control endpoint that answers without the control key, and then only with the viewer's process ID: a CLI
/// of an earlier version, which sends no key, probes it to tell a running viewer from a stale record, and would
/// otherwise remove the record (and with it the only copy of the key) of a viewer that still runs. The process ID is
/// all that probe reads, and says nothing about what the viewer shows.
pub(super) const LIVENESS: &str = "/control/state";

/// Whether `path` (after the token) is one of the agents' control endpoints, which need the control key too.
pub(super) fn controls(path: &str) -> bool {
    path.starts_with("/control/")
}

/// Whether the request carries `key` as its control key (`Authorization: Bearer KEY`, see
/// [`super::CONTROL_KEY_SCHEME`]), exactly (the scheme's case and one space), compared in constant time.
pub(super) fn holds_control_key(request: &Request, key: &str) -> bool {
    // One `Authorization` header: with several, which one counts would be up to whoever reads them.
    let mut given = request.headers().get_all(header::AUTHORIZATION).iter();
    let (Some(given), None) = (given.next(), given.next()) else {
        return false;
    };
    let Some(given) = Some(given)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix(super::CONTROL_KEY_SCHEME))
        .and_then(|value| value.strip_prefix(' '))
    else {
        return false;
    };
    bool::from(given.as_bytes().ct_eq(key.as_bytes()))
}
