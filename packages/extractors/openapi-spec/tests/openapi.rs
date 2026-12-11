//! A pet store's OpenAPI 3.0 YAML at two revisions, and an inventory's Swagger 2.0 JSON.
//!
//! `petstore/before` and `petstore/after` are one API before and after a
//! release that adds a status filter and lowers the page size limit on
//! `listPets`, replaces `updatePet` with `deletePet`, adds a property and an
//! enum value, changes a property's type and adds a security scheme. Their
//! extractions are goldens (`PROJECTIONS_UPDATE_GOLDEN=1` rewrites them) and
//! the api renderer's OpenAPI scenario.

use projections_extractor_openapi_spec::collect;
use projections_extractor_sdk::testing::{Process, golden};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

fn try_extract(directory: &str, document: &str) -> anyhow::Result<Value> {
    extract_with(directory, json!({"document": document}))
}

fn extract_with(directory: &str, inputs: Value) -> anyhow::Result<Value> {
    let root = fixtures().join(directory);
    let mut files: Vec<String> = std::fs::read_dir(&root)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    files.sort();
    let definition = json!({"id": "api", "extractor": "openapi-spec", "inputs": inputs});
    let context = Process::new(&root).context(&root, definition).with_files(files);
    let extraction = context.finish(collect(&context)?)?;
    Ok(projections_engine::normalize(&extraction, "").unwrap())
}

fn extract(directory: &str, document: &str) -> Value {
    try_extract(directory, document).unwrap()
}

fn entity<'a>(extraction: &'a Value, id: &str) -> &'a Value {
    extraction["entities"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["id"] == id)
        .unwrap_or_else(|| panic!("no entity {id}"))
}

fn signature<'a>(extraction: &'a Value, id: &str) -> &'a str {
    entity(extraction, id)["data"]["signature"].as_str().unwrap()
}

fn status(comparison: &Value, id: &str) -> String {
    comparison["changes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| {
            c["collection"] == "entities"
                && (c["after"].as_array().unwrap().iter().any(|a| a == id) || c["before"].as_array().unwrap().iter().any(|b| b == id))
        })
        .map_or_else(|| "unchanged".to_owned(), |c| c["status"].as_str().unwrap().to_owned())
}

