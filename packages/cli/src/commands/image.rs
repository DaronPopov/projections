//! The image options of `show` and `compare` (`--png`, `--frames` and how they draw), and drawing a document with
//! its real renderer in a headless browser; and `--html`, the document as one self-contained interactive page.

use std::{
    path::{Path, PathBuf},
    sync::{Arc, atomic::AtomicBool},
    time::Duration,
};

use anyhow::{Context, Result, ensure};
use clap::{Args, ValueEnum};
use serde_json::{Value, json};

use crate::{
    assets, browser, html_export,
    runtime::{DefinitionSource, Runner},
    snapshot,
};

#[derive(Clone, Copy, ValueEnum)]
pub enum Theme {
    Light,
    Dark,
}

#[derive(Clone, Copy, ValueEnum)]
pub enum Side {
    Before,
    After,
}

#[derive(Clone, Copy, ValueEnum)]
pub enum ImageMode {
    /// One frame at a transition progress (--progress)
    Animated,
    /// The before and after revisions in two panes
    SideBySide,
    /// One frame with the renderer's own static comparison
    Diff,
}

#[derive(Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum ImageFrame {
    /// One rounded card with a hairline border holding the renderer's content, its legend and the summary bar, transparent outside its corners; the image is as tall as the card, which hugs the content up to --height (without it, as tall as the content needs, up to 4096 CSS and 8192 device pixels); see --width for its width
    Card,
    /// The renderer's content alone, edge to edge, without the legend or the summary bar
    None,
}

#[derive(Clone, Copy, ValueEnum)]
pub enum FocusOn {
    /// A comparison's changed items and the relationships between them; in the Changes scope, with the items next to them, not the rest of the scope's context
    Changes,
    /// Everything
    All,
}

impl Png {
    /// The viewport width: `--width`, else the narrowest a fitted snapshot is.
    fn width(&self) -> u32 {
        self.width.unwrap_or(snapshot::NARROWEST)
    }

    /// The viewport height: `--height`, else 800.
    fn height(&self) -> u32 {
        self.height.unwrap_or(800)
    }

    /// Whether it writes anything with the document's renderer: an image, frames or a page.
    pub fn draws(&self) -> bool {
        self.png.is_some() || self.frames.is_some() || self.html.is_some()
    }

    /// The focus `--focus`, `--entity` and `--fit` ask for.
    pub fn focus(&self) -> snapshot::Focus {
        snapshot::Focus {
            on: self.focus.map(|on| match on {
                FocusOn::Changes => snapshot::FocusOn::Changes,
                FocusOn::All => snapshot::FocusOn::All,
            }),
            entity: self.entity.clone(),
            fit: self.fit,
        }
    }
}

