//! What every reader shares: source with its comments blanked out (strings kept, so module names stay readable, and
//! every byte where it was, so offsets keep their lines), the line an offset is on, and brackets matched and split
//! at the top level. The languages a React Native repository binds in (TypeScript, Flow, Objective-C, C++, Swift,
//! Kotlin and Java) share C's comments and quotes, so one pass reads them all.

/// `source` with each comment's bytes replaced by spaces, its line breaks kept: `//` to the end of the line and
/// `/* … */` (nested, as Swift and Kotlin nest them). String and character literals are kept whole, so a `//` in one
/// isn't a comment.
pub fn strip(source: &str) -> String {
    let bytes = source.as_bytes();
    let mut out = bytes.to_vec();
    let mut at = 0;
    while at < bytes.len() {
        match bytes[at] {
            b'/' if bytes.get(at + 1) == Some(&b'/') => {
                while at < bytes.len() && bytes[at] != b'\n' {
                    out[at] = b' ';
                    at += 1;
                }
            }
            b'/' if bytes.get(at + 1) == Some(&b'*') => {
                let mut depth = 0usize;
                while at < bytes.len() {
                    if bytes[at] == b'/' && bytes.get(at + 1) == Some(&b'*') {
                        depth += 1;
                        blank(&mut out, at, 2);
                        at += 2;
                    } else if bytes[at] == b'*' && bytes.get(at + 1) == Some(&b'/') {
                        depth -= 1;
                        blank(&mut out, at, 2);
                        at += 2;
                        if depth == 0 {
                            break;
                        }
                    } else {
                        blank(&mut out, at, 1);
                        at += 1;
                    }
                }
            }
            quote @ (b'"' | b'\'' | b'`') => at = string_end(bytes, at, quote),
            _ => at += 1,
        }
    }
    // Only ASCII bytes of comments were replaced, each whole character with spaces, so the text is still UTF-8.
    String::from_utf8(out).unwrap_or_else(|_| source.to_owned())
}

fn blank(out: &mut [u8], at: usize, length: usize) {
    for byte in &mut out[at..at + length] {
        if *byte != b'\n' {
            *byte = b' ';
        }
    }
}

/// The offset just past the literal opened by `quote` at `start`: its closing quote, or the end of the line for an
/// unterminated `'` (an apostrophe in Swift or a lifetime-like use), so one stray quote can't swallow the file.
fn string_end(bytes: &[u8], start: usize, quote: u8) -> usize {
    let mut at = start + 1;
    while at < bytes.len() {
        match bytes[at] {
            b'\\' => at += 2,
            b'\n' if quote != b'`' => return at,
            byte if byte == quote => return at + 1,
            _ => at += 1,
        }
    }
    bytes.len()
}

/// The 1-based line each offset of a text is on.
pub struct Lines(Vec<usize>);

impl Lines {
    pub fn new(text: &str) -> Self {
        let mut starts = vec![0];
        starts.extend(text.match_indices('\n').map(|(at, _)| at + 1));
        Self(starts)
    }

    pub fn at(&self, offset: usize) -> usize {
        match self.0.binary_search(&offset) {
            Ok(line) => line + 1,
            Err(line) => line,
        }
    }
}

/// The offset of the bracket closing the one at `open` (`(`, `[`, `{` or `<`), skipping string literals; `None` when
/// it isn't closed. A `>` after `=` (an arrow) doesn't close `<`.
pub fn close(text: &str, open: usize) -> Option<usize> {
    let bytes = text.as_bytes();
    let (opening, closing) = match bytes.get(open)? {
        b'(' => (b'(', b')'),
        b'[' => (b'[', b']'),
        b'{' => (b'{', b'}'),
        b'<' => (b'<', b'>'),
        _ => return None,
    };
    let mut depth = 0usize;
    let mut at = open;
    while at < bytes.len() {
        match bytes[at] {
            quote @ (b'"' | b'\'' | b'`') => {
                at = string_end(bytes, at, quote);
                continue;
            }
            b'>' if closing == b'>' && at > 0 && bytes[at - 1] == b'=' => {}
            byte if byte == opening => depth += 1,
            byte if byte == closing => {
                depth -= 1;
                if depth == 0 {
                    return Some(at);
                }
            }
            _ => {}
        }
        at += 1;
    }
    None
}

