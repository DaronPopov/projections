//! Running processes under supervision: extractors, containers, Git and
//! prepare steps, with their output bounded and their process trees stopped.

use std::{
    collections::BTreeMap,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Arc, Mutex, atomic::Ordering, mpsc},
    thread,
    time::{Duration, Instant},
};

use anyhow::{Context, Result, anyhow, ensure};

use super::{ProcessOutput, Runner};
use crate::supervision::Group;

/// How long one Git command may run.
pub(super) const GIT_TIMEOUT_MS: u64 = 30_000;

/// How much of a process's stderr is kept in memory: its end, as a tool says
/// why it failed last. The rest goes to the run's log, when it has one.
const STDERR_TAIL: usize = 1024 * 1024;

/// What a process may write: up to `stdout` bytes on stdout, counting on past
/// that to `drain` bytes to say how much it wrote, and stderr of any length,
/// its end kept and all of it written to `log`, if any, once it's longer.
pub(super) struct Bounds<'a> {
    pub(super) stdout: usize,
    pub(super) drain: usize,
    pub(super) log: Option<&'a Path>,
}

impl Bounds<'_> {
    /// At most `stdout` bytes on stdout, and no log.
    fn stdout(stdout: usize) -> Self {
        Self {
            stdout,
            drain: stdout,
            log: None,
        }
    }
}

impl Runner {
    pub fn run_argv(
        &self,
        argv: &[String],
        cwd: &Path,
        input: Option<&str>,
        timeout_ms: u64,
        environment: &BTreeMap<String, String>,
    ) -> Result<ProcessOutput> {
        self.run_bounded(argv, cwd, input, timeout_ms, environment, &Bounds::stdout(8 * 1024 * 1024))
    }

    /// [`Runner::run_argv`] within `bounds`.
    pub(super) fn run_bounded(
        &self,
        argv: &[String],
        cwd: &Path,
        input: Option<&str>,
        timeout_ms: u64,
        environment: &BTreeMap<String, String>,
        bounds: &Bounds<'_>,
    ) -> Result<ProcessOutput> {
        let output = match self.run_within(argv, cwd, input.map(str::as_bytes), timeout_ms, environment, bounds) {
            Ok(output) => output,
            Err(error) => {
                if let Some(output) = error.downcast_ref::<ProcessFailure>() {
                    self.record_output(
                        self.current.lock().expect("revision lock")["ref"].as_str().unwrap_or(""),
                        &String::from_utf8_lossy(&output.stdout),
                        &String::from_utf8_lossy(&output.stderr),
                    );
                }
                return Err(error);
            }
        };
        let stderr = String::from_utf8_lossy(&output.1).into_owned();
        let stdout = match String::from_utf8(output.0) {
            Ok(stdout) => stdout,
            Err(error) => {
                self.record_output(
                    self.current.lock().expect("revision lock")["ref"].as_str().unwrap_or(""),
                    &String::from_utf8_lossy(error.as_bytes()),
                    &stderr,
                );
                return Err(error).context("Extractor stdout is not UTF-8");
            }
        };
        Ok(ProcessOutput { stdout, stderr })
    }

    fn run_bytes(
        &self,
        argv: &[String],
        cwd: &Path,
        input: Option<&[u8]>,
        timeout_ms: u64,
        environment: &BTreeMap<String, String>,
        maximum: usize,
    ) -> Result<(Vec<u8>, Vec<u8>)> {
        self.run_within(argv, cwd, input, timeout_ms, environment, &Bounds::stdout(maximum))
    }