#[test]
fn an_openapi_3_document_is_its_operations_schemas_and_security_schemes() {
    let base = extract("petstore/before", "openapi.yaml");
    let head = extract("petstore/after", "openapi.yaml");
    golden(&fixtures().join("petstore/before.expected.json"), &base);
    golden(&fixtures().join("petstore/after.expected.json"), &head);
    // The api renderer's OpenAPI scenario is this extraction pair.
    let scenario = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../renderers/api/fixtures");
    golden(&scenario.join("openapi-before.json"), &base);
    golden(&scenario.join("openapi-after.json"), &head);

    assert_eq!(base["schema"], "api/v0");
    assert_eq!(base["presence"], "present");
    assert_eq!(base["metadata"]["specification"], "OpenAPI");
    assert_eq!(base["metadata"]["specificationVersion"], "3.0.3");
    assert_eq!(base["metadata"]["version"], "1.0.0");

    // Operations: by operationId, else by method and path; labelled by method and path.
    let list = entity(&base, "operation:listPets");
    assert_eq!(list["kind"], "operation");
    assert_eq!(list["label"], "GET /pets");
    assert_eq!(list["data"]["path"], "/pets");
    assert_eq!(list["data"]["tags"], json!(["pets"]));
    // The security an operation is under (the document's, here) is an attribute of it, as its responses' headers are.
    assert_eq!(
        list["data"]["attributes"],
        json!([
            {"name": "security", "value": "petstore_auth(read:pets)"},
            {"name": "200 header x-next", "value": "string"},
        ])
    );
    // A shared parameter and response read as their names, as schemas do; each is a declaration of its own.
    assert_eq!(
        signature(&base, "operation:listPets"),
        "listPets(limit) → 200: Pet[], default: Error"
    );
    assert_eq!(
        signature(&base, "parameter:limit"),
        "query limit?: integer(minimum: 1, maximum: 100) = 20"
    );
    assert_eq!(entity(&base, "parameter:limit")["kind"], "parameter");
    // A type's format is a quiet attribute, apart from its type.
    assert_eq!(
        entity(&base, "parameter:limit")["data"]["attributes"],
        json!([{"name": "format", "value": "int32", "quiet": true}])
    );
    assert_eq!(signature(&base, "response:NotFound"), "Error");
    assert_eq!(
        signature(&base, "operation:createPets"),
        "createPets(body: NewPet (application/json, application/xml)) → 201, default: Error"
    );
    // Path-item parameters apply to every operation under it. The operation's own parameters are members of their
    // own, which it contains and names in its signature.
    assert_eq!(
        signature(&base, "operation:showPetById"),
        "showPetById(petId) → 200: Pet, 404: NotFound, default: Error"
    );
    assert_eq!(signature(&base, "operation:showPetById path petId"), "path petId: string");
    // Without an operationId: identified by method and path. An object its body declares in place reads `{…}`, its
    // properties members of their own.
    let photo = "operation:POST /pets/{petId}/photo";
    assert_eq!(
        signature(&base, photo),
        "(petId, X-Request-ID, body?: {…} (multipart/form-data)) → 204"
    );
    assert_eq!(
        signature(&base, &format!("{photo} body caption")),
        "caption?: string(maxLength: 140)"
    );
    assert_eq!(entity(&base, &format!("{photo} body caption"))["kind"], "property");
    assert!(
        base["relationships"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["kind"] == "contains" && r["from"] == photo && r["to"] == format!("{photo} header X-Request-ID"))
    );
    // Details are their member's own: the operation keeps only its security.
    assert_eq!(
        entity(&base, photo)["data"]["attributes"],
        json!([{"name": "security", "value": "petstore_auth(read:pets)"}])
    );
    assert_eq!(
        entity(&base, &format!("{photo} body file"))["data"]["attributes"],
        json!([{"name": "format", "value": "binary", "quiet": true}])
    );
    assert_eq!(
        entity(&base, &format!("{photo} header X-Request-ID"))["data"]["attributes"],
        json!([{"name": "format", "value": "uuid", "quiet": true}])
    );

    // Schemas: an object's properties are members it contains; other schemas are type expressions.
    assert_eq!(signature(&base, "schema:Pet"), "object discriminated by petType");
    assert_eq!(signature(&base, "schema:Pet id"), "readonly id: integer");
    assert_eq!(signature(&base, "schema:Pet tag"), "tag?: string");
    let contains = base["relationships"].as_array().unwrap();
    assert!(
        contains
            .iter()
            .any(|r| r["kind"] == "contains" && r["from"] == "schema:Pet" && r["to"] == "schema:Pet id")
    );
    // allOf: referenced members are what it extends; inline members' properties are its own.
    assert_eq!(signature(&base, "schema:Dog"), "object extends Pet");
    assert_eq!(signature(&base, "schema:Dog bark"), "bark: \"quiet\" | \"loud\"");
    assert_eq!(signature(&base, "schema:Cat indoor"), "indoor?: boolean = true");
    assert!(base["entities"].as_array().unwrap().iter().all(|e| e["id"] != "schema:Dog id"));
    // oneOf, with its discriminator.
    assert_eq!(signature(&base, "schema:AnyPet"), "Cat | Dog discriminated by petType");
    // An enum is its values, each a row it contains.
    assert_eq!(signature(&base, "schema:Status"), "enum(string)");
    assert_eq!(signature(&base, "schema:Status \"pending\""), "\"pending\"");
    assert_eq!(signature(&base, "security:petstore_auth"), "oauth2 implicit(read:pets, write:pets)");

    // Documentation isn't extracted, so it can't make a change.
    assert!(!base.to_string().contains("Adopt a pet"));

    let comparison = projections_comparator_default::compare(&base, &head, &json!({})).unwrap();
    // An added parameter is an added member, and names itself in its operation's signature; a changed shared one
    // changes only itself.
    assert_eq!(status(&comparison, "operation:listPets"), "modified");
    assert_eq!(status(&comparison, "operation:listPets query status"), "added");
    assert_eq!(
        signature(&head, "operation:listPets"),
        "listPets(limit, status) → 200: Pet[], default: Error"
    );
    assert_eq!(status(&comparison, "parameter:limit"), "modified");
    assert_eq!(status(&comparison, "operation:updatePet"), "removed");
    assert_eq!(status(&comparison, "operation:deletePet"), "added");
    assert_eq!(
        entity(&head, "operation:deletePet")["data"]["attributes"],
        json!([{"name": "security", "value": "petstore_auth(write:pets) | api_key"}])
    );
    assert_eq!(status(&comparison, "schema:Pet status"), "added");
    assert_eq!(signature(&head, "schema:Pet status"), "status?: Status");
    assert_eq!(status(&comparison, "schema:Dog bark"), "modified");
    assert_eq!(status(&comparison, "schema:Error code"), "modified");
    assert_eq!(status(&comparison, "security:api_key"), "added");
    // A change to a referenced schema shows on it, not on the operations that use it.
    assert_eq!(status(&comparison, "operation:showPetById"), "unchanged");
    assert_eq!(status(&comparison, "schema:Pet"), "unchanged");
}

