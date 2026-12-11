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
fn managed_browser_cannot_reach_parent_controls() {
    use super::routes::managed_request;
    for path in ["/control/state", "/control/show", "/control/stop", "/control/tool/open_projection"] {
        for method in ["GET", "POST"] {
            let request = Request::builder().method(method).body(Body::empty()).unwrap();
            assert!(!managed_request(&request, path, 4000));
        }
    }
    let foreign = Request::builder()
        .method("POST")
        .header(header::ORIGIN, "https://example.invalid")
        .body(Body::empty())
        .unwrap();
    assert!(!managed_request(&foreign, "/view/report", 4000));
    let same_origin = Request::builder()
        .method("POST")
        .header(header::ORIGIN, "http://127.0.0.1:4000")
        .body(Body::empty())
        .unwrap();
    assert!(managed_request(&same_origin, "/view/report", 4000));
    assert!(!managed_request(&same_origin, "/view/choose", 4000));
    assert!(!managed_request(&same_origin, "/api/jobs", 4000));
}
