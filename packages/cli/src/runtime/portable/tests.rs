use serde_json::json;

use super::{names_directory, percent_decoded};

#[test]
fn a_windows_directory_is_found_however_the_extraction_spells_it() {
    let root = r"C:\Users\me\my repo";
    for spelling in [
        r"C:\Users\me\my repo\src\Program.cs",
        r"c:\users\ME\my repo\src\Program.cs",
        "C:/Users/me/my repo/src/index.ts",
        r"C:\Users\me\my repo/src/index.ts",
        "file:///C:/Users/me/my%20repo/lib/common.jar",
        r#"Bundle at "C:\Users\me\my repo\messages.properties""#,
    ] {
        let evidence = json!({"entities":[{"id":"one","evidence":[{"source":spelling}]}]});
        assert!(names_directory(&evidence, root, true), "{spelling}");
        let key = json!({"entities":[{"id":"one","data":{(spelling):true}}]});
        assert!(names_directory(&key, root, true), "key {spelling}");
    }
    let relative = json!({"entities":[{"id":"one","evidence":[{"source":"src/Program.cs"}]}]});
    assert!(!names_directory(&relative, root, true));
    let elsewhere = json!({"entities":[{"id":"one","evidence":[{"source":r"C:\Users\me\other\Program.cs"}]}]});
    assert!(!names_directory(&elsewhere, root, true));
}

#[test]
fn a_unix_directory_is_found_percent_encoded_or_quoted_and_compared_by_case() {
    let root = "/tmp/my \"quoted\" repo";
    for spelling in [
        "/tmp/my \"quoted\" repo/src/main.rs",
        "URL [jar:file:/tmp/my%20%22quoted%22%20repo/build/common.jar!/messages.properties]",
    ] {
        let evidence = json!({"entities":[{"id":"one","evidence":[{"source":spelling}]}]});
        assert!(names_directory(&evidence, root, false), "{spelling}");
    }
    let other_case = json!({"entities":[{"id":"one","evidence":[{"source":"/TMP/my \"quoted\" repo/src/main.rs"}]}]});
    assert!(!names_directory(&other_case, root, false));
}

#[test]
fn a_malformed_percent_escape_is_left_as_written() {
    assert_eq!(percent_decoded("100%zz %+f %41%2"), "100%zz %+f A%2");
}
