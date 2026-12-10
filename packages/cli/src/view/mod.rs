//! `projections view`: the agent viewer. One page on loopback that a coding
//! agent drives and a person watches (see `docs/design/agent-viewer.md`).
//!
//! The server is a thin listener in front of the CLI service
//! ([`crate::service::Service`]): every path starts with a random session
//! token, requests whose `Host` isn't loopback are refused, and only the
//! service's read routes and extraction jobs are forwarded. The server owns the
//! view state ([`state::ViewState`]) of each of its viewers: the default one
//! and those an agent names ([`named`]), each its own page
//! (`TOKEN/?viewer=NAME`). Pages long-poll their viewer's state
//! (`TOKEN/view/state`), report the person's selection, mode and what they
//! present (`TOKEN/view/report`), and switch it to the projection the person
//! picks from the title (`TOKEN/view/choose`). Agents drive it through
//! `TOKEN/control/…`, which answer as the view tools do, and only to a request
//! that also carries the viewer's control key ([`CONTROL_KEY_SCHEME`]): the URL
//! lets a page show the viewer, not drive it.

pub mod address;
pub mod client;
pub mod documents;
mod guard;
mod named;
mod pages;
pub mod registry;
mod routes;
mod seen;
mod show;
pub mod state;
pub mod surface;
mod tasks;
pub mod theme;

pub use named::{DEFAULT_VIEWER, viewer_name};
pub use surface::Views;

use std::{
    net::{Ipv4Addr, SocketAddr},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use anyhow::{Context as _, Result};
use axum::{Router, body::to_bytes, http::Method};
use rand::RngCore;
use serde_json::Value;

use address::Address;
use tokio::sync::watch;

use crate::service::Service;
use named::{NamedView, NamedViews};
use pages::control_state;
use show::show;
use state::{Chooser, ViewState};

/// The page's policy: the Inspector's, except that the page may be framed by the
/// sources `frame_ancestors` lists ([`frame_ancestors`]), and that it admits
/// renderer documents the page opens itself.
///
/// A browser that won't load a renderer's URL into its sandboxed frame (Claude
/// Code's Preview pane refuses loopback requests from opaque origins) gets the
/// renderer's document from the page as a Blob document in the same frame. A
/// Blob document inherits this policy on top of its own, so this policy allows
/// what the renderer policy does: `blob:` frames, scripts by this response's
/// `nonce` (the page stamps it on a renderer document's scripts, and on its
/// own script, where its code reads it), `data:` fonts and media, and `blob:`
/// workers and media. The renderer's own policy, from its document, still
/// forbids requests and frames.
pub fn viewer_csp(nonce: &str, frame_ancestors: &str) -> String {
    format!(
        "default-src 'self'; script-src 'self' 'nonce-{nonce}' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self'; frame-src 'self' blob: http://localhost:* http://127.0.0.1:*; frame-ancestors {frame_ancestors}; base-uri 'self'"
    )
}

/// Who may frame the viewer's page, unless more are asked for ([`FRAME_ANCESTORS_VARIABLE`]): the page itself, and
/// pages served on loopback (an agent harness's preview on `localhost`). An app that shows the page in a web view of its
/// own (a browser tab, the GitHub Copilot app's canvas) doesn't frame it, so needs nothing here. A web page elsewhere
/// that learned the link can't show the page inside its own, to dress it up or steer the person's clicks.
pub const DEFAULT_FRAME_ANCESTORS: &str = "'self' http://127.0.0.1:* http://localhost:*";

/// The environment variable that lets more pages frame the viewer's page: CSP `frame-ancestors` sources, separated by
/// spaces (`vscode-webview: https://preview.example`), added to [`DEFAULT_FRAME_ANCESTORS`]. A desktop host that frames
/// the page in a document of its own sets it for the processes that start the viewer. As in any CSP, `*` admits every
/// web page but no custom scheme (name `vscode-webview:` itself), and a bare scheme (`https:`) admits every page with
/// that scheme.
pub const FRAME_ANCESTORS_VARIABLE: &str = "PROJECTIONS_VIEW_FRAME_ANCESTORS";

/// The page's `frame-ancestors` sources: [`DEFAULT_FRAME_ANCESTORS`] and those `extra` lists (the value of
/// [`FRAME_ANCESTORS_VARIABLE`]). An extra source that isn't one is refused rather than dropped, since it would
/// otherwise change the rest of the policy, or leave an embedder wondering why its frame stays blank.
pub fn frame_ancestors(extra: Option<&str>) -> Result<String> {
    let mut sources = DEFAULT_FRAME_ANCESTORS.to_owned();
    for source in extra.unwrap_or_default().split_ascii_whitespace() {
        anyhow::ensure!(
            frame_source(source),
            "{FRAME_ANCESTORS_VARIABLE} lists {source:?}, which isn't a frame-ancestors source: name schemes (app:), origins (https://host:port) or *, separated by spaces"
        );
        sources.push(' ');
        sources.push_str(source);
    }
    Ok(sources)
}

/// The page's `frame-ancestors` sources, with those [`FRAME_ANCESTORS_VARIABLE`] adds in this process's environment.
pub fn frame_ancestors_from_environment() -> Result<String> {
    frame_ancestors(std::env::var(FRAME_ANCESTORS_VARIABLE).ok().as_deref())
}

/// Whether `source` is a `frame-ancestors` source as CSP writes one: `'self'`, `'none'`, `*`, a scheme (`app:`), or a
/// host with an optional scheme, port and path (`https://*.example.com:8443/pane`). Anything else (a `;` that would
/// end the directive, a port that isn't one) is a source the browser would ignore, leaving an embedder's frame blank.
fn frame_source(source: &str) -> bool {
    if matches!(source, "'self'" | "'none'" | "*") {
        return true;
    }
    let (scheme, rest) = match source.split_once("://") {
        Some((scheme, rest)) => (Some(scheme), rest),
        None => match source.strip_suffix(':') {
            Some(scheme) => return csp_scheme(scheme),
            None => (None, source),
        },
    };
    if scheme.is_some_and(|scheme| !csp_scheme(scheme)) {
        return false;
    }
    let (authority, path) = rest.find('/').map_or((rest, ""), |slash| rest.split_at(slash));
    let (host, port) = authority
        .split_once(':')
        .map_or((authority, None), |(host, port)| (host, Some(port)));
    csp_host(host)
        && port.is_none_or(|port| port == "*" || (!port.is_empty() && port.bytes().all(|byte| byte.is_ascii_digit())))
        && path
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"/-._~%!$&()*+=@".contains(&byte))
}