    fn run_within(
        &self,
        argv: &[String],
        cwd: &Path,
        input: Option<&[u8]>,
        timeout_ms: u64,
        environment: &BTreeMap<String, String>,
        bounds: &Bounds<'_>,
    ) -> Result<(Vec<u8>, Vec<u8>)> {
        self.check_cancelled()?;
        ensure!(
            (1..=super::MAX_TIMEOUT_MS).contains(&timeout_ms),
            "Timeout must be 1-{} ms",
            super::MAX_TIMEOUT_MS
        );
        ensure!(
            !argv.is_empty() && !argv[0].is_empty() && argv.iter().all(|part| !part.contains('\0')),
            "Invalid executable argv"
        );
        // A bare `python3` or `python` runs this machine's Python 3, whatever its launcher is called.
        let argv = &crate::python::launch(argv, environment)?;
        let mut group = Group::new()?;
        let mut command = Command::new(&argv[0]);
        command
            .args(&argv[1..])
            .current_dir(cwd)
            .env_clear()
            .envs(environment)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        group.prepare(&mut command);
        let mut spawned = command.spawn().map_err(|error| super::StartFailure {
            program: argv[0].clone(),
            error,
        })?;
        group.adopt(&mut spawned)?;
        let mut child = ChildGuard(spawned, false, group);
        let mut stdin = child.0.stdin.take().context("Missing child stdin")?;
        let input = input.unwrap_or_default().to_vec();
        let writer = thread::spawn(move || -> std::io::Result<()> { stdin.write_all(&input) });
        let stdout = child.0.stdout.take().context("Missing child stdout")?;
        let stderr = child.0.stderr.take().context("Missing child stderr")?;
        let (sender, receiver) = mpsc::channel();
        let stdout = super::output::read_bounded(Box::new(stdout), bounds.stdout, bounds.drain, sender);
        let stderr = super::output::read_tail(Box::new(stderr), STDERR_TAIL, bounds.log.map(Path::to_path_buf));
        let start = Instant::now();
        let mut failure = None;
        let mut timed_out = false;
        let status = loop {
            if let Ok(message) = receiver.try_recv() {
                failure = Some(anyhow!(message));
            }
            if self.cancel.load(Ordering::SeqCst) {
                failure = Some(anyhow!("Operation was cancelled"));
            }
            if start.elapsed() > Duration::from_millis(timeout_ms) {
                failure = Some(anyhow!("{} timed out after {timeout_ms} ms", program_name(argv)));
                timed_out = true;
            }
            if let Some(status) = child.0.try_wait()? {
                break status;
            }
            if failure.is_some() && !child.1 {
                stop_child_group(&mut child)?;
                child.1 = true;
            }
            thread::sleep(Duration::from_millis(5));
        };
        if !child.1 {
            stop_child_group(&mut child)?;
            child.1 = true;
        }
        child.2.drain()?;
        let (output, output_failure, overflow) = stdout.join().map_err(|_| anyhow!("Output reader panicked"))?;
        let diagnostic = stderr.join().map_err(|_| anyhow!("Diagnostic reader panicked"))?;
        if let Some(message) = output_failure {
            failure.get_or_insert(anyhow!(message));
        }
        if let Err(error) = writer.join().map_err(|_| anyhow!("Input writer panicked"))?
            && error.kind() != std::io::ErrorKind::BrokenPipe
        {
            failure.get_or_insert(anyhow!(error));
        }
        if !status.success() {
            failure.get_or_insert(anyhow!("{} exited with {status}", program_name(argv)));
        }
        if let Some(error) = failure {
            return Err(ProcessFailure {
                program: argv[0].clone(),
                message: format!("{error:#}"),
                stdout: output,
                stderr: diagnostic,
                timed_out,
                overflow,
            }
            .into());
        }
        Ok((output, diagnostic))
    }

    pub fn git(&self, root: &Path, args: &[&str], input: Option<&[u8]>, maximum: usize) -> Result<Vec<u8>> {
        self.git_with(root, args, input, maximum, &[])
    }

