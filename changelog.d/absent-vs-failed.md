---
section: fixes
---

- **Stop treating failures as missing data** (#326). `projections doctor` warns when kept workspaces can't be listed instead of reporting none. Listing or running Inspector comparator tests (`/api/comparator-tests`) returns an error when definitions or comparator files can't be listed instead of finding no tests. In VS Code, a failed `HEAD` definitions read logs the error to the Projections output instead of treating the repository as having no commits. The Inspector's history sweep shows polling errors, retries one request at a time, and stops when the view closes.
