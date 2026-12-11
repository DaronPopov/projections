//! Candidates explore already knows can't run yet: one with an unmet need (see [`unmet`]) isn't swept, and its row is
//! `blocked` with what it needs, rather than extracted on every sampled change only to fail each time (cal.com's six
//! TypeScript packages that needed `yarn install` took minutes a change). It costs no extraction. Naming one with `-p`
//! sweeps it anyway, which is how a need reported wrongly is overridden. A candidate a definition already stands for
//! (adopted) is the person's, and is swept as defined.
//!
//! A candidate swept with needs explore reported (one that may still extract, such as the network or a configuration,
//! or one named with `-p`) carries them on its row ([`annotate`]), so a failure on every change is told beside what it
//! needed first ([`failed_text`]): eShopOnWeb's `dotnet-di-web`, which needs the network, read only as failed 15/15
//! when swept offline.

use super::blocked::STATUS;
use serde_json::{Value, json};

/// The need kinds that are unmet as long as explore reports them: a program or package this machine or repository
/// lacks (`install`), which every extraction needs. A `network` need is met wherever the sweep can download, and a
/// configuration, build or environment need may still extract without it, unless explore marks it `blocking` or
/// `fails` ([`fails`]).
const UNMET_KINDS: &[&str] = &["install"];

/// Whether a candidate's need stops every extraction until it's met: one of [`UNMET_KINDS`], or one explore marks
/// `blocking` or [`fails`].
fn unmet(need: &Value) -> bool {
    need["blocking"] == true || fails(need) || need["kind"].as_str().is_some_and(|kind| UNMET_KINDS.contains(&kind))
}

/// Whether explore says every extraction as proposed fails until `need` is met, though, unlike a `blocking` need's,
/// the definition can still be adopted to configure (`typescript-public-api` where no package declares its public API).
fn fails(need: &Value) -> bool {
    need["fails"] == true
}

/// Of `ids`, the candidates (not adopted) a [`fails`] need stops every extraction of, with what they need: `adopt`
/// leaves them out rather than sweeping them for bookmarks only to fail on every change, as it leaves out one the
/// latest sweep found blocked ([`not_adopted`]).
pub fn failing(candidates: &[Value], ids: &[String]) -> Vec<(String, String)> {
    ids.iter()
        .filter_map(|id| {
            let candidate = candidates
                .iter()
                .find(|candidate| candidate["id"] == id.as_str() && candidate["adopted"].is_null())?;
            let messages: Vec<&str> = candidate["needs"]
                .as_array()?
                .iter()
                .filter(|need| fails(need))
                .filter_map(|need| need["message"].as_str())
                .collect();
            (!messages.is_empty()).then(|| (id.clone(), messages.join("; ")))
        })
        .collect()
}

/// The candidates of `ids` `adopt` leaves out as [`failing`] when it has `bookmarks` to find (none without), taking
/// them out of `blocked` (those the latest sweep found blocked, which a sweep named with `-p` may have): what explore
/// says of them now decides, bookmarks or not.
pub fn leave_out(candidates: &[Value], ids: &[String], blocked: &mut Vec<(String, String)>, bookmarks: bool) -> Vec<(String, String)> {
    let failing = failing(candidates, ids);
    blocked.retain(|(id, _)| !failing.iter().any(|(failing, _)| failing == id));
    if bookmarks { failing } else { Vec::new() }
}

/// What adopting says of a candidate [`failing`] left out, with what it `needs`.
pub fn not_adopted(id: &str, needs: &str) -> String {
    format!(
        "{id} isn't adopted: as explore proposes it, every extraction fails, because {needs}. Meet that and adopt it again, or adopt it with --bookmarks 0 to configure it"
    )
}

/// Of `projections`, those a sweep extracts, and a `blocked` row for each one left out: a candidate (not adopted) with
/// an [`unmet`] need, whose `error` says what it needs, each need's message naming what meets it, and whose `needs`
/// lists them.
pub fn split(candidates: &[Value], projections: Vec<String>) -> (Vec<String>, Vec<Value>) {
    let mut blocked = Vec::new();
    let swept = projections
        .into_iter()
        .filter(|id| {
            let Some(needs) = candidates
                .iter()
                .find(|candidate| candidate["id"] == id.as_str() && candidate["adopted"].is_null())
                .map(unmet_needs)
                .filter(|needs| !needs.is_empty())
            else {
                return true;
            };
            blocked.push(row(id, &needs));
            false
        })
        .collect();
    (swept, blocked)
}

/// A candidate's [`unmet`] needs.
fn unmet_needs(candidate: &Value) -> Vec<Value> {
    candidate["needs"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|need| unmet(need))
        .cloned()
        .collect()
}