    /// Runs `argv` without a shell in `cwd` with exactly `environment`, under
    /// the same supervision as an extractor (its whole process tree is stopped
    /// on timeout or cancellation), writing stdout and stderr to `log` (the
    /// first `log_limit` bytes; the rest is counted, not kept). For long
    /// commands whose output isn't data, such as an environment's prepare steps.
    pub fn run_logged(
        &self,
        argv: &[String],
        cwd: &Path,
        environment: &BTreeMap<String, String>,
        timeout: Duration,
        log: &Path,
        log_limit: u64,
    ) -> Result<std::process::ExitStatus> {
        self.check_cancelled()?;
        ensure!(
            !argv.is_empty() && !argv[0].is_empty() && argv.iter().all(|part| !part.contains('\0')),
            "Invalid argv"
        );
        let file = Arc::new(Mutex::new((fs::File::create(log)?, 0u64)));
        // A bare `python3` or `python` runs this machine's Python 3, whatever its launcher is called.
        let argv = &crate::python::launch(argv, environment)?;
        let mut group = Group::new()?;
        let mut command = Command::new(&argv[0]);
        command
            .args(&argv[1..])
            .current_dir(cwd)
            .env_clear()
            .envs(environment)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        group.prepare(&mut command);
        let mut spawned = command.spawn().map_err(|error| super::StartFailure {
            program: argv[0].clone(),
            error,
        })?;
        group.adopt(&mut spawned)?;
        let mut child = ChildGuard(spawned, false, group);
        let copy = |mut pipe: Box<dyn Read + Send>, file: Arc<Mutex<(fs::File, u64)>>| {
            thread::spawn(move || {
                let mut buffer = [0; 8192];
                while let Ok(count) = pipe.read(&mut buffer) {
                    if count == 0 {
                        break;
                    }
                    let mut guard = file.lock().expect("log lock");
                    let (log, written) = &mut *guard;
                    let keep = (log_limit.saturating_sub(*written) as usize).min(count);
                    if keep > 0 {
                        let _ = log.write_all(&buffer[..keep]);
                    }
                    if keep < count && *written <= log_limit {
                        let _ = log.write_all(b"\n[log truncated]\n");
                    }
                    *written += count as u64;
                }
            })
        };
        let stdout = copy(Box::new(child.0.stdout.take().context("Missing child stdout")?), file.clone());
        let stderr = copy(Box::new(child.0.stderr.take().context("Missing child stderr")?), file.clone());
        let start = Instant::now();
        let mut failure = None;
        let status = loop {
            if self.cancel.load(Ordering::SeqCst) {
                failure = Some(anyhow!("Operation was cancelled"));
            }
            if start.elapsed() > timeout {
                failure = Some(anyhow!("Timed out after {} s", timeout.as_secs()));
            }
            if let Some(status) = child.0.try_wait()? {
                break status;
            }
            if failure.is_some() && !child.1 {
                stop_child_group(&mut child)?;
                child.1 = true;
            }
            thread::sleep(Duration::from_millis(20));
        };
        if !child.1 {
            stop_child_group(&mut child)?;
            child.1 = true;
        }
        child.2.drain()?;
        let _ = stdout.join();
        let _ = stderr.join();
        match failure {
            Some(error) => Err(error),
            None => Ok(status),
        }
    }

    /// [`Runner::git`] with extra environment variables, such as `GIT_INDEX_FILE`.
    pub fn git_with(&self, root: &Path, args: &[&str], input: Option<&[u8]>, maximum: usize, extra: &[(&str, &str)]) -> Result<Vec<u8>> {
        self.git_supervised(root, args, input, maximum, extra, GIT_TIMEOUT_MS)
    }

    /// [`Runner::git`] that may run for `timeout_ms` rather than [`GIT_TIMEOUT_MS`], such as a fetch.
    pub(super) fn git_within(&self, root: &Path, args: &[&str], input: Option<&[u8]>, maximum: usize, timeout_ms: u64) -> Result<Vec<u8>> {
        self.git_supervised(root, args, input, maximum, &[], timeout_ms)
    }

    fn git_supervised(
        &self,
        root: &Path,
        args: &[&str],
        input: Option<&[u8]>,
        maximum: usize,
        extra: &[(&str, &str)],
        timeout_ms: u64,
    ) -> Result<Vec<u8>> {
        let mut environment = self.environment(&[])?;
        Self::add_git_installation(&mut environment);
        for (name, value) in extra {
            environment.insert((*name).into(), (*value).into());
        }
        for (name, value) in [
            ("GIT_CONFIG_NOSYSTEM", "1"),
            ("GIT_CONFIG_GLOBAL", "/dev/null"),
            ("GIT_NO_REPLACE_OBJECTS", "1"),
            ("GIT_OPTIONAL_LOCKS", "0"),
            ("GIT_TERMINAL_PROMPT", "0"),
            ("GIT_ATTR_NOSYSTEM", "1"),
        ] {
            environment.insert(name.into(), value.into());
        }
        let mut argv = vec![
            "git".into(),
            "--no-pager".into(),
            "-c".into(),
            "core.fsmonitor=false".into(),
            "-c".into(),
            "core.hooksPath=/dev/null".into(),
        ];
        argv.extend(args.iter().map(|part| (*part).to_owned()));
        self.run_bytes(&argv, root, input, timeout_ms, &environment, maximum)
            .map(|(output, _)| output)
            .map_err(|mut error| {
                if let Some(failure) = error.downcast_mut::<ProcessFailure>().filter(|failure| failure.timed_out) {
                    failure.message = self.git_timeout(args, timeout_ms);
                }
                error
            })
    }

    pub fn git_text(&self, root: &Path, args: &[&str]) -> Result<String> {
        Ok(String::from_utf8(self.git(root, args, None, 16 * 1024 * 1024)?)?.trim().to_owned())
    }
}

/// The executable `program` resolves to on `PATH`, if any.
pub fn which(program: &str) -> Option<PathBuf> {
    which_in(program, &std::env::var_os("PATH")?)
}

