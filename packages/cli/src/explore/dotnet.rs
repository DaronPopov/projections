//! .NET proposals name a real project: `dotnet-public-api` once per `.csproj`; `dotnet-di` once per application
//! (`Program.cs` or `Startup.cs`) whose directory holds exactly one `.csproj` and that the extractor can run (see
//! [`dotnet_di_can_run`]); and `efcore-schema` once per project `dotnet ef` would start a `DbContext` from (see
//! [`contexts`]). Each sets `inputs.project` to it, rather than proposing the template's placeholder project, which no
//! repository has.

use serde_json::Value;
use std::io::Read as _;
use std::path::Path;

mod configuration;
mod contexts;

/// The most of one file read for evidence of a host.
const MAX_FILE: u64 = 1024 * 1024;

/// Path segment words that mark a project as a test, fuzzing harness or benchmark: such a program exercises other
/// code rather than composing an application, even when it has a `Program.cs`.
const HARNESSES: [&str; 11] = [
    "test",
    "tests",
    "unittests",
    "integrationtests",
    "functionaltests",
    "fuzz",
    "fuzzer",
    "fuzzers",
    "fuzzing",
    "benchmark",
    "benchmarks",
];

/// What an entry point that builds a .NET generic host, web host or service collection says.
const HOST_SOURCE: [&str; 7] = [
    "HostBuilder",
    "Host.Create",
    "WebApplication",
    "WebHost",
    "ServiceCollection",
    "ConfigureServices",
    "UseStartup",
];

/// What a project that builds a host references: the web or worker SDK, or the hosting packages.
const HOST_PROJECT: [&str; 4] = [
    "Microsoft.NET.Sdk.Web",
    "Microsoft.NET.Sdk.Worker",
    "Microsoft.Extensions.Hosting",
    "Microsoft.AspNetCore",
];

/// What a program that runs only in the browser's WebAssembly runtime says: its project's SDK or runtime identifier,
/// or the host its `Program.cs` builds. Its host builder throws `PlatformNotSupportedException` outside the browser.
const BROWSER_ONLY: [&str; 4] = [
    "Microsoft.NET.Sdk.BlazorWebAssembly",
    "Microsoft.NET.Sdk.WebAssembly",
    "browser-wasm",
    "WebAssemblyHostBuilder",
];

/// The entry points of an application `dotnet-di` is detected by (its descriptor's `detects`), beside its project.
const ENTRY_POINTS: [&str; 2] = ["Program.cs", "Startup.cs"];

/// The candidates of the .NET extractor `descriptor`, from the detected files `matched` (pattern, file) among
/// `files` in the project at `root`; `None` for any other extractor.
pub(super) fn candidates(
    root: &Path,
    descriptor: &Value,
    matched: &[(&str, &String)],
    files: &[String],
    authored: &[&Value],
) -> Option<Vec<Value>> {
    let mut seen = std::collections::BTreeSet::new();
    let projects: Vec<(&str, &String)> = match descriptor["id"].as_str()? {
        "dotnet-public-api" => matched.to_vec(),
        "dotnet-di" => matched
            .iter()
            .filter_map(|(pattern, file)| Some((*pattern, file, project_beside(file, files)?)))
            .filter(|(_, file, project)| dotnet_di_can_run(root, file, project))
            .map(|(pattern, _, project)| (pattern, project))
            .filter(|(_, project)| seen.insert(*project))
            .collect(),
        "efcore-schema" => return Some(contexts::candidates(root, descriptor, matched, files, authored)),
        _ => return None,
    };
    let mut found = super::per_file(descriptor, "project", &projects, authored);
    // Each reads its project's directory, which a sweep's pre-signal counts the changes to.
    for candidate in &mut found {
        let file = candidate["basis"]["file"].as_str().unwrap_or_default().to_owned();
        let project = directory(&file).to_owned();
        candidate["basis"]["project"] = serde_json::json!(project);
        // The configuration it requires just to build its host, with placeholders, reviewed in the definition.
        if descriptor["id"] == "dotnet-di" {
            let required = configuration::required(root, &file, files);
            if !required.is_empty() {
                candidate["definition"]["inputs"]["appConfiguration"] = serde_json::json!(required);
            }
        }
    }
    Some(found)
}

