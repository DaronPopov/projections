//! Offline viewer controlled by a parent through inherited pipes.

use std::{
    io::{self, Write},
    path::Path,
    sync::Arc,
};

use anyhow::{Result, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};

use super::{Viewer, ViewerOptions};
use crate::{assets, service};

const MAX_REQUEST_BYTES: u64 = 16384;

#[derive(Deserialize)]
#[serde(tag = "operation", rename_all = "snake_case", deny_unknown_fields)]
enum Request {
    Show {
        viewer: String,
        document: String,
    },
    Remove {
        viewer: String,
    },
    Canvas {
        viewer: String,
        revision: u64,
        structural_generation: u64,
        selection: Option<String>,
        notes: Vec<Note>,
    },
    Inspect {
        viewer: String,
    },
    Stop,
}

#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct Note {
    text: String,
    author: String,
    resolved: bool,
}

pub async fn managed(directory: &Path) -> Result<()> {
    let assets = assets::inspector_assets()?;
    let root = directory.canonicalize()?;
    let service = Arc::new(service::Service::new(service::InspectorOptions::offline(root, Value::Null, None, assets.path.clone())).await?);
    let viewer = Viewer::start(
        service.clone(),
        ViewerOptions {
            managed: true,
            port: 0,
            idle: None,
            definition_revision: None,
            token: None,
        },
    )?;
    let result = serve(&viewer).await;
    viewer.close().await;
    service.close().await;
    result
}

async fn serve(viewer: &Viewer) -> Result<()> {
    send(&json!({"version": 1, "url": viewer.url()}))?;
    let mut input = BufReader::new(tokio::io::stdin());
    loop {
        let mut line = String::new();
        if (&mut input).take(MAX_REQUEST_BYTES).read_line(&mut line).await? == 0 {
            return Ok(());
        }
        ensure!(line.ends_with('\n'), "Incomplete or oversized managed viewer request");
        match serde_json::from_str::<Request>(&line) {
            Ok(Request::Stop) => return Ok(()),
            Ok(Request::Remove { viewer: name }) => {
                let response = match viewer.shared.views.remove(&name) {
                    Ok(()) => json!({"ok": true}),
                    Err(error) => json!({"error": error}),
                };
                send(&response)?;
            }
            Ok(Request::Inspect { viewer: name }) => {
                let answer = match viewer.shared.views.existing(Some(&name)) {
                    Ok(view) => {
                        let state = view.state.borrow();
                        json!({"ok": true, "selection": state.selection, "human": state.reported_by.is_some(), "structural_generation": state.canvas.as_ref().and_then(|canvas| canvas["structuralGeneration"].as_u64())})
                    }
                    Err(error) => json!({"error": error}),
                };
                send(&answer)?;
            }
            Ok(Request::Canvas {
                viewer: name,
                revision,
                structural_generation,
                selection,
                notes,
            }) => {
                let answer = match viewer.shared.views.existing(Some(&name)) {
                    Ok(view)
                        if notes.len() <= 8
                            && selection.as_ref().is_none_or(|id| id.len() <= 256)
                            && notes.iter().all(|note| note.text.len() <= 512 && note.author.len() <= 64) =>
                    {
                        let canvas = json!({"revision": revision, "structuralGeneration": structural_generation, "notes": notes});
                        view.state.send_if_modified(|state| {
                            if state.canvas.as_ref() == Some(&canvas) && state.selection == selection {
                                return false;
                            }
                            state.canvas = Some(canvas);
                            state.selection = selection;
                            state.reported_by = None;
                            state.generation += 1;
                            true
                        });
                        json!({"ok": true})
                    }
                    Ok(_) => json!({"error": "Invalid managed canvas limits"}),
                    Err(error) => json!({"error": error}),
                };
                send(&answer)?;
            }
            Ok(Request::Show { viewer: name, document }) => {
                let response = match viewer.show(&json!({"viewer": name, "document": document})).await {
                    Ok(_) => json!({"ok": true}),
                    Err(error) => json!({"error": error.chars().take(1024).collect::<String>()}),
                };
                send(&response)?;
            }
            Err(_) => send(&json!({"error": "Invalid managed viewer request"}))?,
        }
    }
}

fn send(value: &Value) -> Result<()> {
    let mut output = io::stdout().lock();
    serde_json::to_writer(&mut output, value)?;
    output.write_all(b"\n")?;
    output.flush()?;
    Ok(())
}
