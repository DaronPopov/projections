The api-compatibility comparator [api-compatibility]: built in, shipped with the
CLI. It classifies each changed declaration of an api/v0 extraction
(dotnet-public-api, typescript-public-api, rust-public-api, go-public-api) as
breaking, additive, compatible or unknown, with a reason, by each ecosystem's
official rules (ApiCompat, TypeScript assignability, the Cargo SemVer reference,
apidiff); the api renderer shows breaking changes first. The classifications
inform review and never decide whether CI passes. In the definition:
"comparator": "api-compatibility", or {"builtin": "api-compatibility",
"options": {"ecosystem": "go"}} for a custom extractor that writes the same
contract facts without metadata.ecosystem. explore proposes it for every
public-API projection it can classify.
