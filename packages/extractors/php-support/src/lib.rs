//! Reads PHP source (Laravel route files, migrations, service providers and a
//! library's classes) without PHP, Composer or the application.
//!
//! [`lex`] turns source into tokens, [`parse`] tokens into statements and
//! expressions, and [`Scope::literal`] evaluates the expressions written as
//! data. Nothing is run or included: each node keeps its line and span, so a
//! reader can quote what it didn't interpret rather than guess. [`laravel`]
//! finds a repository's Laravel applications.

pub mod laravel;
pub mod lexer;
pub mod syntax;
mod values;

pub use lexer::{Kind, Token, lex};
pub use syntax::{Arg, Callee, Class, Expr, ExprKind, Function, Item, Member, Param, Stmt, StmtKind, last_segment, parse};
pub use values::{Literal, Names, Scope, normalize};
