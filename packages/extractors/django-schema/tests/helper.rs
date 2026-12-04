use std::path::Path;
use std::process::Command;

#[test]
fn helper_is_valid_python_without_importing_django_or_running_target_code() {
    let helper = Path::new(env!("CARGO_MANIFEST_DIR")).join("helper");
    let output = Command::new("python3")
        .args([
            "-c",
            "import sys; from pathlib import Path\n\
             for p in sorted(Path(sys.argv[1]).glob('*.py')): compile(p.read_text(), str(p), 'exec')",
        ])
        .arg(&helper)
        .env_clear()
        .env("PATH", std::env::var_os("PATH").unwrap_or_default())
        .output()
        .expect("Python 3 is required to check the Django helper");
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
}

#[test]
fn callable_defaults_are_named_by_their_import_path_without_being_called() {
    let helper = Path::new(env!("CARGO_MANIFEST_DIR")).join("helper");
    let output = Command::new("python3")
        .args([
            "-c",
            "import datetime, sys, uuid\n\
             sys.path.insert(0, sys.argv[1])\n\
             from projections_django_values import serialize\n\
             assert serialize(datetime.date.today) == {'callable': 'datetime.date.today'}, serialize(datetime.date.today)\n\
             assert serialize(datetime.datetime.now) == {'callable': 'datetime.datetime.now'}\n\
             assert serialize(uuid.uuid4) == {'callable': 'uuid.uuid4'}\n\
             try:\n    serialize(lambda: None)\nexcept TypeError as error:\n    assert '<lambda>' in str(error), error\n\
             else:\n    raise AssertionError('a lambda has no import path')",
        ])
        .arg(&helper)
        .env_clear()
        .env("PATH", std::env::var_os("PATH").unwrap_or_default())
        .env("PYTHONDONTWRITEBYTECODE", "1")
        .output()
        .expect("Python 3 is required to check the Django helper");
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
}