#[test]
fn a_swagger_2_document_reads_as_openapi_does() {
    let swagger = extract("swagger", "swagger.json");
    assert_eq!(swagger["metadata"]["specification"], "Swagger");
    assert_eq!(swagger["metadata"]["specificationVersion"], "2.0");
    // The operation's own parameters are members of their own, the signature naming them; type and
    // constraints stated on the parameter itself, collectionFormat kept.
    assert_eq!(signature(&swagger, "operation:Items_List"), "Items_List(page, tags) → 200: Item[]");
    assert_eq!(
        signature(&swagger, "operation:Items_List query page"),
        "query page?: integer(minimum: 1) = 1"
    );
    assert_eq!(
        signature(&swagger, "operation:Items_List query tags"),
        "query tags?: string[](collectionFormat: csv)"
    );
    assert_eq!(entity(&swagger, "operation:Items_List query tags")["kind"], "parameter");
    // The body parameter is the body; a shared path parameter reads through its $ref.
    assert_eq!(
        signature(&swagger, "operation:Items_Create"),
        "Items_Create(body: Item) → 201: Item, 400: Problem"
    );
    assert_eq!(
        entity(&swagger, "operation:Items_Create")["data"]["attributes"],
        json!([{"name": "security", "value": "oauth(inventory:write)"}])
    );
    assert_eq!(
        entity(&swagger, "operation:Items_List")["data"]["attributes"],
        json!([{"name": "security", "value": "basic"}])
    );
    // An operation's produces overrides the document's; a shared parameter and response read as their names, the
    // response with the operation's own media types, which aren't the document's.
    assert_eq!(
        signature(&swagger, "operation:Items_Get"),
        "Items_Get(itemId) → 200: Item (application/json, application/xml), 404: NotFound (application/json, application/xml)"
    );
    // The shared ones are declarations of their own, a pattern a quiet attribute apart from the type.
    assert_eq!(signature(&swagger, "parameter:itemId"), "path itemId: string");
    assert_eq!(
        entity(&swagger, "parameter:itemId")["data"]["attributes"],
        json!([{"name": "pattern", "value": "^[A-Z]{3}-[0-9]+$", "quiet": true}])
    );
    assert_eq!(entity(&swagger, "response:NotFound")["kind"], "response");
    assert_eq!(signature(&swagger, "response:NotFound"), "Problem");
    assert_eq!(
        signature(&swagger, "operation:Items_Delete"),
        "deprecated Items_Delete(itemId) → 204"
    );
    // Form fields are one multipart body, each a property of its own.
    assert_eq!(
        signature(&swagger, "operation:Items_SetImage"),
        "Items_SetImage(itemId, body: {…} (multipart/form-data)) → 204"
    );
    assert_eq!(signature(&swagger, "operation:Items_SetImage body alt"), "alt?: string");
    assert_eq!(signature(&swagger, "operation:Items_SetImage body image"), "image: file");
    // definitions are schemas, as components.schemas are.
    assert_eq!(signature(&swagger, "schema:Item location"), "location?: Location");
    assert_eq!(
        signature(&swagger, "schema:Item attributes"),
        "attributes?: {[key: string]: string}"
    );
    assert_eq!(signature(&swagger, "schema:Item discontinued"), "discontinued?: boolean | null");
    assert_eq!(signature(&swagger, "schema:Perishable"), "object extends Item");
    assert_eq!(signature(&swagger, "schema:Perishable expires"), "expires: string");
    assert_eq!(signature(&swagger, "security:basic"), "basic");
    assert_eq!(
        signature(&swagger, "security:oauth"),
        "oauth2 accessCode(inventory:read, inventory:write)"
    );
}

#[test]
fn a_missing_document_is_absent_and_an_unknown_one_fails() {
    let missing = extract("swagger", "openapi.yaml");
    assert_eq!(missing["presence"], "absent");
    assert_eq!(missing["missingInputs"], json!(["openapi.yaml"]));
    assert!(missing["entities"].as_array().unwrap().is_empty());

    let directory = tempfile::tempdir().unwrap();
    std::fs::write(directory.path().join("package.json"), "{\"name\": \"pkg\"}").unwrap();
    std::fs::write(directory.path().join("future.yaml"), "openapi: 4.0.0\n").unwrap();
    let files = vec!["future.yaml".to_owned(), "package.json".to_owned()];
    for (document, error) in [
        ("package.json", "has no top-level `openapi` or `swagger` version"),
        ("future.yaml", "reads OpenAPI 3.x and Swagger 2.0"),
    ] {
        let definition = json!({"id": "api", "extractor": "openapi-spec", "inputs": {"document": document}});
        let context = Process::new(directory.path())
            .context(directory.path(), definition)
            .with_files(files.clone());
        let failure = format!("{:#}", collect(&context).unwrap_err());
        assert!(failure.contains(error), "{failure}");
    }
}