/// How deep in brackets each byte of `text` is: `()`, `[]`, `{}` and `<>` (not an arrow's `>`), strings skipped.
pub fn depths(text: &str) -> Vec<usize> {
    let bytes = text.as_bytes();
    let mut depths = vec![0; bytes.len()];
    let mut depth = 0usize;
    let mut at = 0;
    while at < bytes.len() {
        match bytes[at] {
            quote @ (b'"' | b'\'' | b'`') => {
                let end = string_end(bytes, at, quote).min(bytes.len());
                depths[at..end].fill(depth);
                at = end;
                continue;
            }
            b'(' | b'[' | b'{' | b'<' => {
                depths[at] = depth;
                depth += 1;
                at += 1;
                continue;
            }
            b'>' if at > 0 && bytes[at - 1] == b'=' => {}
            b')' | b']' | b'}' | b'>' => depth = depth.saturating_sub(1),
            _ => {}
        }
        depths[at] = depth;
        at += 1;
    }
    depths
}

/// How deep in braces each byte of `text` is, strings skipped: code's own nesting, which a comparison's `<` can't
/// unbalance as it can [`depths`].
pub fn braces(text: &str) -> Vec<usize> {
    let bytes = text.as_bytes();
    let mut depths = vec![0; bytes.len()];
    let mut depth = 0usize;
    let mut at = 0;
    while at < bytes.len() {
        match bytes[at] {
            quote @ (b'"' | b'\'' | b'`') => {
                let end = string_end(bytes, at, quote).min(bytes.len());
                depths[at..end].fill(depth);
                at = end;
                continue;
            }
            b'{' => {
                depths[at] = depth;
                depth += 1;
                at += 1;
                continue;
            }
            b'}' => depth = depth.saturating_sub(1),
            _ => {}
        }
        depths[at] = depth;
        at += 1;
    }
    depths
}

/// Whitespace runs as one space, without space inside brackets' edges: `( a: number ,\n b )` reads `(a: number, b)`.
pub fn squash(text: &str) -> String {
    let words: Vec<&str> = text.split_whitespace().collect();
    let joined = words.join(" ");
    joined
        .replace("( ", "(")
        .replace(" )", ")")
        .replace("< ", "<")
        .replace(" >", ">")
        .replace(" ,", ",")
        .replace(",)", ")")
        .replace(", )", ")")
        .replace("{ ", "{")
        .replace(" }", "}")
        .replace(";}", "}")
}

/// The text of a string literal starting at the quote at `start` (`"…"`, `'…'`, or Objective-C's `@"…"`), without
/// its quotes; `None` when `text` has no literal there.
pub fn literal(text: &str) -> Option<&str> {
    let text = text.trim_start().strip_prefix('@').unwrap_or(text.trim_start());
    let quote = text.chars().next().filter(|c| matches!(c, '"' | '\''))?;
    let rest = &text[1..];
    let end = rest.find(quote)?;
    Some(&rest[..end])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn comments_are_blanked_and_strings_kept() {
        let text = "a // b\nc /* d\n e */ f \"// g\" '/*'";
        let stripped = strip(text);
        assert_eq!(stripped.len(), text.len());
        assert_eq!(stripped, "a     \nc     \n      f \"// g\" '/*'");
        let nested = "/* /* nested */ still */";
        assert_eq!(strip(&format!("{nested}x")), format!("{}x", " ".repeat(nested.len())));
    }

    #[test]
    fn brackets_close_past_arrows_and_strings() {
        let text = "f(a: (b) => c, \")\") rest";
        assert_eq!(close(text, 1), Some(18));
        assert_eq!(close("Promise<() => void>", 7), Some(18));
        assert_eq!(depths("a(b)c")[2], 1);
        assert_eq!(Lines::new("a\nb\nc").at(4), 3);
        assert_eq!(squash("( a: number ,\n  b )"), "(a: number, b)");
        assert_eq!(literal("@\"Clipboard\""), Some("Clipboard"));
    }
}