/// A CSP scheme: a letter, then letters, digits, `+`, `-` or `.`.
fn csp_scheme(scheme: &str) -> bool {
    scheme.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
        && scheme
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'-' | b'.'))
}

/// A CSP host: `*`, or dot-separated labels of letters, digits and `-`, the first of which may be `*`.
fn csp_host(host: &str) -> bool {
    let host = host.strip_prefix("*.").unwrap_or(host);
    host == "*"
        || (!host.is_empty()
            && host
                .split('.')
                .all(|label| !label.is_empty() && label.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')))
}

/// A fresh script nonce for one page response: 128 random bits, as hex.
pub(crate) fn script_nonce() -> String {
    let mut bytes = [0u8; 16];
    rand::rng().fill_bytes(&mut bytes);
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}
/// How a request to `TOKEN/control/…` carries the viewer's control key: `Authorization: Bearer KEY`. The key is a
/// second secret, new each time a viewer starts and never in its URL, so the link a page, a browser's history or an
/// embedder holds shows the viewer but can't drive it; only the viewer's record (owner-only, in the per-user cache)
/// gives it, to the CLI processes that drive it. A web page can't send the header to another origin without a CORS
/// preflight, which the viewer never grants.
pub const CONTROL_KEY_SCHEME: &str = "Bearer";
const MAX_RESPONSE_BYTES: usize = crate::artifact::MAX_RESPONSE_BYTES;
/// How long a stopping viewer lets its open requests finish: a page's event streams never do on their own.
const SHUTDOWN_GRACE: Duration = Duration::from_secs(2);

pub struct ViewerOptions {
    /// 0 for any free port.
    pub port: u16,
    /// Stop after this long with no page and no control call.
    pub idle: Option<Duration>,
    /// The revision whose definition extracts every side; the working tree's by default.
    pub definition_revision: Option<String>,
    /// The session token, to keep the project's URL for a while (see [`address`]); a new random one by default.
    pub token: Option<String>,
    /// Who may frame its page ([`frame_ancestors`]); [`DEFAULT_FRAME_ANCESTORS`] by default.
    pub frame_ancestors: Option<String>,
}

/// Where a viewer that starts listens.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Port {
    /// The port the person asked for (`--port`), refused when it is taken; 0 for any free one.
    Exactly(u16),
    /// The project's kept port (see [`address`]), else any free one.
    Kept,
}

/// How [`start_kept`] starts a viewer.
pub struct Start {
    pub port: Port,
    /// The address of a viewer this one replaces (one started with --trust replacing one without), tried first.
    pub replacing: Option<(u16, String)>,
    pub idle: Option<Duration>,
    pub definition_revision: Option<String>,
}

/// Starts a viewer for the project of the repository at `root` at its kept address, so a restarted viewer serves the
/// URL the last one did: its port unless that is taken (or another is asked for), and, at that port, its token while
/// that may be reused ([`address::token_for`]). Keeps the address it started at.
pub fn start_kept(service: Arc<Service>, root: &Path, start: Start) -> Result<Viewer> {
    let kept = address::read(root);
    let replacing = start.replacing.as_ref().map(|(port, token)| (*port, token.as_str()));
    let now = address::now();
    let frame_ancestors = frame_ancestors_from_environment()?;
    // The token depends on the port it binds (see `address::token_for`): it is chosen for each port tried.
    let start_at = |service: Arc<Service>, port: u16| -> Result<(Viewer, String, u64)> {
        let (token, issued) = address::token_for(kept.as_ref(), replacing, port, now);
        let viewer = Viewer::start(
            service,
            ViewerOptions {
                port,
                idle: start.idle,
                definition_revision: start.definition_revision.clone(),
                token: Some(token.clone()),
                frame_ancestors: Some(frame_ancestors.clone()),
            },
        )?;
        Ok((viewer, token, issued))
    };
    let (viewer, token, issued) = match start.port {
        Port::Exactly(port) if port != 0 => start_at(service, port)
            .with_context(|| format!("Port {port} is taken: stop what uses it, or pass another --port (or none, for any free one)"))?,
        Port::Exactly(_) => start_at(service, 0)?,
        Port::Kept => {
            let mut ports: Vec<u16> = start
                .replacing
                .iter()
                .map(|(port, _)| *port)
                .chain(kept.iter().map(|kept| kept.port))
                .collect();
            ports.retain(|port| *port != 0);
            ports.dedup();
            // The kept port may have been taken meanwhile: then the viewer has a new one, and keeps that.
            let started = ports.into_iter().find_map(|port| start_at(service.clone(), port).ok());
            match started {
                Some(started) => started,
                None => start_at(service, 0)?,
            }
        }
    };
    let address = Address {
        port: viewer.port(),
        token,
        issued,
    };
    if let Err(error) = address::write(root, &address) {
        eprintln!("projections: the viewer's address isn't kept, so it changes when it restarts: {error:#}");
    }
    Ok(viewer)
}

struct Shared {
    service: Arc<Service>,
    token: String,
    /// The key its control endpoints need (see [`CONTROL_KEY_SCHEME`]).
    control: String,
    /// Who may frame its page: the `frame-ancestors` sources of its policy ([`viewer_csp`]).
    frame_ancestors: String,
    port: u16,
    /// This server's own random name: a page that reconnects to another server at the same URL (one started with
    /// --trust replacing it) loads afresh, rather than keep what it learned from the last one.
    instance: String,
    /// Its viewers, by name: the default one, and those an agent named.
    views: NamedViews,
    activity: Mutex<Instant>,
    closing: watch::Sender<bool>,
    /// Bumped whenever a viewer shows another projection, so the renderer build tracker follows every viewer's.
    shown: watch::Sender<u64>,
    /// What it saw of pages that never counted as open.
    seen: seen::Seen,
}

impl Shared {
    fn touch(&self) {
        *self.activity.lock().unwrap_or_else(|e| e.into_inner()) = Instant::now();
    }

    /// The open pages of every viewer.
    fn pages(&self) -> usize {
        self.views.all().iter().map(|view| view.pages()).sum()
    }

    /// The viewer an input's `viewer` names, the default one without it.
    fn view(&self, input: &Value) -> Result<Arc<NamedView>, String> {
        self.views.get(input["viewer"].as_str())
    }
}

/// A running viewer.
pub struct Viewer {
    shared: Arc<Shared>,
    url: String,
    server: Option<tokio::task::JoinHandle<()>>,
}

impl Viewer {
    /// Serves the viewer for `service` on loopback, from within a Tokio runtime.
    pub fn start(service: Arc<Service>, options: ViewerOptions) -> Result<Self> {
        let listener = std::net::TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, options.port)))
            .with_context(|| format!("Cannot listen on 127.0.0.1:{}", options.port))?;
        listener.set_nonblocking(true)?;
        let listener = tokio::net::TcpListener::from_std(listener)?;
        let port = listener.local_addr()?.port();
        let token = options.token.clone().unwrap_or_else(address::new_token);
        let mut instance = [0u8; 8];
        rand::rng().fill_bytes(&mut instance);
        let shared = Arc::new(Shared {
            service,
            token: token.clone(),
            control: address::new_token(),
            frame_ancestors: options
                .frame_ancestors
                .clone()
                .unwrap_or_else(|| DEFAULT_FRAME_ANCESTORS.to_owned()),
            port,
            instance: instance.iter().map(|byte| format!("{byte:02x}")).collect(),
            views: NamedViews::new(options.definition_revision.clone()),
            activity: Mutex::new(Instant::now()),
            closing: watch::Sender::new(false),
            shown: watch::Sender::new(0),
            seen: seen::Seen::default(),
        });
        let router = Router::new().fallback(routes::route).with_state(shared.clone());
        let mut closing = shared.closing.subscribe();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, router)
                .with_graceful_shutdown(async move {
                    let _ = closing.wait_for(|closing| *closing).await;
                })
                .await;
        });
        tasks::track_builds(&shared);
        tasks::rebuild_on_save(&shared);
        if let Some(idle) = options.idle {
            tasks::stop_when_idle(&shared, idle);
        }
        Ok(Self {
            url: format!("http://127.0.0.1:{port}/{token}/"),
            shared,
            server: Some(server),
        })
    }

    /// The page's URL, with its token.
    pub fn url(&self) -> &str {
        &self.url
    }

    /// The key its control endpoints need, for its record (see [`CONTROL_KEY_SCHEME`]).
    pub fn control_key(&self) -> &str {
        &self.shared.control
    }

    /// The port it listens on.
    pub fn port(&self) -> u16 {
        self.shared.port
    }

    /// The repository it shows.
    pub fn repository(&self) -> PathBuf {
        self.shared.service.repository().to_path_buf()
    }

    /// The default viewer's state.
    pub fn state(&self) -> ViewState {
        self.shared.views.default_view().state.borrow().clone()
    }

    /// Shows a projection in the viewer the input names, as `open_projection` asks; returns the new state.
    pub async fn show(&self, input: &Value) -> Result<ViewState, String> {
        let view = self.shared.view(input)?;
        show(&self.shared, &view, input, Chooser::Agent).await
    }

    /// Waits until it is asked to stop (when idle, by `control/stop`, or on [`Viewer::close`]) or its server ends.
    pub async fn stopped(&mut self) {
        let mut closing = self.shared.closing.subscribe();
        let ended = match &mut self.server {
            Some(server) => tokio::select! {
                _ = closing.wait_for(|closing| *closing) => false,
                _ = server => true,
            },
            None => false,
        };
        if ended {
            self.server = None;
        }
    }

    /// Whether it has been asked to stop.
    pub fn closing(&self) -> bool {
        *self.shared.closing.borrow()
    }

    /// Stops it: open requests get a moment to finish, then the server ends, so the port is free when this returns.
    pub async fn close(mut self) {
        stop(&self.shared);
        if let Some(builds) = self.shared.service.renderer_builds() {
            for projection in shown_projections(&self.shared) {
                builds.stop(&projection);
            }
        }
        if let Some(mut server) = self.server.take()
            && tokio::time::timeout(SHUTDOWN_GRACE, &mut server).await.is_err()
        {
            server.abort();
            let _ = server.await;
        }
    }
}