#[derive(Args)]
#[command(next_help_heading = "Image", group(clap::ArgGroup::new("image").args(["png", "frames"])))]
pub struct Png {
    /// Also draw it with its real renderer in a headless browser, to a new PNG FILE
    #[arg(long, value_name = "FILE", conflicts_with = "frames")]
    pub png: Option<PathBuf>,
    /// Also write it to a new self-contained HTML FILE that presents it with its real renderer, interactively, from file:// with no server or network. The image options don't apply to it
    #[arg(long, value_name = "FILE")]
    pub html: Option<PathBuf>,
    /// Comparisons: also draw the animated playback as the viewer loops it back and forth at 1× speed, from the start of its hold at the before end, as PNG frames in the new directory DIR with frames.json, which lists each frame's file, progress, direction and duration; a hold is one frame
    #[arg(long, value_name = "DIR", conflicts_with_all = ["progress", "side"])]
    pub frames: Option<PathBuf>,
    /// Frames a second that --frames samples playback at
    #[arg(long, value_name = "FPS", default_value_t = 12.0, requires = "frames")]
    pub fps: f64,
    #[arg(long, value_enum, default_value = "light", requires = "image")]
    pub theme: Theme,
    /// How the image frames the renderer's content
    #[arg(long, value_enum, default_value = "card", requires = "image")]
    pub frame: ImageFrame,
    /// Fill outside the card's rounded corners with this #rgb or #rrggbb COLOR instead of transparency, for formats without alpha such as GIF
    #[arg(long, value_name = "COLOR", value_parser = snapshot::matte, requires = "image")]
    pub matte: Option<String>,
    /// Viewport width in CSS pixels [default: 1280; with --frame card, content 1280 cuts off is drawn as wide as it is, up to 4000 CSS and 8192 device pixels, wider content scaled down to fit, with a warning when its text may be too small to read]; a given width is kept, with a warning when it cuts the content off
    #[arg(long, requires = "image")]
    pub width: Option<u32>,
    /// Viewport height in CSS pixels [default: 800]; with --frame card, the most the image is: --png crops it to the card, which hugs the renderer's content. Without it, a card grows to fit content that is taller, or that its renderer cuts off at its top or bottom, up to 4096 CSS and 8192 device pixels; with it, a warning says when that is cut off
    #[arg(long, requires = "image")]
    pub height: Option<u32>,
    /// Device pixels per CSS pixel; 2 for high-density displays
    #[arg(long, default_value_t = 1.0, requires = "image")]
    pub scale: f64,
    /// Comparisons: the transition's progress, 0 (before) to 1 (after, the default)
    #[arg(long, value_name = "0..1", requires = "image")]
    pub progress: Option<f64>,
    /// Comparisons: how to present them [default: the renderer's default, its diff when it has one; animated with --progress]
    #[arg(long, value_enum, requires = "image")]
    pub mode: Option<ImageMode>,
    /// Open the image on a comparison's changes or on everything [default: the renderer's choice; a diff opens on its changes when they don't all fit]
    #[arg(long, value_enum, value_name = "WHAT", requires = "image")]
    pub focus: Option<FocusOn>,
    /// Open the image on one item, by its ID, centred with what it connects to (an unchanged item the Changes scope
    /// leaves out opens on every item, as `--focus all`)
    #[arg(long, value_name = "ID", requires = "image")]
    pub entity: Option<String>,
    /// Fit what the image opens on whole, even when its text is drawn smaller than the renderer would open at
    #[arg(long, requires = "image")]
    pub fit: bool,
    /// Comparisons: draw one side alone, with the renderer of the definition that explained the comparison
    #[arg(long, value_enum, requires = "image", conflicts_with_all = ["mode", "progress"])]
    pub side: Option<Side>,
    /// Chrome, Chromium or Edge executable. Default: PROJECTIONS_BROWSER, else found on PATH or in its usual install location
    #[arg(long, value_name = "PATH", requires = "image")]
    pub browser: Option<PathBuf>,
    /// Run the browser without its sandbox, which Chrome needs to start as root (in a container, say). Custom renderers
    /// from the repository then run without the browser's process isolation. Default: off, unless
    /// PROJECTIONS_BROWSER_NO_SANDBOX is 1
    #[arg(long, requires = "image")]
    pub browser_no_sandbox: bool,
    /// Seconds the renderer may take to finish painting; a PNG out of time is still saved, showing what it had drawn by
    /// then, and the command warns that it does and fails [default: 60, and more for large extractions]
    #[arg(long, value_name = "SECONDS", requires = "image")]
    pub timeout: Option<u64>,
}

/// The revision whose definition supplies the renderer an image or page draws with, when it isn't the document's own:
/// the working tree's when the command fell back to its definition, else the one `--definition-revision` names (the
/// document records only the revisions it extracted), as a commit, since the renderer is read from a commit or the
/// working tree, not a symbolic ref.
pub(super) fn renderer_revision(runner: &Runner, named: Option<&str>, working_tree: bool) -> Result<Option<String>> {
    Ok(match named {
        _ if working_tree => Some("working-tree".to_owned()),
        Some("working-tree") => Some("working-tree".to_owned()),
        Some(reference) => Some(runner.resolve(&runner.repository_root()?, reference)?),
        None => None,
    })
}

/// Draws `document` with its renderer into the new PNG `png.png`.
/// What drawing saved: a complete capture (or nothing, without --png), or an image the renderer ran out of time on
/// (`Snapshot::incomplete`), which the command saves and then fails for (`Drawn::outcome`), once its own output is out.
#[must_use]
pub(super) enum Drawn {
    Complete,
    Incomplete(PathBuf),
}