#[test]
fn operations_sharing_an_operation_id_are_told_apart_by_method_and_path() {
    let root = json!({
        "openapi": "3.1.0",
        "paths": {
            "/a": {"get": {"operationId": "get", "responses": {}}},
            "/b": {"get": {"operationId": "get", "responses": {}}},
            "/c": {"$ref": "#/components/pathItems/c"},
            "/d": {"delete": {"deprecated": true, "responses": {"204": {"description": "Gone."}}}},
        },
        "webhooks": {"newPet": {"post": {"requestBody": {"content": {"application/json": {"schema": {"$ref": "#/components/schemas/Pet"}}}}}}},
        "components": {
            "pathItems": {"c": {"get": {"operationId": "getC"}}},
            "schemas": {
                "Pet": {"type": "string"},
                "Owner": {"type": ["object", "null"], "properties": {"name": {"type": "string"}}},
            },
        },
    });
    let (extraction, notes) = projections_extractor_openapi_spec::extract(&root, "openapi.json", &[]).unwrap();
    let ids: Vec<&str> = extraction["entities"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["id"].as_str().unwrap())
        .collect();
    assert_eq!(
        ids,
        [
            "operation:GET /a",
            "operation:GET /b",
            "operation:getC",
            "operation:DELETE /d",
            "webhook:newPet POST",
            "schema:Owner",
            "schema:Owner name",
            "schema:Pet"
        ]
    );
    // Without a name, `deprecated` stays a modifier apart from the parameters: `deprecated(…)` would read as a call.
    assert_eq!(signature(&extraction, "operation:DELETE /d"), "deprecated () → 204");
    // OpenAPI 3.1 nullability, a `type` array with "null", on an object with properties.
    assert_eq!(signature(&extraction, "schema:Owner"), "object | null");
    assert_eq!(signature(&extraction, "webhook:newPet POST"), "(body?: Pet)");
    assert_eq!(entity(&extraction, "webhook:newPet POST")["label"], "POST newPet (webhook)");
    assert_eq!(
        notes,
        ["operationId get is used by 2 operations; they are identified by method and path instead"]
    );
}

/// A comparison of two documents' extractions, keeping `extensions`.
fn compare_documents(before: &Value, after: &Value, extensions: &[String]) -> (Value, Value, Value) {
    let base = projections_extractor_openapi_spec::extract(before, "api.json", extensions)
        .unwrap()
        .0;
    let head = projections_extractor_openapi_spec::extract(after, "api.json", extensions)
        .unwrap()
        .0;
    let comparison = projections_comparator_default::compare(&base, &head, &json!({})).unwrap();
    (base, head, comparison)
}

fn modified(comparison: &Value) -> Vec<String> {
    comparison["changes"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|change| change["collection"] == "entities")
        .map(|change| {
            format!(
                "{} {}",
                change["status"].as_str().unwrap(),
                change["after"][0].as_str().or(change["before"][0].as_str()).unwrap()
            )
        })
        .collect()
}