/// The executable `program` resolves to on the search path `path`, if any.
pub fn which_in(program: &str, path: &std::ffi::OsStr) -> Option<PathBuf> {
    std::env::split_paths(path).find_map(|directory| {
        let candidate = directory.join(program);
        if candidate.is_file() {
            return Some(candidate);
        }
        #[cfg(windows)]
        for extension in ["exe", "cmd", "bat"] {
            let candidate = directory.join(format!("{program}.{extension}"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
        None
    })
}

/// A process that failed: what went wrong, and what it wrote.
#[derive(Debug)]
pub struct ProcessFailure {
    pub(super) program: String,
    pub(super) message: String,
    pub(super) stdout: Vec<u8>,
    pub(super) stderr: Vec<u8>,
    /// Whether it was stopped for running past its timeout.
    pub(super) timed_out: bool,
    /// When it wrote more to stdout than it may, how much it wrote, if no more
    /// than the runner counted.
    pub(super) overflow: Option<Option<u64>>,
}

impl ProcessFailure {
    /// A process `program` stopped at its timeout, for tests.
    #[cfg(test)]
    pub(crate) fn timeout(program: &str) -> Self {
        Self {
            program: program.to_owned(),
            message: format!("{program} timed out"),
            stdout: Vec::new(),
            stderr: Vec::new(),
            timed_out: true,
            overflow: None,
        }
    }
    /// Whether the process was Git, which the runner runs itself, rather
    /// than an extractor or tool a definition named.
    pub fn is_git(&self) -> bool {
        Path::new(&self.program).file_stem().is_some_and(|stem| stem == "git")
    }
    /// What went wrong, for example `node exited with exit status: 1`.
    pub fn message(&self) -> &str {
        &self.message
    }
    /// Whether it was stopped for running past its timeout.
    pub fn timed_out(&self) -> bool {
        self.timed_out
    }
    /// The process's stderr, as text.
    pub fn stderr(&self) -> String {
        String::from_utf8_lossy(&self.stderr).into_owned()
    }

    /// The process's stderr in at most about `maximum` bytes: all of it, or its
    /// start (where the runner names the log holding all of it, and a built-in
    /// extractor puts its error) and its end (where a tool says why it failed),
    /// each cut at a line.
    pub fn stderr_shown(&self, maximum: usize) -> String {
        let stderr = self.stderr();
        if stderr.len() <= maximum {
            return stderr;
        }
        let half = maximum / 2;
        let mut head = half;
        while !stderr.is_char_boundary(head) {
            head -= 1;
        }
        let head = stderr[..head].rfind('\n').map_or(&stderr[..head], |newline| &stderr[..=newline]);
        let mut tail = stderr.len() - half;
        while !stderr.is_char_boundary(tail) {
            tail += 1;
        }
        let tail = &stderr[tail..];
        let tail = tail
            .split_once('\n')
            .filter(|(_, rest)| !rest.is_empty())
            .map_or(tail, |(_, rest)| rest);
        format!("{head}[…]\n{tail}")
    }

    /// A process `program` that exited (or timed out) with `message`, having written `stderr`.
    #[cfg(test)]
    pub(crate) fn exited(program: &str, message: &str, stderr: &str, timed_out: bool) -> Self {
        Self {
            program: program.into(),
            message: message.into(),
            stdout: Vec::new(),
            stderr: stderr.as_bytes().to_vec(),
            timed_out,
            overflow: None,
        }
    }
}
impl std::fmt::Display for ProcessFailure {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        if String::from_utf8_lossy(&self.stderr).trim().is_empty() {
            return write!(formatter, "{}", self.message);
        }
        write!(formatter, "{}: {}", self.message, self.stderr_shown(4096))
    }
}
impl std::error::Error for ProcessFailure {}

struct ChildGuard(std::process::Child, bool, Group);
impl Drop for ChildGuard {
    fn drop(&mut self) {
        if !self.1
            && let Err(error) = stop_child_group(self)
        {
            eprintln!("projections: child cleanup failed: {error:#}");
        }
        if let Err(error) = self.0.wait() {
            eprintln!("projections: child reap failed: {error}");
        }
    }
}

fn stop_child_group(child: &mut ChildGuard) -> Result<()> {
    child.2.stop(&mut child.0)
}

/// How a failure names a process: a built-in extractor by its ID, anything else
/// by its file name, never by the absolute path it ran from.
fn program_name(argv: &[String]) -> String {
    if argv.get(1).map(String::as_str) == Some(crate::extractors::ENTRYPOINT)
        && let Some(id) = argv.get(2)
    {
        return format!("Extractor {id}");
    }
    Path::new(&argv[0])
        .file_name()
        .map_or_else(|| argv[0].clone(), |name| name.to_string_lossy().into_owned())
}