impl Drawn {
    /// The command's result for what it drew: an incomplete image fails it, so a script or CI job never takes the
    /// image for a complete capture.
    pub(super) fn outcome(self) -> Result<()> {
        match self {
            Drawn::Complete => Ok(()),
            Drawn::Incomplete(path) => Err(super::Reported(format!(
                "{} is not a complete capture: the renderer did not finish painting in time",
                path.display()
            ))
            .into()),
        }
    }
}

/// Writes an image to `path`, saying it did, and that it is incomplete when it isn't a `complete` capture.
pub(super) fn save(path: &Path, png: &[u8], complete: bool) -> Result<Drawn> {
    crate::create_file(path, png)?;
    if complete {
        eprintln!("Wrote {}", path.display());
        return Ok(Drawn::Complete);
    }
    eprintln!("Wrote {} (incomplete)", path.display());
    Ok(Drawn::Incomplete(path.to_path_buf()))
}

pub(super) async fn draw(png: &Png, document: Value, runner: &Runner, source: DefinitionSource, cancel: Arc<AtomicBool>) -> Result<Drawn> {
    draw_with(png, document, runner, source, None, None, cancel).await
}

/// Draws `document`, with the renderer of `definition_revision` when given.
pub(super) async fn draw_with(
    png: &Png,
    document: Value,
    runner: &Runner,
    source: DefinitionSource,
    definition_revision: Option<String>,
    renderer_bundle: Option<PathBuf>,
    cancel: Arc<AtomicBool>,
) -> Result<Drawn> {
    let override_revision = definition_revision;
    if let Some(path) = &png.html {
        export_html(
            path,
            html_export::Request {
                document: document.clone(),
                repo: runner.repo.clone(),
                trust: runner.trust,
                definition: source,
                definition_revision: override_revision.clone(),
                renderer_bundle: renderer_bundle.clone(),
            },
        )?;
    }
    if png.png.is_none() && png.frames.is_none() {
        return Ok(Drawn::Complete);
    }
    let timeout = png.timeout.map_or_else(|| snapshot::paint_timeout(&document), Duration::from_secs);
    check_drawing(png, document["format"] == "projections.comparison")?;
    let (document, definition_revision) = match png.side {
        Some(side) => snapshot::side(&document, matches!(side, Side::After), source)?,
        None => (document, None),
    };
    let definition_revision = override_revision.or(definition_revision);
    // Kept until drawing ends: embedded assets are extracted to a temporary directory this owns.
    let inspector = assets::inspector_assets()?;
    let request = snapshot::Request {
        document,
        definition_revision,
        renderer_bundle,
        repo: runner.repo.clone(),
        trust: runner.trust,
        definition: source,
        assets: inspector.path.clone(),
        mode: png.mode.map(|mode| match mode {
            ImageMode::Animated => snapshot::Mode::Animated,
            ImageMode::SideBySide => snapshot::Mode::SideBySide,
            ImageMode::Diff => snapshot::Mode::Diff,
        }),
        progress: png.progress,
        focus: png.focus(),
        theme: match png.theme {
            Theme::Light => snapshot::Theme::Light,
            Theme::Dark => snapshot::Theme::Dark,
        },
        frame: match png.frame {
            ImageFrame::Card => snapshot::Frame::Card,
            ImageFrame::None => snapshot::Frame::None,
        },
        matte: png.matte.clone(),
        width: png.width(),
        height: png.height(),
        scale: png.scale,
        grow: png.height.is_none(),
        fit_width: png.width.is_none() && png.frame == ImageFrame::Card,
        browser: browser::find(png.browser.as_deref())?,
        transport: browser::Transport::default(),
        sandbox: browser::Sandbox::chosen(png.browser_no_sandbox),
        timeout,
        cancel,
    };
    if let Some(directory) = &png.frames {
        let recording = snapshot::record(request, 1000.0 / png.fps).await?;
        for notice in &recording.notices {
            eprintln!("projections: note: {notice}");
        }
        write_frames(directory, &recording.frames)?;
        eprintln!("Wrote {} frames to {}", recording.frames.len(), directory.display());
        return Ok(Drawn::Complete);
    }
    let path = png.png.as_ref().expect("an image output");
    let rendered = snapshot::render(request).await?;
    for notice in &rendered.notices {
        eprintln!("projections: note: {notice}");
    }
    for warning in rendered.warnings.iter().chain(&rendered.incomplete) {
        eprintln!("projections: warning: {warning}");
    }
    save(path, &rendered.png, rendered.incomplete.is_none())
}

