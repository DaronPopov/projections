use axum::{body::Body, extract::Request, http::header};

use super::guard::loopback_host;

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
    use super::guard::{controls, holds_control_key};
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

#[test]
fn a_page_whose_policy_cant_be_a_header_fails_rather_than_go_unconfined() {
    use super::routes::bytes_response;
    use axum::http::StatusCode;
    let page = bytes_response(b"<p>".to_vec(), "text/html", Some("default-src 'self'"));
    assert_eq!(page.status(), StatusCode::OK);
    assert_eq!(page.headers()[header::CONTENT_SECURITY_POLICY], "default-src 'self'");
    let broken = bytes_response(b"<p>".to_vec(), "text/html", Some("default-src 'self'\nx: y"));
    assert_eq!(broken.status(), StatusCode::INTERNAL_SERVER_ERROR);
    assert!(broken.headers().get(header::CONTENT_SECURITY_POLICY).is_none());
}

#[test]
fn only_a_page_post_that_says_it_is_json_is_taken() {
    use super::guard::declares_json;
    let with = |kind: Option<&str>| {
        let mut builder = Request::builder().method("POST").uri("/t/view/report");
        if let Some(kind) = kind {
            builder = builder.header(header::CONTENT_TYPE, kind);
        }
        builder.body(Body::empty()).unwrap()
    };
    for kind in ["application/json", "application/json; charset=utf-8", "Application/JSON"] {
        assert!(declares_json(&with(Some(kind))), "{kind}");
    }
    for kind in [
        None,
        Some("text/plain"),
        Some("application/x-www-form-urlencoded"),
        Some("application/jsonx"),
    ] {
        assert!(!declares_json(&with(kind)), "{kind:?}");
    }
}

#[test]
fn a_request_line_naming_another_host_is_refused() {
    let absolute = |uri: &str| {
        Request::builder()
            .uri(uri)
            .header(header::HOST, "127.0.0.1:4000")
            .body(Body::empty())
            .unwrap()
    };
    assert!(loopback_host(&absolute("http://127.0.0.1:4000/t/"), 4000));
    assert!(!loopback_host(&absolute("http://evil.example/t/"), 4000));
    assert!(!loopback_host(&request(Some("localhost.:4000")), 4000));
}
