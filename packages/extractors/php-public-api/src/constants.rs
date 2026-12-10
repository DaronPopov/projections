//! The names, paths and markers `php-public-api` reads packages with.

/// The package's manifest, whose `autoload` names the package's sources.
pub const COMPOSER_JSON: &str = "composer.json";

/// The extension of the PHP sources read from an autoloaded directory.
pub const PHP_EXTENSION: &str = ".php";

/// Directories under a source root that hold no shipped code: installed dependencies and test suites.
pub const IGNORED_DIRECTORIES: [&str; 5] = ["vendor", "tests", "Tests", "test", "node_modules"];

/// The files beside `composer.json` that make a package a Laravel application rather than a library: the console
/// entry point and the application's bootstrap.
pub const APPLICATION_MARKERS: [&str; 2] = ["artisan", "bootstrap/app.php"];

/// The Composer package types that hold no code to read (`metapackage`) or an application rather than a library
/// (`project`).
pub const METAPACKAGE: &str = "metapackage";
pub const PROJECT: &str = "project";

/// The prefix of every ID, and of a namespace's.
pub const ID_PREFIX: &str = "php:";
pub const NAMESPACE_PREFIX: &str = "php:namespace:";

/// How the global namespace is labeled and written.
pub const GLOBAL_NAMESPACE: &str = "\\";

/// The ecosystem the extraction declares, which selects compatibility rules.
pub const ECOSYSTEM: &str = "php";

/// The extraction schema.
pub const SCHEMA: &str = "api/v0";

/// The constructor's name, whose promoted parameters are properties too.
pub const CONSTRUCTOR: &str = "__construct";

/// What a constructor returns, as the schema asks: the language's void.
pub const CONSTRUCTOR_RETURNS: &str = "void";

/// How a nested declaration's signature indents its second line (a class's `use` of traits).
pub const INDENT: &str = "    ";
