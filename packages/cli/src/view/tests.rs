use axum::{body::Body, extract::Request, http::header};

use super::routes::loopback_host;

fn request(host: Option<&str>) -> Request {
    let mut builder = Request::builder().uri("/t/");
    if let Some(host) = host {
        builder = builder.header(header::HOST, host);
    }
    builder.body(Body::empty()).unwrap()
}

#[test]
fn only_loopback_hosts_on_this_port_are_answered() {
    assert!(loopback_host(&request(Some("127.0.0.1:4000")), 4000));
    assert!(loopback_host(&request(Some("localhost:4000")), 4000));
    assert!(loopback_host(&request(Some("[::1]:4000")), 4000));
    assert!(!loopback_host(&request(Some("127.0.0.1:4001")), 4000));
    assert!(!loopback_host(&request(Some("evil.example:4000")), 4000));
    assert!(!loopback_host(&request(None), 4000));
}

#[test]
fn the_page_may_be_framed_by_itself_and_loopback_and_by_the_sources_asked_for() {
    use super::{DEFAULT_FRAME_ANCESTORS, frame_ancestors, script_nonce, viewer_csp};
    assert_eq!(frame_ancestors(None).unwrap(), DEFAULT_FRAME_ANCESTORS);
    assert_eq!(frame_ancestors(Some("  ")).unwrap(), DEFAULT_FRAME_ANCESTORS);
    assert_eq!(
        frame_ancestors(Some("vscode-webview:  https://preview.example:8443 *")).unwrap(),
        format!("{DEFAULT_FRAME_ANCESTORS} vscode-webview: https://preview.example:8443 *")
    );
    for accepted in [
        "app:",
        "https://*.example.com:8443/pane/",
        "http://localhost:*",
        "preview.example",
        "*.example",
    ] {
        assert!(frame_ancestors(Some(accepted)).is_ok(), "{accepted}");
    }
    // A source that would end the directive, add another or break the header, or that the browser would ignore, is
    // refused, not dropped.
    for refused in [
        "a; script-src *",
        "https://a.example,https://b.example",
        "'unsafe-inline'",
        "a\"b",
        "https://preview.example:abc",
        "http://",
        ":",
        "1app:",
        "https://a..example",
        "https://[::1]:8080",
    ] {
        let error = frame_ancestors(Some(refused)).unwrap_err().to_string();
        assert!(error.contains("PROJECTIONS_VIEW_FRAME_ANCESTORS"), "{error}");
    }
    let policy = viewer_csp(&script_nonce(), DEFAULT_FRAME_ANCESTORS);
    assert!(
        policy.contains("; frame-ancestors 'self' http://127.0.0.1:* http://localhost:*;"),
        "{policy}"
    );
}

#[test]
fn only_a_request_with_the_control_key_drives_the_viewer() {
    use super::routes::{controls, holds_control_key};
    let key = "k".repeat(64);
    let with = |authorization: Option<&str>| {
        let mut builder = Request::builder().uri("/t/control/state");
        if let Some(authorization) = authorization {
            builder = builder.header(header::AUTHORIZATION, authorization);
        }
        builder.body(Body::empty()).unwrap()
    };
    assert!(holds_control_key(&with(Some(&format!("Bearer {key}"))), &key));
    for refused in [None, Some(key.as_str()), Some("Bearer "), Some("Bearer k"), Some("Basic kkk")] {
        assert!(!holds_control_key(&with(refused), &key), "{refused:?}");
    }
    assert!(controls("/control/state") && controls("/control/tool/current_view"));
    assert!(!controls("/view/state") && !controls("/") && !controls("/api/jobs"));
}