/// Writes the HTML export of `request` to the new file `path`, saying how large it is.
fn export_html(path: &Path, request: html_export::Request) -> Result<()> {
    let (notices, bytes) = html_export::write(path, &request)?;
    for notice in &notices {
        eprintln!("projections: note: {notice}");
    }
    if bytes > html_export::LARGE_BYTES {
        eprintln!(
            "projections: warning: {} is {}, which a browser may be slow to open",
            path.display(),
            html_export::size(bytes)
        );
    }
    eprintln!("Wrote {} ({})", path.display(), html_export::size(bytes));
    Ok(())
}

/// Writes recorded frames into the new `directory`: `000.png`, `001.png` … and `frames.json`.
fn write_frames(directory: &Path, frames: &[snapshot::PlaybackFrame]) -> Result<()> {
    std::fs::create_dir(directory).with_context(|| format!("Cannot create {}", directory.display()))?;
    let width = frames.len().saturating_sub(1).to_string().len().max(3);
    let mut listed = Vec::with_capacity(frames.len());
    for (index, frame) in frames.iter().enumerate() {
        let file = format!("{index:0width$}.png");
        crate::create_file(&directory.join(&file), &frame.png)?;
        listed.push(json!({
            "file": file,
            "progress": frame.progress,
            "direction": frame.direction,
            "durationMs": (frame.duration_ms * 1000.0).round() / 1000.0,
        }));
    }
    let manifest = serde_json::to_vec_pretty(&json!({"frames": listed}))?;
    crate::create_file(&directory.join("frames.json"), &manifest)
}

/// Fails when the image options are out of range or don't apply.
fn check_drawing(png: &Png, comparison: bool) -> Result<()> {
    snapshot::validate_settings(
        png.width(),
        png.height(),
        png.scale,
        png.progress,
        Duration::from_secs(png.timeout.unwrap_or(60)),
    )?;
    ensure!(
        comparison || (png.mode.is_none() && png.progress.is_none() && png.side.is_none() && png.frames.is_none()),
        "--mode, --progress, --side and --frames apply to comparisons"
    );
    ensure!(
        png.frames.is_none() || matches!(png.mode, None | Some(ImageMode::Animated)),
        "--frames draws the animated playback, not --mode side-by-side or diff"
    );
    ensure!(
        png.fps.is_finite() && (1.0..=60.0).contains(&png.fps),
        "--fps must be between 1 and 60"
    );
    ensure!(
        comparison || !matches!(png.focus, Some(FocusOn::Changes)),
        "--focus changes applies to comparisons"
    );
    ensure!(
        png.matte.is_none() || png.frame == ImageFrame::Card,
        "--matte fills the corners of --frame card"
    );
    Ok(())
}

/// Fails before any extraction when `--png` can't be written or drawn.
/// `comparison` is unknown for a saved document until it is read.
pub(super) fn ready_to_draw(png: &Png, comparison: Option<bool>) -> Result<()> {
    if let Some(path) = &png.html {
        ensure!(
            std::fs::symlink_metadata(path).is_err(),
            "{} already exists; --html never overwrites files",
            path.display()
        );
        ensure!(
            png.png.as_ref() != Some(path) && png.frames.as_ref() != Some(path),
            "--html and the image need different paths"
        );
    }
    if let Some(path) = png.png.as_ref().or(png.frames.as_ref()) {
        if let Some(comparison) = comparison {
            check_drawing(png, comparison)?;
        }
        ensure!(
            std::fs::symlink_metadata(path).is_err(),
            "{} already exists; images never overwrite files",
            path.display()
        );
        browser::find(png.browser.as_deref())?;
    }
    Ok(())
}
