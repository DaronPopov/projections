use super::*;

#[test]
fn a_development_build_runs_inside_the_checkout_it_was_built_from() {
    let root = tempfile::tempdir().unwrap();
    // As checkout_for reports it: canonical, without Windows' \\?\ prefix.
    let root = projections_extractor_sdk::canonical(root.path()).unwrap();
    let cli = root.join("packages").join("cli");
    fs::create_dir_all(cli.join("dist")).unwrap();
    fs::create_dir_all(root.join("packages").join("sdk")).unwrap();
    let manifest = root.join("packages").join("sdk").join("package.json");
    fs::write(&manifest, r#"{"name":"@githubnext/projections-sdk"}"#).unwrap();
    let built = cli.join("dist").join("projections");
    assert_eq!(checkout_for(&built, &cli), Some(root.clone()));
    let cargo = root.join("target").join("release").join("projections");
    assert_eq!(checkout_for(&cargo, &cli), Some(root.clone()));
    // A copy elsewhere (a release install, an extension's bundled CLI) is not.
    let elsewhere = tempfile::tempdir().unwrap();
    assert_eq!(checkout_for(&elsewhere.path().join("projections"), &cli), None);
    // Nor is a checkout that no longer holds the package.
    fs::write(&manifest, r#"{"name":"something-else"}"#).unwrap();
    assert_eq!(checkout_for(&built, &cli), None);
}

#[cfg(unix)]
#[test]
fn file_specifiers_are_relative_beside_the_checkout_and_absolute_otherwise() {
    let tarball = Path::new("/work/projections/dist/dogfood/githubnext-projections-sdk.tgz");
    assert_eq!(
        file_specifier(Path::new("/work/site/.github/projections/flags/renderer"), tarball),
        "file:../../../../../projections/dist/dogfood/githubnext-projections-sdk.tgz"
    );
    assert_eq!(
        file_specifier(Path::new("/tmp/site/renderer"), tarball),
        "file:/work/projections/dist/dogfood/githubnext-projections-sdk.tgz"
    );
}

#[cfg(windows)]
#[test]
fn file_specifiers_hold_drive_paths_whichever_way_windows_spelled_them() {
    // A canonical path is verbatim (\\?\C:\...); the renderer package's directory usually isn't.
    let tarball = Path::new(r"\\?\C:\work\projections\dist\dogfood\githubnext-projections-sdk.tgz");
    assert_eq!(
        file_specifier(Path::new(r"C:\work\site\renderer"), tarball),
        "file:../../projections/dist/dogfood/githubnext-projections-sdk.tgz"
    );
    assert_eq!(
        file_specifier(Path::new(r"D:\site\renderer"), tarball),
        "file:C:/work/projections/dist/dogfood/githubnext-projections-sdk.tgz"
    );
}

#[test]
fn a_development_build_scaffolds_a_renderer_on_the_checkout_tarball() {
    let scaffold = |repository: &Path, checkout: &Path, id: &str| {
        init(Options {
            root: repository.to_path_buf(),
            id: Some(id.into()),
            title: None,
            extractor: Some(Extractor::Builtin("workspace-dependencies".into())),
            renderer: Some(Renderer::Custom),
            comparator: false,
            definition_directory: ".github/projections".into(),
            checkout: Some(checkout.to_path_buf()),
            skills: Default::default(),
        })
        .unwrap()
    };
    let manifest = |repository: &Path, id: &str| -> Value {
        serde_json::from_str(&fs::read_to_string(repository.join(format!(".github/projections/{id}/renderer/package.json"))).unwrap())
            .unwrap()
    };
    let repository = tempfile::tempdir().unwrap();
    let repository = repository.path();
    let checkout = tempfile::tempdir().unwrap();
    // Not packed yet: nothing to copy, so it refers to the checkout.
    let report = scaffold(repository, checkout.path(), "flags");
    let PackageSource::Checkout {
        tarball,
        specifier,
        vendored,
    } = &report.renderer_package
    else {
        panic!("{:?}", report.renderer_package)
    };
    assert_eq!(tarball, &checkout.path().join(CHECKOUT_TARBALL));
    assert!(!vendored);
    assert_eq!(manifest(repository, "flags")["dependencies"][RENDERER_PACKAGE], json!(specifier));
    assert!(specifier.starts_with("file:"), "{specifier}");
    assert!(specifier.ends_with(CHECKOUT_TARBALL), "{specifier}");
    assert!(manifest(repository, "flags").get("overrides").is_none());

    // Packed, outside the repository: the renderer package holds a copy, by a path relative to it, so it installs
    // from any clone.
    let packed = checkout.path().join(CHECKOUT_TARBALL);
    fs::create_dir_all(packed.parent().unwrap()).unwrap();
    fs::write(&packed, b"\x1f\x8b packed").unwrap();
    let report = scaffold(repository, checkout.path(), "copied");
    let PackageSource::Checkout { specifier, vendored, .. } = &report.renderer_package else {
        panic!("{:?}", report.renderer_package)
    };
    assert!(vendored);
    assert_eq!(specifier, "file:vendor/githubnext-projections-sdk.tgz");
    assert_eq!(manifest(repository, "copied")["dependencies"][RENDERER_PACKAGE], json!(specifier));
    let copy = ".github/projections/copied/renderer/vendor/githubnext-projections-sdk.tgz";
    assert_eq!(fs::read(repository.join(copy)).unwrap(), b"\x1f\x8b packed");
    assert!(report.created.iter().any(|path| path == copy), "{:?}", report.created);
    let package = repository.join(".github/projections/copied/renderer");
    assert_eq!(machine_specific_dependency(&package, repository, "copied/renderer"), None);

    // A checkout the repository holds is referred to where it is.
    let inner = repository.join("tools/projections");
    fs::create_dir_all(inner.join("dist/dogfood")).unwrap();
    fs::write(inner.join(CHECKOUT_TARBALL), b"packed").unwrap();
    let report = scaffold(repository, &inner, "inner");
    let PackageSource::Checkout { specifier, vendored, .. } = &report.renderer_package else {
        panic!("{:?}", report.renderer_package)
    };
    assert!(!vendored);
    assert_eq!(
        specifier,
        "file:../../../../tools/projections/dist/dogfood/githubnext-projections-sdk.tgz"
    );
    assert!(!repository.join(".github/projections/inner/renderer/vendor").exists());
}

#[test]
fn a_file_dependency_outside_the_repository_is_machine_specific() {
    let repository = tempfile::tempdir().unwrap();
    let root = repository.path();
    let package = root.join(".github/projections/flags/renderer");
    fs::create_dir_all(&package).unwrap();
    let depend = |field: &str, specifier: &str| {
        fs::write(
            package.join("package.json"),
            json!({field: {RENDERER_PACKAGE: specifier}}).to_string(),
        )
        .unwrap();
        machine_specific_dependency(&package, root, "flags/renderer")
    };
    let absolute = depend("dependencies", "file:/opt/projections/dist/dogfood/githubnext-projections-sdk.tgz").unwrap();
    assert!(
        absolute.starts_with("flags/renderer depends on @githubnext/projections-sdk at file:/opt/projections/dist/dogfood/githubnext-projections-sdk.tgz, an absolute path on this machine"),
        "{absolute}"
    );
    assert!(
        absolute.contains("npm install ./vendor/githubnext-projections-sdk.tgz"),
        "{absolute}"
    );
    assert!(depend("overrides", "file:C:/cache/githubnext-projections-sdk-0.3.3.tgz").is_some());
    let outside = depend(
        "devDependencies",
        "file:../../../../../projections/dist/dogfood/githubnext-projections-sdk.tgz",
    )
    .unwrap();
    assert!(outside.contains("a path outside the repository"), "{outside}");
    // Inside the repository, or not a file: path, it installs anywhere.
    assert_eq!(depend("dependencies", "file:vendor/githubnext-projections-sdk-0.3.3.tgz"), None);
    assert_eq!(
        depend("dependencies", "file:../../../../vendor/packs/githubnext-projections-sdk-0.3.3.tgz"),
        None
    );
    assert_eq!(depend("dependencies", &release_tarball("0.3.3")), None);
    // A portable dependency doesn't hide an override that isn't, and the fix drops the override npm would refuse.
    fs::write(
        package.join("package.json"),
        json!({
            "dependencies": {RENDERER_PACKAGE: "file:vendor/githubnext-projections-sdk-0.3.3.tgz"},
            "overrides": {RENDERER_PACKAGE: "file:/opt/packs/githubnext-projections-sdk-0.3.3.tgz"},
        })
        .to_string(),
    )
    .unwrap();
    let message = machine_specific_dependency(&package, root, "flags/renderer").unwrap();
    assert!(
        message.contains("at file:/opt/packs/githubnext-projections-sdk-0.3.3.tgz, an absolute path"),
        "{message}"
    );
    assert!(
        message.contains(
            "npm pkg delete \"overrides.@githubnext/projections-sdk\" && npm install ./vendor/githubnext-projections-sdk-0.3.3.tgz"
        ),
        "{message}"
    );
}

#[cfg(unix)]
#[test]
fn a_symlinked_tarball_is_vendored_under_the_name_it_was_found_by() {
    let repository = tempfile::tempdir().unwrap();
    let root = projections_extractor_sdk::canonical(repository.path()).unwrap();
    let cache = tempfile::tempdir().unwrap();
    let object = cache.path().join("sdk-cache-object.tgz");
    fs::write(&object, b"packed").unwrap();
    let link = cache.path().join("githubnext-projections-sdk-0.3.3.tgz");
    std::os::unix::fs::symlink(&object, &link).unwrap();
    let (specifier, copy) = local_tarball(&root, &root.join("renderer"), &link);
    assert_eq!(specifier, "file:vendor/githubnext-projections-sdk-0.3.3.tgz");
    assert_eq!(copy.unwrap().file_name().unwrap(), "githubnext-projections-sdk-0.3.3.tgz");
}

#[test]
fn a_release_build_scaffolds_a_renderer_on_its_release_tarball() {
    let repository = tempfile::tempdir().unwrap();
    let report = init(Options {
        root: repository.path().to_path_buf(),
        id: Some("flags".into()),
        title: None,
        extractor: Some(Extractor::Builtin("workspace-dependencies".into())),
        renderer: Some(Renderer::Custom),
        comparator: false,
        definition_directory: ".github/projections".into(),
        checkout: None,
        skills: Default::default(),
    })
    .unwrap();
    assert_eq!(report.renderer_package, PackageSource::Release);
    let manifest: Value =
        serde_json::from_str(&fs::read_to_string(repository.path().join(".github/projections/flags/renderer/package.json")).unwrap())
            .unwrap();
    let url = format!("https://github.com/githubnext/projections/releases/download/v{VERSION}/githubnext-projections-sdk-{VERSION}.tgz");
    assert_eq!(manifest["dependencies"][RENDERER_PACKAGE], json!(url));
    assert_eq!(release_tarball(VERSION), url);
    assert!(manifest.get("overrides").is_none());
    let package = repository.path().join(".github/projections/flags/renderer");
    assert_eq!(renderer_package_version(&package).as_deref(), Some(VERSION));
    assert_eq!(version_mismatch(&package, "renderer"), None);
}

#[test]
fn a_renderer_package_version_comes_from_its_install_else_its_dependency() {
    let package = tempfile::tempdir().unwrap();
    let package = package.path();
    let depend = |specifier: &str| {
        fs::write(
            package.join("package.json"),
            json!({"dependencies": {RENDERER_PACKAGE: specifier}}).to_string(),
        )
        .unwrap();
        renderer_package_version(package)
    };
    assert_eq!(depend(&release_tarball("9.1.0")).as_deref(), Some("9.1.0"));
    assert_eq!(
        depend("file:../packs/githubnext-projections-sdk-0.3.0-beta.1.tgz").as_deref(),
        Some("0.3.0-beta.1")
    );
    assert_eq!(depend("^0.4.2").as_deref(), Some("0.4.2"));
    // A development build's tarball has no version in its name.
    assert_eq!(depend(&format!("file:../../{CHECKOUT_TARBALL}")), None);
    assert_eq!(depend("github:githubnext/projections"), None);
    // What is installed wins over what the dependency names.
    let installed = package.join("node_modules").join(RENDERER_PACKAGE);
    fs::create_dir_all(&installed).unwrap();
    fs::write(installed.join("package.json"), json!({"version": "9.1.0-dev.abc1234"}).to_string()).unwrap();
    assert_eq!(depend("^0.4.2").as_deref(), Some("9.1.0-dev.abc1234"));
    let message = version_mismatch(package, "flags/renderer").unwrap();
    assert!(
        message.contains(&format!(
            "flags/renderer uses {RENDERER_PACKAGE} 9.1.0-dev.abc1234, but this projections is {}",
            crate::VERSION
        )),
        "{message}"
    );
    assert!(message.contains(&sdk_source(crate::VERSION)), "{message}");
    // A development pack of this CLI's version matches it.
    fs::write(
        installed.join("package.json"),
        json!({"version": format!("{VERSION}-dev.abc1234")}).to_string(),
    )
    .unwrap();
    assert_eq!(version_mismatch(package, "flags/renderer"), None);
    // So does a development pack of the next release, as `npm run tools -- install` packs it, whether this build is a
    // development build or the release's own.
    let leads_to = crate::NEXT_RELEASE;
    fs::write(
        installed.join("package.json"),
        json!({"version": format!("{leads_to}-dev.abc1234")}).to_string(),
    )
    .unwrap();
    assert_eq!(version_mismatch(package, "flags/renderer"), None);
}

#[test]
fn a_renderer_package_on_the_former_name_is_told_the_rename_and_its_fix() {
    let package = tempfile::tempdir().unwrap();
    let package = package.path();
    for field in ["dependencies", "devDependencies"] {
        fs::write(
            package.join("package.json"),
            json!({field: {"@githubnext/projections": release_tarball("0.3.3")}}).to_string(),
        )
        .unwrap();
        let message = version_mismatch(package, "flags/renderer").unwrap();
        assert!(
            message.starts_with("flags/renderer depends on @githubnext/projections, which was renamed @githubnext/projections-sdk"),
            "{message}"
        );
        assert!(
            message.contains(&format!(
                "npm pkg delete \"{field}.@githubnext/projections\" && npm install {}",
                sdk_source(crate::VERSION)
            )),
            "{message}"
        );
    }
    // Each entry goes: one in dependencies and an override, as a renderer scaffolded from a local pack has.
    let former = "file:../packs/githubnext-projections-0.3.3.tgz";
    fs::write(
        package.join("package.json"),
        json!({"dependencies": {"@githubnext/projections": former}, "overrides": {"@githubnext/projections": former}}).to_string(),
    )
    .unwrap();
    let message = version_mismatch(package, "flags/renderer").unwrap();
    assert!(
        message.contains("npm pkg delete \"dependencies.@githubnext/projections\" \"overrides.@githubnext/projections\" && npm install"),
        "{message}"
    );
}

#[test]
fn a_development_build_outside_its_checkout_has_no_sdk_to_give_a_renderer() {
    let checkout = Path::new("/work/projections");
    let message = unreleased_sdk("0.3.4-dev.57230f1", None, false).unwrap();
    assert!(
        message.contains("development build (0.3.4-dev.57230f1) outside the source checkout"),
        "{message}"
    );
    assert!(message.contains("npm pack --workspace packages/sdk"), "{message}");
    assert!(message.contains("PROJECTIONS_RENDERER_PACKAGES"), "{message}");
    // Its checkout, a pack directory or a release each give it one.
    assert_eq!(unreleased_sdk("0.3.4-dev.57230f1", Some(checkout), false), None);
    assert_eq!(unreleased_sdk("0.3.4-dev.57230f1", None, true), None);
    assert_eq!(unreleased_sdk("0.3.3", None, false), None);

    // A renderer that depends on a development version's release tarball is told no release has it.
    let package = tempfile::tempdir().unwrap();
    let url = release_tarball("0.3.4-dev.57230f1");
    fs::write(
        package.path().join("package.json"),
        json!({"dependencies": {RENDERER_PACKAGE: url}}).to_string(),
    )
    .unwrap();
    let message = version_mismatch(package.path(), "flags/renderer").unwrap();
    assert!(
        message.starts_with(&format!("flags/renderer depends on {url}, which no release has")),
        "{message}"
    );
    // In either field, whatever the other holds.
    let release = release_tarball("0.3.3");
    fs::write(
        package.path().join("package.json"),
        json!({"dependencies": {RENDERER_PACKAGE: release}, "devDependencies": {RENDERER_PACKAGE: url}}).to_string(),
    )
    .unwrap();
    assert!(
        version_mismatch(package.path(), "flags/renderer")
            .unwrap()
            .contains("which no release has")
    );

    // A development build points at a pack, not at a release no development version has.
    assert!(sdk_source("0.3.4-dev.57230f1").contains("npm pack --workspace packages/sdk"));
    assert_eq!(sdk_source("0.3.3"), release_tarball(VERSION));
}

#[test]
fn definitions_are_pretty_and_keep_an_existing_files_layout() {
    let repository = tempfile::tempdir().unwrap();
    let options = |renderer: Option<Renderer>, extractor: Option<Extractor>| Options {
        root: repository.path().to_path_buf(),
        id: Some("deps".into()),
        title: None,
        extractor,
        renderer,
        comparator: false,
        definition_directory: ".github/projections".into(),
        checkout: None,
        skills: Default::default(),
    };
    let path = repository.path().join(".github/projections/deps.json");
    init(options(
        Some(Renderer::Builtin("graph".into())),
        Some(Extractor::Builtin("workspace-dependencies".into())),
    ))
    .unwrap();
    assert_eq!(
        fs::read_to_string(&path).unwrap(),
        "{\n  \"id\": \"deps\",\n  \"title\": \"Deps\",\n  \"extractor\": \"workspace-dependencies\",\n  \"renderer\": \"graph\",\n  \"presentation\": {\n    \"versionAttributes\": [\n      \"version\",\n      \"resolved\"\n    ]\n  }\n}\n"
    );
    // Changing a part of a definition indented by four spaces keeps its indentation and order, and its presentation
    // settings, but the new extractor's version attributes replace the old one's.
    fs::write(
            &path,
            "{\n    \"renderer\": \"graph\",\n    \"extractor\": {\"command\": [\"node\", \"x.mjs\"]},\n    \"title\": \"Deps\",\n    \"id\": \"deps\",\n    \"presentation\": {\"mode\": \"diff\", \"versionAttributes\": [\"tag\"]}\n}\n",
        )
        .unwrap();
    init(options(None, Some(Extractor::Builtin("workspace-dependencies".into())))).unwrap();
    assert_eq!(
        fs::read_to_string(&path).unwrap(),
        "{\n    \"renderer\": \"graph\",\n    \"extractor\": \"workspace-dependencies\",\n    \"title\": \"Deps\",\n    \"id\": \"deps\",\n    \"presentation\": {\n        \"mode\": \"diff\",\n        \"versionAttributes\": [\n            \"version\",\n            \"resolved\"\n        ]\n    }\n}\n"
    );
}

#[test]
fn a_command_or_starter_extractor_drops_the_old_extractors_version_attributes() {
    let repository = tempfile::tempdir().unwrap();
    let options = |extractor: Extractor| Options {
        root: repository.path().to_path_buf(),
        id: Some("deps".into()),
        title: None,
        extractor: Some(extractor),
        renderer: None,
        comparator: false,
        definition_directory: ".github/projections".into(),
        checkout: None,
        skills: Default::default(),
    };
    let path = repository.path().join(".github/projections/deps.json");
    let definition = || serde_json::from_str::<Value>(&fs::read_to_string(&path).unwrap()).unwrap();
    let declared = r#"{"id": "deps", "title": "Deps", "extractor": "workspace-dependencies", "renderer": "graph""#;
    fs::create_dir_all(path.parent().unwrap()).unwrap();

    // Other presentation settings stay.
    fs::write(
        &path,
        format!(r#"{declared}, "presentation": {{"mode": "diff", "versionAttributes": ["version", "resolved"]}}}}"#),
    )
    .unwrap();
    init(options(Extractor::Command(json!(["node", "x.mjs"])))).unwrap();
    assert_eq!(definition()["extractor"], json!({"command": ["node", "x.mjs"]}));
    assert_eq!(definition()["presentation"], json!({"mode": "diff"}));

    // A presentation that held only version attributes goes.
    fs::write(
        &path,
        format!(r#"{declared}, "presentation": {{"versionAttributes": ["version"]}}}}"#),
    )
    .unwrap();
    init(options(Extractor::Starter(Some(Language::Node)))).unwrap();
    assert!(definition()["extractor"]["command"].is_array());
    assert!(definition().get("presentation").is_none(), "{}", definition());
}

#[test]
fn a_built_in_comparator_follows_the_extractor_and_a_repository_comparator_stays() {
    let repository = tempfile::tempdir().unwrap();
    let options = |extractor: Extractor| Options {
        root: repository.path().to_path_buf(),
        id: Some("api".into()),
        title: None,
        extractor: Some(extractor),
        renderer: None,
        comparator: false,
        definition_directory: ".github/projections".into(),
        checkout: None,
        skills: Default::default(),
    };
    let path = repository.path().join(".github/projections/api.json");
    let definition = || serde_json::from_str::<Value>(&fs::read_to_string(&path).unwrap()).unwrap();
    let write = |comparator: &str| {
        fs::write(
            &path,
            format!(r#"{{"id": "api", "extractor": "go-public-api", "renderer": "api", "comparator": {comparator}}}"#),
        )
        .unwrap();
    };
    fs::create_dir_all(path.parent().unwrap()).unwrap();

    // A command or starter extractor writes no api/v0 facts for it to read.
    for extractor in [
        Extractor::Command(json!(["node", "x.mjs"])),
        Extractor::Starter(Some(Language::Node)),
    ] {
        write(r#""api-compatibility""#);
        init(options(extractor)).unwrap();
        assert!(definition().get("comparator").is_none(), "{}", definition());
    }
    // Another public-API extractor names it again; one without it leaves the default comparator.
    write(r#"{"builtin": "api-compatibility", "options": {"ecosystem": "go"}}"#);
    init(options(Extractor::Builtin("rust-public-api".into()))).unwrap();
    assert_eq!(definition()["comparator"], "api-compatibility");
    write(r#""api-compatibility""#);
    init(options(Extractor::Builtin("workspace-dependencies".into()))).unwrap();
    assert!(definition().get("comparator").is_none(), "{}", definition());
    // A comparator file is the repository's own.
    write(r#""tools/api.comparator.yaml""#);
    init(options(Extractor::Builtin("rust-public-api".into()))).unwrap();
    assert_eq!(definition()["comparator"], "tools/api.comparator.yaml");
}

#[test]
fn titles_and_renderer_names_derive_from_ids() {
    assert_eq!(title_for("service-map"), "Service map");
    assert_eq!(title_for("contracts-api"), "Contracts API");
    assert_eq!(title_for("public_apis.v2"), "Public APIs v2");
    assert_eq!(title_for("ci-jobs"), "CI jobs");
    assert_eq!(renderer_name("Service_Map.v2"), "service-map-v2");
}

#[test]
fn templates_fill_every_placeholder() {
    let values = [("id", "x"), ("name", "x"), ("title", "X"), ("version", "0.0.0")];
    let placeholder = regex::Regex::new(r"\{\{[a-z_]+\}\}").unwrap();
    for template in [EXTRACT_NODE, EXTRACT_PYTHON, EXTRACT_GO, COMPARATOR]
        .into_iter()
        .chain(RENDERER.iter().map(|(_, template)| *template))
    {
        let filled = fill(template, &values);
        assert!(!placeholder.is_match(&filled), "{filled}");
    }
}

#[test]
fn the_guide_omits_front_matter() {
    assert!(authoring_guide().starts_with("# Building a custom projection"));
}

#[test]
fn a_built_in_extractor_takes_inputs_and_its_prompt_names_no_scaffold() {
    let root = tempfile::tempdir().unwrap();
    let inputs = serde_json::Map::from_iter([("workflowPath".to_owned(), json!(".github/workflows/release.yml"))]);
    let report = init(Options {
        root: root.path().into(),
        id: Some("release-jobs".into()),
        title: None,
        extractor: Some(Extractor::BuiltinWith("github-actions-jobs".into(), inputs)),
        renderer: None,
        comparator: false,
        definition_directory: ".projections".into(),
        checkout: None,
        skills: Default::default(),
    })
    .unwrap();
    let definition = report.definition.unwrap();
    assert_eq!(definition["inputs"]["workflowPath"], ".github/workflows/release.yml");
    assert!(!root.path().join(".projections/release-jobs").exists());
    let prompt = project_prompt(Some("release-jobs"), None, ".projections/release-jobs.json");
    assert!(!prompt.contains("scaffold"), "{prompt}");
    assert!(prompt.contains(".projections/release-jobs.json"), "{prompt}");
}

#[test]
fn starter_code_passes_strict_linters() {
    // Biome's and typescript-eslint's recommended rules flag non-null assertions (`x!.y`), and starter code lands in
    // repositories that run them on everything.
    let asserted = regex::Regex::new(r"[\w)\]]!(?:[.\[)\s;,]|$)").unwrap();
    for (name, template) in RENDERER.iter().filter(|(name, _)| name.ends_with(".ts") || name.ends_with(".tsx")) {
        for (number, line) in template.lines().enumerate() {
            let code = line.split("//").next().unwrap_or_default();
            assert!(!asserted.is_match(code), "{name}:{}: a non-null assertion: {line}", number + 1);
            // A suppression directive is a comment, so the whole line is checked for it.
            assert!(
                !code.contains("as any") && !line.contains("@ts-ignore"),
                "{name}:{}: {line}",
                number + 1
            );
        }
    }
}
