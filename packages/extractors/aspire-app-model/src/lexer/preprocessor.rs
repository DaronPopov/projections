//! The directives of a file, read line by line: `#if`, `#elif`, `#else` and `#endif` groups, and the `#define` and
//! `#undef` that set symbols for the rest of it.

use super::directives::{Condition, Symbols};

/// The test of an `#else` branch, which has no expression of its own.
const ELSE: &str = "else";

/// One `#if … #endif`: whether what encloses it is read at all, and its branches so far, each with its own condition.
struct Group {
    /// Unique within the file.
    id: usize,
    enclosing: bool,
    branches: Vec<Condition>,
}

impl Group {
    /// The current branch's condition: its own, and that no earlier branch's was taken.
    fn current(&self) -> Condition {
        let Some((own, earlier)) = self.branches.split_last() else {
            return Condition::True;
        };
        if !self.enclosing {
            return Condition::False;
        }
        Condition::and(earlier.iter().cloned().map(Condition::not).chain([own.clone()]).collect())
    }
}

/// The directives of a file, read line by line: which lines are skipped, and under which conditions the rest are.
pub(crate) struct Preprocessor {
    symbols: Symbols,
    groups: Vec<Group>,
    /// How many groups it has read.
    count: usize,
    /// The groups one of whose undecided branches is certain to be read (those with an `#else`, or a branch the
    /// symbols select), with how many of their branches may be read.
    pub exhaustive: std::collections::BTreeMap<usize, usize>,
}

impl Preprocessor {
    pub fn new(symbols: &Symbols) -> Self {
        Self {
            symbols: symbols.clone(),
            groups: Vec::new(),
            count: 0,
            exhaustive: std::collections::BTreeMap::new(),
        }
    }

    /// Whether the lines after the last directive are read.
    pub fn live(&self) -> bool {
        self.groups.last().is_none_or(|group| group.current() != Condition::False)
    }

    /// The conditions that the lines after the last directive are read under, outermost first, each an operand of
    /// `&&`.
    pub fn clauses(&self) -> Vec<String> {
        let mut clauses: Vec<String> = Vec::new();
        for group in &self.groups {
            if let Condition::Depends(node) = group.current() {
                for clause in node.clauses() {
                    if !clauses.contains(&clause) {
                        clauses.push(clause);
                    }
                }
            }
        }
        clauses
    }

    /// The own tests of the undecided branches enclosing the lines after the last directive, outermost first: what its
    /// directive tests, as the known symbols leave it (`UseSqlServer` for `#elif UseSqlServer`), or `else` for an
    /// `#else` (or an `#elif` the symbols make true). Unlike [`Self::clauses`], a branch's test doesn't mention its
    /// siblings, so adding or deleting one leaves the others' tests as they were.
    pub fn tests(&self) -> Vec<String> {
        self.groups
            .iter()
            .filter(|group| matches!(group.current(), Condition::Depends(_)))
            .map(|group| match group.branches.last() {
                Some(Condition::Depends(own)) => own.test(),
                _ => ELSE.to_owned(),
            })
            .collect()
    }

    /// The undecided branches enclosing the lines after the last directive, outermost first: each group's ID and the
    /// branch's index in it.
    pub fn branches(&self) -> Vec<(usize, usize)> {
        self.groups
            .iter()
            .filter(|group| matches!(group.current(), Condition::Depends(_)))
            .map(|group| (group.id, group.branches.len() - 1))
            .collect()
    }

    /// Reads a directive line (`#if X`); other directives (`#region`, `#pragma`, `#:project`) change nothing.
    pub fn directive(&mut self, line: &str) {
        let line = line.trim_start().trim_start_matches('#').trim_start();
        let word_end = line.find(|character: char| !character.is_ascii_alphabetic()).unwrap_or(line.len());
        let (word, rest) = line.split_at(word_end);
        let live = self.live();
        match word {
            "if" => {
                self.count += 1;
                self.groups.push(Group {
                    id: self.count,
                    enclosing: live,
                    branches: vec![self.symbols.evaluate(rest)],
                });
            }
            "elif" | "else" => {
                let own = if word == "elif" {
                    self.symbols.evaluate(rest)
                } else {
                    Condition::True
                };
                if let Some(group) = self.groups.last_mut() {
                    group.branches.push(own);
                }
            }
            "endif" => {
                if let Some(group) = self.groups.pop() {
                    // The branches up to the first that is certain to be read, but those that never are.
                    let mut feasible = 0;
                    for own in &group.branches {
                        if *own != Condition::False {
                            feasible += 1;
                        }
                        if *own == Condition::True {
                            self.exhaustive.insert(group.id, feasible);
                            break;
                        }
                    }
                }
            }
            "define" | "undef" if live => {
                let Some(symbol) = rest.split_whitespace().next().map(str::to_owned) else {
                    return;
                };
                if !self.branches().is_empty() {
                    // Set in a branch that may not be read: either.
                    self.symbols.defined.remove(&symbol);
                    self.symbols.undefined.remove(&symbol);
                } else if word == "define" {
                    self.symbols.undefined.remove(&symbol);
                    self.symbols.defined.insert(symbol);
                } else {
                    self.symbols.defined.remove(&symbol);
                    self.symbols.undefined.insert(symbol);
                }
            }
            _ => {}
        }
    }
}