#[test]
fn a_change_to_a_shared_response_parameter_or_request_body_shows_once() {
    // Swagger 2.0: one shared response and parameter, used by many operations.
    let swagger = |problem: &str, pattern: &str| {
        let operation = |id: &str| json!({"operationId": id, "parameters": [{"$ref": "#/parameters/itemId"}], "responses": {"200": {"description": "OK"}, "404": {"$ref": "#/responses/NotFound"}}});
        json!({
            "swagger": "2.0",
            "paths": {"/items/{itemId}": {"get": operation("get"), "put": operation("put"), "delete": operation("delete")}},
            "parameters": {"itemId": {"name": "itemId", "in": "path", "required": true, "type": "string", "pattern": pattern}},
            "responses": {"NotFound": {"description": "Not found.", "schema": {"$ref": format!("#/definitions/{problem}")}}},
            "definitions": {"Problem": {"type": "object"}, "Error": {"type": "object"}},
        })
    };
    let (_, head, comparison) = compare_documents(&swagger("Problem", "^[0-9]+$"), &swagger("Error", "^[0-9]{1,9}$"), &[]);
    assert_eq!(modified(&comparison), ["modified parameter:itemId", "modified response:NotFound"]);
    assert_eq!(signature(&head, "operation:put"), "put(itemId) → 200, 404: NotFound");
    assert_eq!(signature(&head, "response:NotFound"), "Error");
    // A changed pattern is a quiet attribute; the parameter's type reads as it did.
    assert_eq!(signature(&head, "parameter:itemId"), "path itemId: string");

    // OpenAPI 3: shared parameters, request bodies and responses, under components.
    let openapi = |required: bool, limit: u32| {
        let operation = |id: &str| json!({"operationId": id, "parameters": [{"$ref": "#/components/parameters/limit"}], "requestBody": {"$ref": "#/components/requestBodies/Pet"}, "responses": {"default": {"$ref": "#/components/responses/Error"}}});
        json!({
            "openapi": "3.1.0",
            "paths": {"/a": {"post": operation("a")}, "/b": {"post": operation("b")}},
            "components": {
                "parameters": {"limit": {"name": "limit", "in": "query", "schema": {"type": "integer", "maximum": limit}}},
                "requestBodies": {"Pet": {"required": required, "content": {"application/json": {"schema": {"type": "string"}}}}},
                "responses": {"Error": {"description": "Failed.", "content": {"application/json": {"schema": {"type": "string"}}}}},
            },
        })
    };
    let (base, _, comparison) = compare_documents(&openapi(true, 100), &openapi(false, 50), &[]);
    assert_eq!(modified(&comparison), ["modified parameter:limit", "modified request-body:Pet"]);
    assert_eq!(signature(&base, "operation:a"), "a(limit, Pet) → default: Error");
    assert_eq!(signature(&base, "request-body:Pet"), "body: string");
    assert_eq!(signature(&base, "response:Error"), "string");
}

#[test]
fn security_and_kept_extensions_are_attributes() {
    let document = |scope: &str, permission: &str| {
        json!({
            "openapi": "3.0.3",
            "security": [{"key": []}],
            "paths": {"/a": {
                "get": {"operationId": "read", "x-acme-permission": permission, "x-acme-limits": {"rate": 10}, "x-internal": true, "responses": {}},
                "put": {"operationId": "write", "security": [{"oauth": [scope]}, {}], "responses": {}},
                "delete": {"operationId": "open", "security": [], "responses": {}},
            }},
            "components": {"schemas": {"Pet": {"type": "object", "x-lifecycle": "beta", "properties": {"id": {"type": "string", "x-acme-permission": "owner"}}}}},
        })
    };
    let extensions = ["x-acme-*".to_owned(), "x-lifecycle".to_owned()];
    let (base, _, comparison) = compare_documents(
        &document("pets:write", "pets.read"),
        &document("pets:admin", "pets.list"),
        &extensions,
    );
    // An operation's security (its own, else the document's) is part of its contract: a changed scope modifies it.
    assert_eq!(modified(&comparison), ["modified operation:read", "modified operation:write"]);
    assert_eq!(
        entity(&base, "operation:read")["data"]["attributes"],
        json!([
            {"name": "security", "value": "key"},
            {"name": "x-acme-limits", "value": "{\"rate\":10}"},
            {"name": "x-acme-permission", "value": "pets.read"},
        ])
    );
    assert_eq!(
        entity(&base, "operation:write")["data"]["attributes"],
        json!([{"name": "security", "value": "oauth(pets:write) | anonymous"}])
    );
    assert_eq!(
        entity(&base, "operation:open")["data"]["attributes"],
        json!([{"name": "security", "value": "none"}])
    );
    assert_eq!(
        entity(&base, "schema:Pet")["data"]["attributes"],
        json!([{"name": "x-lifecycle", "value": "beta"}])
    );
    assert_eq!(
        entity(&base, "schema:Pet id")["data"]["attributes"],
        json!([{"name": "x-acme-permission", "value": "owner"}])
    );
    // Without inputs.extensions, none is kept.
    let (plain, _) = projections_extractor_openapi_spec::extract(&document("a", "b"), "api.json", &[]).unwrap();
    assert!(!plain.to_string().contains("x-acme"));

    // inputs.extensions names x- extensions only.
    let definition = |extensions: Value| json!({"inputs": {"document": "api.json", "extensions": extensions}});
    assert_eq!(
        projections_extractor_openapi_spec::extensions(&definition(json!(["x-acme-*"]))).unwrap(),
        ["x-acme-*"]
    );
    let failure = projections_extractor_openapi_spec::extensions(&definition(json!(["acme"]))).unwrap_err();
    assert!(failure.to_string().contains("doesn't start with x-"), "{failure}");
    assert!(projections_extractor_openapi_spec::extensions(&definition(json!("x-acme"))).is_err());
}

