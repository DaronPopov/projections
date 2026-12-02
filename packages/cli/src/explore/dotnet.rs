//! .NET proposals name a real project: `dotnet-public-api` once per `.csproj`, and `dotnet-di` once per application
//! (`Program.cs` or `Startup.cs`) whose directory holds exactly one `.csproj`, each with `inputs.project` set to it,
//! rather than once with the template's placeholder project, which no repository has.

use serde_json::Value;

/// The candidates of the .NET extractor `descriptor`, from the detected files `matched` (pattern, file) among
/// `files`; `None` for any other extractor.
pub(super) fn candidates(descriptor: &Value, matched: &[(&str, &String)], files: &[String], authored: &[&Value]) -> Option<Vec<Value>> {
    let projects: Vec<(&str, &String)> = match descriptor["id"].as_str()? {
        "dotnet-public-api" => matched.to_vec(),
        "dotnet-di" => {
            let mut seen = std::collections::BTreeSet::new();
            matched
                .iter()
                .filter_map(|(pattern, file)| Some((*pattern, project_beside(file, files)?)))
                .filter(|(_, project)| seen.insert(*project))
                .collect()
        }
        _ => return None,
    };
    Some(super::per_file(descriptor, "project", &projects, authored))
}

/// The one `.csproj` in `file`'s directory, if there is exactly one.
fn project_beside<'a>(file: &str, files: &'a [String]) -> Option<&'a String> {
    let directory = file.rsplit_once('/').map_or("", |(directory, _)| directory);
    let mut projects = files.iter().filter(|candidate| {
        candidate.ends_with(".csproj") && candidate.rsplit_once('/').map_or("", |(directory, _)| directory) == directory
    });
    let project = projects.next()?;
    projects.next().is_none().then_some(project)
}

#[cfg(test)]
mod tests {
    use super::candidates;
    use serde_json::json;

    fn descriptor(id: &str) -> serde_json::Value {
        json!({"id": id, "title": id, "template": {"id": id, "extractor": id, "renderer": "api", "inputs": {"project": "src/App/App.csproj"}}})
    }

    #[test]
    fn dotnet_proposals_name_the_projects_the_repository_has() {
        let files: Vec<String> = [
            "src/Api/Api.csproj",
            "src/Api/Program.cs",
            "tools/Stub/Program.cs",
            "src/Lib/Lib.csproj",
            "src/Api/Startup.cs",
        ]
        .map(str::to_owned)
        .to_vec();
        let matched = |names: &[usize]| names.iter().map(|index| ("**/*", &files[*index])).collect::<Vec<_>>();
        let api = candidates(&descriptor("dotnet-public-api"), &matched(&[0, 3]), &files, &[]).unwrap();
        let projects: Vec<_> = api
            .iter()
            .map(|candidate| candidate["definition"]["inputs"]["project"].clone())
            .collect();
        assert_eq!(projects, [json!("src/Api/Api.csproj"), json!("src/Lib/Lib.csproj")]);
        // An application without a project beside it (a stub, or an F# one) proposes nothing.
        let di = candidates(&descriptor("dotnet-di"), &matched(&[1, 2, 4]), &files, &[]).unwrap();
        assert_eq!(di.len(), 1);
        assert_eq!(di[0]["definition"]["inputs"]["project"], "src/Api/Api.csproj");
        assert_eq!(di[0]["id"], "dotnet-di-api");
        assert!(candidates(&descriptor("prisma-schema"), &[], &files, &[]).is_none());
        // Projects sharing a name each get their own ID.
        let files: Vec<String> = ["a/App.csproj", "b/App.csproj", "c/App.csproj"].map(str::to_owned).to_vec();
        let same: Vec<_> = files.iter().map(|file| ("**/*.csproj", file)).collect();
        let ids: Vec<_> = candidates(&descriptor("dotnet-public-api"), &same, &files, &[])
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
}
