//! `migrate`: moving flat projections into their folders (see [`crate::migrate`]).

use std::{
    io::{self, Write},
    path::Path,
};

use anyhow::Result;
use clap::Args;

use super::output;
use crate::{help_text, runtime::Runner};

#[derive(Args)]
#[command(long_about = help_text::from_markdown(include_str!("help/migrate.long-about.md")))]
pub struct Migrate {
    /// Print what would move, changing nothing
    #[arg(long)]
    pub dry_run: bool,
    /// Print the result as JSON
    #[arg(long)]
    pub json: bool,
}

pub fn migrate(directory: &Path, args: Migrate) -> Result<()> {
    let runner = Runner::at_checkout(directory.to_path_buf(), false);
    // Outside a Git repository, files are renamed rather than moved with git mv.
    let (root, git) = match runner.repository_root() {
        Ok(root) => (root, Some(&runner)),
        Err(_) => (runner.repo.clone(), None),
    };
    let plan = crate::migrate::plan(&root)?;
    let written = !args.dry_run && !plan.projections.is_empty();
    if written {
        crate::migrate::apply(&root, &plan, git)?;
    }
    if args.json {
        output(&plan.json(written), None, 16 * 1024 * 1024)
    } else {
        io::stdout().lock().write_all(plan.text(written).as_bytes())?;
        Ok(())
    }
}