#[test]
fn a_swagger_release_reads_as_its_few_changes() {
    // Twelve operations share three responses and two parameters; the release changes one shared response, tightens
    // a shared parameter's pattern, widens one operation's scopes and changes another's kept extension, adds a status
    // and adds a warehouse resource.
    let inputs = json!({"document": "swagger.yaml", "extensions": ["x-acme-*"]});
    let base = extract_with("inventory/before", inputs.clone()).unwrap();
    let head = extract_with("inventory/after", inputs).unwrap();
    // The api renderer's Swagger scenario is this extraction pair.
    let scenario = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../renderers/api/fixtures");
    golden(&scenario.join("openapi-swagger-before.json"), &base);
    golden(&scenario.join("openapi-swagger-after.json"), &head);
    let comparison = projections_comparator_default::compare(&base, &head, &json!({})).unwrap();
    let mut changed = modified(&comparison);
    changed.sort();
    assert_eq!(
        changed,
        [
            "added operation:Warehouses_List",
            "added schema:ProblemDetails",
            "added schema:ProblemDetails detail",
            "added schema:ProblemDetails title",
            "added schema:ProblemDetails type",
            "added schema:Status \"recalled\"",
            "added schema:Warehouse",
            "added schema:Warehouse id",
            "added schema:Warehouse region",
            "modified operation:Orders_Create",
            "modified operation:Suppliers_Create",
            "modified parameter:id",
            "modified response:Problem",
        ]
    );
    assert_eq!(
        signature(&head, "operation:Items_Get"),
        "Items_Get(id) → 200: Item, 404: NotFound, default: Problem"
    );
    // An enum's values are its members, so a value added to it is an added row, and the enum itself is unchanged.
    assert_eq!(signature(&head, "schema:Status"), "enum(string)");
    let recalled = entity(&head, "schema:Status \"recalled\"");
    assert_eq!(
        (&recalled["kind"], &recalled["label"], &recalled["data"]["signature"]),
        (&json!("value"), &json!("recalled"), &json!("\"recalled\""))
    );
    assert_eq!(
        entity(&head, "operation:Suppliers_Create")["data"]["attributes"],
        json!([
            {"name": "security", "value": "oauth(inventory:write, inventory:audit)"},
            {"name": "x-acme-permission", "value": "suppliers.write"},
        ])
    );
}