/// The directory of a repository-relative path; `""` at the top.
fn directory(file: &str) -> &str {
    file.rsplit_once('/').map_or("", |(directory, _)| directory)
}

/// The one `.csproj` in `directory`: `Err` when there are several, `Ok(None)` when there is none.
fn project_in<'a>(directory: &str, files: &'a [String]) -> Result<Option<&'a String>, ()> {
    let mut projects = files
        .iter()
        .filter(|candidate| candidate.ends_with(".csproj") && self::directory(candidate) == directory);
    match (projects.next(), projects.next()) {
        (Some(_), Some(_)) => Err(()),
        (project, _) => Ok(project),
    }
}

/// The one `.csproj` in `file`'s directory, if there is exactly one.
fn project_beside<'a>(file: &str, files: &'a [String]) -> Option<&'a String> {
    project_in(directory(file), files).ok().flatten()
}

/// The project `file` belongs to: the one `.csproj` in the nearest directory above it that has any, unless that
/// directory has several.
fn project_above<'a>(file: &str, files: &'a [String]) -> Option<&'a String> {
    let mut current = directory(file);
    loop {
        if let Some(project) = project_in(current, files).ok()? {
            return Some(project);
        }
        if current.is_empty() {
            return None;
        }
        current = directory(current);
    }
}

/// Whether a project is a test, fuzzing harness or benchmark, by the words of its directories and name.
fn harness(project: &str) -> bool {
    let project = project.strip_suffix(".csproj").unwrap_or(project);
    project
        .split(['/', '.', '-', '_'])
        .flat_map(words)
        .any(|word| HARNESSES.contains(&word.to_ascii_lowercase().as_str()))
}

/// The words of a PascalCase or camelCase name: `ApiTests` is `Api` and `Tests`, `HTTPFuzz` is `HTTP` and `Fuzz`.
fn words(name: &str) -> Vec<&str> {
    let characters: Vec<(usize, char)> = name.char_indices().collect();
    let mut words = vec![];
    let mut start = 0;
    for (index, &(at, character)) in characters.iter().enumerate().skip(1) {
        let previous = characters[index - 1].1;
        let next = characters.get(index + 1).map(|(_, next)| *next);
        let boundary = character.is_uppercase()
            && (previous.is_lowercase() || previous.is_ascii_digit() || (previous.is_uppercase() && next.is_some_and(char::is_lowercase)));
        if boundary {
            words.push(&name[start..at]);
            start = at;
        }
    }
    words.push(&name[start..]);
    words
}

/// The rule for proposing `dotnet-di` for the entry point `file` of `project`: whether it is an application the
/// extractor can run on the host to capture its services. It composes one (`builds_host`), it isn't a harness that
/// exercises other code (`harness`), and it doesn't run only in the browser (`browser_only`), where its host can't start.
fn dotnet_di_can_run(root: &Path, file: &str, project: &str) -> bool {
    !harness(project) && builds_host(root, file, project) && !browser_only(root, project)
}

/// Whether the entry point `file` builds a host or service collection, or its `project` references what one needs
/// (both relative to the project in the repository at `root`).
fn builds_host(root: &Path, file: &str, project: &str) -> bool {
    says(root, file, &HOST_SOURCE) || says(root, project, &HOST_PROJECT)
}

/// Whether `project` runs only in the browser (`BROWSER_ONLY`), as a Blazor WebAssembly app does: by the project file,
/// or by any of its entry points (`ENTRY_POINTS`), whichever one matched, since an app with both is one program.
/// `dotnet-di` runs the program on the host, where it can't start.
fn browser_only(root: &Path, project: &str) -> bool {
    let directory = directory(project);
    says(root, project, &BROWSER_ONLY)
        || ENTRY_POINTS.iter().any(|name| {
            let file = if directory.is_empty() {
                (*name).to_owned()
            } else {
                format!("{directory}/{name}")
            };
            says(root, &file, &BROWSER_ONLY)
        })
}

/// Whether the file at `path` (relative to the project in the repository at `root`) holds any of `words`.
fn says(root: &Path, path: &str, words: &[&str]) -> bool {
    read(&crate::project::directory(root).join(path)).is_some_and(|text| words.iter().any(|word| text.contains(word)))
}

fn read(path: &Path) -> Option<String> {
    let mut text = String::new();
    std::fs::File::open(path).ok()?.take(MAX_FILE).read_to_string(&mut text).ok()?;
    Some(text)
}