/// The server's URL, with its token: the default viewer's page.
fn url(shared: &Shared) -> String {
    format!("http://127.0.0.1:{}/{}/", shared.port, shared.token)
}

/// A viewer's page: the server's URL, and the viewer's name unless it is the default one.
fn view_url(shared: &Shared, view: &NamedView) -> String {
    if view.is_default() {
        url(shared)
    } else {
        format!("{}?viewer={}", url(shared), view.name)
    }
}

/// The projections the viewers show, each once.
fn shown_projections(shared: &Shared) -> Vec<String> {
    let mut projections: Vec<String> = shared.views.all().iter().filter_map(|view| view.live_projection()).collect();
    projections.sort();
    projections.dedup();
    projections
}

/// Stops the server, whether or not its shutdown is being awaited yet.
fn stop(shared: &Shared) {
    shared.closing.send_replace(true);
}

/// A service route's JSON answer, or the message it refused with.
async fn get(service: &Service, path: &str) -> Result<Value, String> {
    let response = service.call(Method::GET, path, None).await.map_err(|error| format!("{error:#}"))?;
    let status = response.status();
    let bytes = to_bytes(response.into_body(), MAX_RESPONSE_BYTES)
        .await
        .map_err(|_| "The Projections service's answer is too large".to_owned())?;
    let body: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    if status.is_success() {
        Ok(body)
    } else {
        Err(body["diagnostics"][0]["message"]
            .as_str()
            .map(str::to_owned)
            .unwrap_or_else(|| format!("The Projections service refused ({status})")))
    }
}

#[cfg(test)]
mod tests;
