---
section: fixes
---

- **A factory registration reads as its factory, not as its service registered as its own type** (#PR). The `dependency-injection` renderer drew every `dotnet-di` factory registration (`AddSingleton<IClock>(sp => …)`) as `Self-registered`, naming its service as its implementation, so an interface registered by a factory read as registered as its own type and a service's several factory registrations listed identical rows. A registration whose `registrationKind` is `factory` and that has no implementation type now keeps its service's contract on the top line and names its factory underneath, as the extraction's `factory` writes it (`lambda in Setup.AddCore`, `lambda in Setup.AddCore #2`), or `factory` when it names none. The `dependency-injection/v0` vocabulary types `registrationKind` and `factory` on a registration.