#[cfg(test)]
mod tests {
    use super::candidates;
    use serde_json::json;

    pub(super) fn descriptor(id: &str) -> serde_json::Value {
        json!({"id": id, "title": id, "template": {"id": id, "extractor": id, "renderer": "api", "inputs": {"project": "src/App/App.csproj"}}})
    }

    /// A repository holding `files` (path, contents), and their paths.
    pub(super) fn repository(files: &[(&str, &str)]) -> (tempfile::TempDir, Vec<String>) {
        let root = tempfile::tempdir().unwrap();
        for (path, contents) in files {
            let file = root.path().join(path);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, contents).unwrap();
        }
        (root, files.iter().map(|(path, _)| (*path).to_owned()).collect())
    }

    pub(super) fn projects(candidates: &[serde_json::Value]) -> Vec<&str> {
        candidates
            .iter()
            .map(|candidate| candidate["definition"]["inputs"]["project"].as_str().unwrap())
            .collect()
    }

    #[test]
    fn dotnet_proposals_name_the_projects_the_repository_has() {
        let (root, files) = repository(&[
            ("src/Api/Api.csproj", "<Project Sdk=\"Microsoft.NET.Sdk.Web\" />"),
            ("src/Api/Program.cs", "var builder = WebApplication.CreateBuilder(args);"),
            ("tools/Stub/Program.cs", "Console.WriteLine();"),
            ("src/Lib/Lib.csproj", "<Project />"),
            (
                "src/Api/Startup.cs",
                "class Startup { void ConfigureServices(IServiceCollection services) {} }",
            ),
        ]);
        let matched = |names: &[usize]| names.iter().map(|index| ("**/*", &files[*index])).collect::<Vec<_>>();
        let api = candidates(root.path(), &descriptor("dotnet-public-api"), &matched(&[0, 3]), &files, &[]).unwrap();
        assert_eq!(projects(&api), ["src/Api/Api.csproj", "src/Lib/Lib.csproj"]);
        assert_eq!(api[0]["basis"]["project"], "src/Api");
        // An application without a project beside it (a stub, or an F# one) proposes nothing.
        let di = candidates(root.path(), &descriptor("dotnet-di"), &matched(&[1, 2, 4]), &files, &[]).unwrap();
        assert_eq!(di.len(), 1);
        assert_eq!(di[0]["definition"]["inputs"]["project"], "src/Api/Api.csproj");
        assert_eq!(di[0]["id"], "dotnet-di-api");
        assert!(candidates(root.path(), &descriptor("prisma-schema"), &[], &files, &[]).is_none());
        // Projects sharing a name each get their own ID.
        let files: Vec<String> = ["a/App.csproj", "b/App.csproj", "c/App.csproj"].map(str::to_owned).to_vec();
        let same: Vec<_> = files.iter().map(|file| ("**/*.csproj", file)).collect();
        let ids: Vec<_> = candidates(root.path(), &descriptor("dotnet-public-api"), &same, &files, &[])
            .unwrap()
            .iter()
            .map(|candidate| candidate["id"].as_str().unwrap().to_owned())
            .collect();
        assert_eq!(
            ids,
            [
                "dotnet-public-api-app",
                "dotnet-public-api-app-csproj",
                "dotnet-public-api-c-app-csproj"
            ]
        );
    }

    #[test]
    fn dotnet_di_proposes_placeholders_for_the_configuration_its_host_requires() {
        let (root, files) = repository(&[
            ("src/WebApp/WebApp.csproj", "<Project Sdk=\"Microsoft.NET.Sdk.Web\" />"),
            (
                "src/WebApp/Program.cs",
                "var builder = WebApplication.CreateBuilder(args);\nbuilder.AddApplicationServices();",
            ),
            (
                "src/WebApp/Extensions/Extensions.cs",
                "var identityUrl = configuration.GetRequiredValue(\"IdentityUrl\");\nvar callBackUrl = configuration.GetRequiredValue(\"CallBackUrl\");",
            ),
            ("src/WebApp/obj/Generated.cs", "configuration.GetRequiredValue(\"BuildOutput\");"),
            ("src/Other/Other.cs", "configuration.GetRequiredValue(\"ElsewhereUrl\");"),
            // A nested project is its own, and a host setting is the extractor's to supply.
            ("src/WebApp/Tools/Tools.csproj", "<Project />"),
            ("src/WebApp/Tools/Seed.cs", "configuration.GetRequiredValue(\"SeedUrl\");"),
            (
                "src/WebApp/Hosting.cs",
                "var environment = builder.Configuration[\"environment\"] ?? throw new X();",
            ),
        ]);
        let matched = vec![("**/Program.cs", &files[1])];
        let di = candidates(root.path(), &descriptor("dotnet-di"), &matched, &files, &[]).unwrap();
        assert_eq!(
            di[0]["definition"]["inputs"]["appConfiguration"],
            json!({"CallBackUrl": "http://localhost", "IdentityUrl": "http://localhost"})
        );
    }

    #[test]
    fn dotnet_di_is_proposed_only_for_applications_it_can_run() {
        let (root, files) = repository(&[
            // A worker whose project references hosting, though its Program.cs only calls into it.
            (
                "src/Worker/Worker.csproj",
                "<PackageReference Include=\"Microsoft.Extensions.Hosting\" />",
            ),
            ("src/Worker/Program.cs", "await App.Run(args);"),
            // A console tool that builds no host.
            ("src/Cli/Cli.csproj", "<Project Sdk=\"Microsoft.NET.Sdk\" />"),
            ("src/Cli/Program.cs", "Console.WriteLine(args[0]);"),
            // A SharpFuzz harness, and a benchmark and a test project that do build hosts: they exercise other code.
            ("fuzz/Api.Fuzz/Api.Fuzz.csproj", "<PackageReference Include=\"SharpFuzz\" />"),
            ("fuzz/Api.Fuzz/Program.cs", "Fuzzer.OutOfProcess.Run(stream => Parse(stream));"),
            (
                "perf/Api.Benchmarks/Api.Benchmarks.csproj",
                "<Project Sdk=\"Microsoft.NET.Sdk.Web\" />",
            ),
            ("perf/Api.Benchmarks/Program.cs", "Host.CreateDefaultBuilder(args);"),
            ("src/Api.Tests/Api.Tests.csproj", "<Project Sdk=\"Microsoft.NET.Sdk.Web\" />"),
            ("src/Api.Tests/Program.cs", "new ServiceCollection();"),
            // Words run together in PascalCase are words too.
            ("src/ApiTests/ApiTests.csproj", "<Project Sdk=\"Microsoft.NET.Sdk.Web\" />"),
            ("src/ApiTests/Program.cs", "new ServiceCollection();"),
            ("src/HTTPFuzz/HTTPFuzz.csproj", "<Project Sdk=\"Microsoft.NET.Sdk.Web\" />"),
            ("src/HTTPFuzz/Program.cs", "new ServiceCollection();"),
            // A word that merely contains one isn't one.
            ("src/Contest/Contest.csproj", "<Project Sdk=\"Microsoft.NET.Sdk.Web\" />"),
            ("src/Contest/Program.cs", "new ServiceCollection();"),
            // A Blazor WebAssembly app builds a host that runs only in the browser, by its SDK or by its host builder.
            (
                "src/BlazorAdmin/BlazorAdmin.csproj",
                "<Project Sdk=\"Microsoft.NET.Sdk.BlazorWebAssembly\" />",
            ),
            (
                "src/BlazorAdmin/Program.cs",
                "var builder = WebAssemblyHostBuilder.CreateDefault(args); builder.Services.AddScoped<Api>();",
            ),
            ("src/Client/Client.csproj", "<Project Sdk=\"Microsoft.NET.Sdk.Web\" />"),
            ("src/Client/Program.cs", "var builder = WebAssemblyHostBuilder.CreateDefault(args);"),
            // Its Startup.cs is one of the same program's entry points, though it alone says nothing of the browser.
            (
                "src/Client/Startup.cs",
                "class Startup { void ConfigureServices(IServiceCollection services) {} }",
            ),
        ]);
        let programs: Vec<_> = files
            .iter()
            .filter(|file| file.ends_with("Program.cs") || file.ends_with("Startup.cs"))
            .map(|file| ("**/*.cs", file))
            .collect();
        let di = candidates(root.path(), &descriptor("dotnet-di"), &programs, &files, &[]).unwrap();
        assert_eq!(projects(&di), ["src/Worker/Worker.csproj", "src/Contest/Contest.csproj"]);
    }
}
