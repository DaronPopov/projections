// Regenerates the lockfiles beside this script with the package managers themselves, then removes what names the index
// they resolved from: uv.lock's registry becomes https://pypi.org/simple and its sdist and wheel entries, which the
// extractor doesn't read, are dropped; Poetry's [package.source] tables for the index are dropped. The resolution itself
// is left as the manager wrote it.
//
//   node packages/extractors/python-dependencies/tests/fixtures/lock.mjs [index URL]
//
// Without an index URL, PIP_INDEX_URL or https://pypi.org/simple is used. Requires uv; uvx runs Poetry and PDM.
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const index =
  process.argv[2] ?? process.env.PIP_INDEX_URL ?? "https://pypi.org/simple";
const environment = {
  ...process.env,
  UV_INDEX_URL: index,
  PDM_PYPI_URL: index,
};
const run = (directory, command, ...args) =>
  execFileSync(command, args, {
    cwd: path.join(here, directory),
    env: environment,
    stdio: "inherit",
  });
const rewrite = (file, change) =>
  writeFileSync(
    path.join(here, file),
    change(readFileSync(path.join(here, file), "utf8")),
  );

for (const directory of ["uv-workspace"]) {
  run(directory, "uv", "lock", "--index-url", index);
  rewrite(`${directory}/uv.lock`, (text) =>
    text
      .replaceAll(
        `registry = "${index}"`,
        'registry = "https://pypi.org/simple"',
      )
      .replace(/^sdist = .*\n/gmu, "")
      .replace(/^wheels = \[\n(?: {4}.*\n)*\]\n/gmu, ""),
  );
}

// Poetry reads its index from the project, so it is added while locking, and a lockfile naming another index is replaced.
rmSync(path.join(here, "poetry/poetry.lock"), { force: true });
const manifest = readFileSync(path.join(here, "poetry/pyproject.toml"), "utf8");
try {
  writeFileSync(
    path.join(here, "poetry/pyproject.toml"),
    `${manifest}\n[[tool.poetry.source]]\nname = "index"\nurl = "${index}"\npriority = "primary"\n`,
  );
  run("poetry", "uvx", "--python", "3.12", "poetry", "lock");
} finally {
  writeFileSync(path.join(here, "poetry/pyproject.toml"), manifest);
}
rewrite("poetry/poetry.lock", (text) =>
  text.replace(
    /\n\[package\.source\]\ntype = "legacy"\n(?:.*\n)*?(?=\n|$)/gu,
    "\n",
  ),
);

run("pdm", "uvx", "--python", "3.12", "pdm", "lock", "-G", ":all");
rmSync(path.join(here, "pdm/.venv"), { recursive: true, force: true });
rmSync(path.join(here, "pdm/.pdm-python"), { force: true });

run(
  "requirements",
  "uv",
  "pip",
  "compile",
  "requirements.in",
  "--index-url",
  index,
  "--python-version",
  "3.10",
  "--custom-compile-command",
  "uv pip compile requirements.in -o requirements.txt",
  "-o",
  "requirements.txt",
);