#[test]
fn response_headers_are_attributes_so_adding_one_is_a_change() {
    // Twenty operations whose 500 response gains an X-Correlation-Id header, one whose 200 header turns required and
    // retyped, and a shared response that gains one: each operation with the header in place changes, and the shared
    // response changes once, not on the operations that refer to it.
    let document = |correlation: bool, required: bool, retry: &str| {
        let mut failure = json!({"description": "failed", "content": {"application/json": {"schema": {"type": "string"}}}});
        if correlation {
            failure["headers"] = json!({"X-Correlation-Id": {"description": "trace it", "schema": {"type": "string", "format": "uuid"}}});
        }
        let mut paths = serde_json::Map::new();
        for index in 0..20 {
            paths.insert(
                format!("/items{index}"),
                json!({"get": {"operationId": format!("get{index}"), "responses": {"200": {"description": "ok"}, "500": failure.clone(), "503": {"$ref": "#/components/responses/Busy"}}}}),
            );
        }
        paths.insert(
            "/page".to_owned(),
            json!({"get": {"operationId": "page", "responses": {"200": {"description": "ok", "headers": {
                "Content-Type": {"schema": {"type": "string"}},
                "X-Total": {"description": "how many", "required": required, "schema": {"type": "integer"}},
            }}}}}),
        );
        let busy = json!({"description": "busy", "headers": {"Retry-After": {"schema": {"type": retry}}}});
        json!({"openapi": "3.0.3", "info": {"title": "Headers", "version": "1"}, "paths": paths, "components": {"responses": {"Busy": busy}}})
    };
    let (base, head, comparison) = compare_documents(&document(false, false, "integer"), &document(true, true, "string"), &[]);
    let mut changed = modified(&comparison);
    changed.sort();
    let mut expected: Vec<String> = (0..20).map(|index| format!("modified operation:get{index}")).collect();
    expected.extend(["modified operation:page".to_owned(), "modified response:Busy".to_owned()]);
    expected.sort();
    assert_eq!(changed, expected);
    assert_eq!(
        entity(&head, "operation:get3")["data"]["attributes"],
        json!([
            {"name": "500 header X-Correlation-Id", "value": "string"},
            {"name": "500 header X-Correlation-Id format", "value": "uuid", "quiet": true},
        ])
    );
    // Content-Type is the media type's, not a header the response declares.
    assert_eq!(
        entity(&base, "operation:page")["data"]["attributes"],
        json!([{"name": "200 header X-Total", "value": "integer"}])
    );
    assert_eq!(
        entity(&head, "operation:page")["data"]["attributes"],
        json!([{"name": "200 header X-Total", "value": "required integer"}])
    );
    assert_eq!(
        entity(&head, "response:Busy")["data"]["attributes"],
        json!([{"name": "header Retry-After", "value": "string"}])
    );
    // A header in another file, which isn't read, is still a header: by the name its reference points at.
    let mut external = document(false, false, "integer");
    external["paths"]["/items0"]["get"]["responses"]["500"]["headers"] =
        json!({"X-Correlation-Id": {"$ref": "common.yaml#/components/headers/CorrelationId"}});
    let (_, head, comparison) = compare_documents(&document(false, false, "integer"), &external, &[]);
    assert_eq!(modified(&comparison), ["modified operation:get0"]);
    assert_eq!(
        entity(&head, "operation:get0")["data"]["attributes"],
        json!([{"name": "500 header X-Correlation-Id", "value": "CorrelationId"}])
    );
    // Through a header component to another file: the name at the end of the chain, so retargeting it is a change.
    let chained = |target: &str| {
        let mut chained = document(false, false, "integer");
        chained["paths"]["/items0"]["get"]["responses"]["500"]["headers"] =
            json!({"X-Correlation-Id": {"$ref": "#/components/headers/Correlation"}});
        chained["components"]["headers"] = json!({"Correlation": {"$ref": format!("common.yaml#/components/headers/{target}")}});
        chained
    };
    let (_, head, comparison) = compare_documents(&chained("CorrelationId"), &chained("OtherId"), &[]);
    assert_eq!(modified(&comparison), ["modified operation:get0"]);
    assert_eq!(
        entity(&head, "operation:get0")["data"]["attributes"],
        json!([{"name": "500 header X-Correlation-Id", "value": "OtherId"}])
    );
    // A header described by its content keeps its media type, so moving it to another is a change.
    let described_by = |media: &str| {
        let mut described_by = document(false, false, "integer");
        described_by["paths"]["/items0"]["get"]["responses"]["500"]["headers"] =
            json!({"X-Trace": {"content": {media: {"schema": {"type": "string"}}}}});
        described_by
    };
    let (_, head, comparison) = compare_documents(&described_by("application/json"), &described_by("text/plain"), &[]);
    assert_eq!(modified(&comparison), ["modified operation:get0"]);
    assert_eq!(
        entity(&head, "operation:get0")["data"]["attributes"],
        json!([{"name": "500 header X-Trace", "value": "string (text/plain)"}])
    );
    // A description alone is documentation, which changes nothing.
    let mut described = document(true, true, "string");
    described["paths"]["/page"]["get"]["responses"]["200"]["headers"]["X-Total"]["description"] = json!("the total");
    assert_eq!(
        modified(&compare_documents(&document(true, true, "string"), &described, &[]).2),
        Vec::<String>::new()
    );
}

#[test]
fn swagger_response_headers_are_attributes_too() {
    let document = json!({"swagger": "2.0", "info": {"title": "Headers", "version": "1"}, "paths": {"/items": {"get": {
        "operationId": "list",
        "responses": {"200": {"description": "ok", "headers": {"X-Rate-Limit": {"type": "integer", "format": "int32"}}}},
    }}}});
    let (_, head, _) = compare_documents(&document, &document, &[]);
    assert_eq!(
        entity(&head, "operation:list")["data"]["attributes"],
        json!([
            {"name": "200 header X-Rate-Limit", "value": "integer"},
            {"name": "200 header X-Rate-Limit format", "value": "int32", "quiet": true},
        ])
    );
}

/// The line an item's evidence cites.
fn line(extraction: &Value, id: &str) -> Value {
    entity(extraction, id)["evidence"][0]["location"]["line"].clone()
}