/// A candidate's `blocked` row for its unmet `needs`.
fn row(id: &str, needs: &[Value]) -> Value {
    let messages: Vec<&str> = needs.iter().filter_map(|need| need["message"].as_str()).collect();
    json!({
        "projection": id, "status": STATUS, "needs": needs,
        "error": format!(
            "Not swept, as explore found it can't run yet: {}. Once that's done, or to sweep it anyway, name it: projections explore --sweep -p {id}",
            messages.join("; ")
        ),
    })
}

/// Whether a row is one [`split`] left out: blocked before any extraction, so it has no tally (`failed`).
pub fn left_out(row: &Value) -> bool {
    row["status"] == STATUS && row["needs"].is_array() && row["failed"].is_null()
}

/// `row`, a swept candidate's (not adopted), with every need explore reported for it (`needs`), when it has any.
pub fn annotate(candidates: &[Value], mut row: Value) -> Value {
    let needs = candidates
        .iter()
        .find(|candidate| candidate["id"] == row["projection"] && candidate["adopted"].is_null())
        .and_then(|candidate| candidate["needs"].as_array())
        .filter(|needs| !needs.is_empty());
    if let (Some(needs), Some(fields)) = (needs, row.as_object_mut()) {
        fields.insert("needs".to_owned(), Value::Array(needs.clone()));
    }
    row
}

/// What a swept row that failed says of the needs explore reported for it, which may be why: none without them.
pub fn failed_text(row: &Value) -> Option<String> {
    let messages: Vec<&str> = row["needs"]
        .as_array()?
        .iter()
        .filter_map(|need| need["message"].as_str())
        .collect();
    (!messages.is_empty()).then(|| format!("explore reported it needs, which may be why: {}", messages.join("; ")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_candidate_with_an_unmet_need_is_blocked_not_swept() {
        let install = json!({"kind": "install", "message": "the repository's own TypeScript isn't installed: run yarn install"});
        let candidates = [
            json!({"id": "typescript-public-api-web", "adopted": null, "needs": [install]}),
            // Met wherever the sweep downloads, or extracting without it.
            json!({"id": "go-public-api", "adopted": null, "needs": [{"kind": "network", "message": "downloads modules"}]}),
            json!({"id": "nuget-dependencies", "adopted": null, "needs": [{"kind": "configuration", "message": "set a property"}]}),
            // Explore's word that every extraction fails as proposed, though it can be adopted to configure.
            json!({"id": "typescript-public-api", "adopted": null,
                   "needs": [{"kind": "configuration", "fails": true, "message": "no package declares its public API"}]}),
            // Explore's own word that it can't extract as proposed.
            json!({"id": "django-schema", "adopted": null,
                   "needs": [{"kind": "configuration", "blocking": true, "message": "set DJANGO_SETTINGS_MODULE"}]}),
            // A definition already stands for it: the person's, swept as defined.
            json!({"id": "typescript-public-api-docs", "adopted": "docs-api", "needs": [install]}),
        ];
        let ids = |ids: &[&str]| ids.iter().map(|id| (*id).to_owned()).collect::<Vec<_>>();
        let (swept, blocked) = split(
            &candidates,
            ids(&[
                "typescript-public-api-web",
                "go-public-api",
                "nuget-dependencies",
                "django-schema",
                "typescript-public-api",
                "docs-api",
                "custom",
            ]),
        );
        assert_eq!(swept, ids(&["go-public-api", "nuget-dependencies", "docs-api", "custom"]));
        let blocked_ids: Vec<&str> = blocked.iter().filter_map(|row| row["projection"].as_str()).collect();
        assert_eq!(blocked_ids, ["typescript-public-api-web", "django-schema", "typescript-public-api"]);
        // Adopt leaves out only the one whose every extraction fails, saying what it needs.
        assert_eq!(
            failing(&candidates, &ids(&["typescript-public-api", "go-public-api", "django-schema"])),
            [("typescript-public-api".to_owned(), "no package declares its public API".to_owned())]
        );
        assert_eq!(blocked[0]["status"], "blocked");
        assert_eq!(
            blocked[0]["error"],
            "Not swept, as explore found it can't run yet: the repository's own TypeScript isn't installed: run yarn install. Once that's done, or to sweep it anyway, name it: projections explore --sweep -p typescript-public-api-web"
        );
        assert!(left_out(&blocked[0]));
        assert!(!left_out(
            &json!({"projection": "x", "status": "blocked", "error": "every extraction failed"})
        ));
        // One swept with needs carries them, so its failures are told beside them.
        let swept = annotate(&candidates, json!({"projection": "go-public-api", "status": "ready"}));
        assert_eq!(swept["needs"][0]["kind"], "network");
        assert_eq!(
            failed_text(&swept).as_deref(),
            Some("explore reported it needs, which may be why: downloads modules")
        );
        let mut tallied = swept.clone();
        tallied["status"] = json!("blocked");
        tallied["failed"] = json!(15);
        assert!(!left_out(&tallied));
        assert!(
            annotate(&candidates, json!({"projection": "custom", "status": "ready"}))
                .get("needs")
                .is_none()
        );
    }
}