#[test]
fn evidence_is_at_the_line_that_declares_each_item_in_yaml_and_json() {
    let yaml = "openapi: 3.0.3\ninfo: {title: Pets, version: '1'}\npaths:\n  /pets:\n    get:\n      operationId: listPets\n      responses:\n        '200': {description: OK}\n    post:\n      responses:\n        '201': {description: Created}\ncomponents:\n  schemas:\n    Pet:\n      type: object\n      properties:\n        id: {type: string}\n    Dog:\n      allOf:\n        - $ref: '#/components/schemas/Pet'\n        - type: object\n          properties:\n            bark: {type: boolean}\n  securitySchemes:\n    key: {type: apiKey, in: header, name: X-Key}\n";
    let (extraction, _) = projections_extractor_openapi_spec::extract_source("openapi.yaml", yaml, &[]).unwrap();
    assert_eq!(line(&extraction, "operation:listPets"), 5);
    assert_eq!(line(&extraction, "operation:POST /pets"), 9);
    assert_eq!(line(&extraction, "schema:Pet"), 14);
    assert_eq!(line(&extraction, "schema:Pet id"), 17);
    // A property an inline `allOf` member declares is at its own key there.
    assert_eq!(line(&extraction, "schema:Dog bark"), 23);
    assert_eq!(line(&extraction, "security:key"), 25);

    let json = "{\n  \"swagger\": \"2.0\",\n  \"info\": {\"title\": \"Items\", \"version\": \"1\"},\n  \"paths\": {\n    \"/items\": {\n      \"get\": {\"responses\": {\"200\": {\"description\": \"OK\"}}}\n    }\n  },\n  \"parameters\": {\n    \"itemId\": {\"name\": \"itemId\", \"in\": \"path\", \"required\": true, \"type\": \"string\"}\n  }\n}\n";
    let (extraction, _) = projections_extractor_openapi_spec::extract_source("swagger.json", json, &[]).unwrap();
    assert_eq!(line(&extraction, "operation:GET /items"), 6);
    assert_eq!(line(&extraction, "parameter:itemId"), 10);
}

#[test]
fn an_operation_that_only_moves_within_the_document_is_no_change() {
    let before = "openapi: 3.0.3\ninfo: {title: Pets, version: '1'}\npaths:\n  /pets:\n    get:\n      responses:\n        '200': {description: OK}\n  /owners:\n    get:\n      responses:\n        '200': {description: OK}\n";
    let after = "openapi: 3.0.3\ninfo: {title: Pets, version: '1'}\npaths:\n  /owners:\n    get:\n      responses:\n        '200': {description: OK}\n  /pets:\n    get:\n      responses:\n        '200': {description: OK}\n";
    let (base, _) = projections_extractor_openapi_spec::extract_source("openapi.yaml", before, &[]).unwrap();
    let (head, _) = projections_extractor_openapi_spec::extract_source("openapi.yaml", after, &[]).unwrap();
    assert_eq!(line(&base, "operation:GET /pets"), 5);
    assert_eq!(line(&head, "operation:GET /pets"), 9);
    let comparison = projections_comparator_default::compare(&base, &head, &json!({})).unwrap();
    assert_eq!(comparison["changes"], json!([]), "{comparison:#}");
}

/// zulip's `POST /register` answers with an object of hundreds of fields it declares in place: adding one setting is
/// one added member, the operation unchanged, rather than a highlight inside a signature hundreds of lines long.
#[test]
fn a_field_added_to_a_large_inline_response_is_one_added_member() {
    let document = |extra: bool| {
        let mut fields: serde_json::Map<String, Value> = (0..300)
            .map(|index| (format!("setting_{index:03}"), json!({"type": "boolean"})))
            .collect();
        if extra {
            fields.insert(
                "web_left_sidebar_topics_order".to_owned(),
                json!({"type": "string", "enum": ["recent", "alphabetical"]}),
            );
        }
        json!({
            "openapi": "3.0.3",
            "info": {"title": "Zulip", "version": "1"},
            "paths": {"/register": {"post": {
                "operationId": "register",
                "parameters": [{"name": "apply_markdown", "in": "query", "schema": {"type": "boolean"}}],
                "responses": {"200": {"description": "ok", "content": {"application/json": {"schema": {
                    "type": "object", "required": ["setting_000"], "properties": fields,
                }}}}},
            }}},
        })
    };
    let (before, _) = projections_extractor_openapi_spec::extract(&document(false), "zulip.yaml", &[]).unwrap();
    let (after, _) = projections_extractor_openapi_spec::extract(&document(true), "zulip.yaml", &[]).unwrap();
    assert_eq!(signature(&before, "operation:register"), "register(apply_markdown) → 200: {…}");
    assert_eq!(signature(&before, "operation:register 200 setting_000"), "setting_000: boolean");
    assert_eq!(signature(&before, "operation:register 200 setting_001"), "setting_001?: boolean");
    let comparison = projections_comparator_default::compare(&before, &after, &json!({})).unwrap();
    // The one change: the field, added. The operation and its other fields are unchanged.
    assert_eq!(
        modified(&comparison),
        ["added operation:register 200 web_left_sidebar_topics_order"]
    );
    assert_eq!(
        signature(&after, "operation:register 200 web_left_sidebar_topics_order"),
        "web_left_sidebar_topics_order?: \"recent\" | \"alphabetical\""
    );
}
